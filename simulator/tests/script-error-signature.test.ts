/**
 * Ошибка программы в журналах: категория и обезличенный шаблон. Сервер принимает только закрытые списки, поэтому их
 * копии на клиенте и на сервере должны совпадать, а в шаблоне не должно оставаться ничего из программы ученика.
 */
import { EXCEPTION_CLASSES, TEMPLATE_MAX, TEMPLATE_WORDS, TEMPLATE_WORDS_TEXT, errorTemplate, primaryErrorLine, scriptErrorCategory } from '../public/modules/shared/notice-messages/error-template.js';
import { scriptErrorLabel } from '../public/modules/shared/notice-messages/error-labels.js';
import { luaDictionaryIds } from '../public/modules/shared/notice-messages/lua-errors.js';
import { pythonDictionaryIds } from '../public/modules/shared/notice-messages/python-errors.js';
import { forgetScriptFailure, lastScriptFailure, recordScriptFailure, setScriptErrorRecorder, type ScriptErrorSignal } from '../public/modules/learning/script-errors.js';
import { SCRIPT_ERROR_CLASSES, SCRIPT_ERROR_IDS, TEMPLATE_MAX as SERVER_MAX, TEMPLATE_WORDS_TEXT as SERVER_WORDS, safeErrorTemplate, safeScriptErrorCategory } from '../server/error-template.js';

const ids = [...luaDictionaryIds.syntax, ...luaDictionaryIds.runtime, ...pythonDictionaryIds.syntax, ...pythonDictionaryIds.runtime];

test('закрытые списки ошибок на клиенте и на сервере совпадают', () => {
    expect(new Set(ids).size).toBe(ids.length);
    expect([...SCRIPT_ERROR_IDS].sort()).toEqual([...ids].sort());
    expect(SERVER_WORDS).toBe(TEMPLATE_WORDS_TEXT);
    expect(SERVER_MAX).toBe(TEMPLATE_MAX);
    expect([...SCRIPT_ERROR_CLASSES].sort()).toEqual([...EXCEPTION_CLASSES].map((name) => name.toLowerCase()).sort());
    expect(ids.length).toBeGreaterThan(140);
});

test('у каждой категории есть русская подпись, у ошибки без объяснения — с классом исключения', () => {
    for (const id of SCRIPT_ERROR_IDS) expect([id, scriptErrorLabel(id)]).toEqual([id, expect.stringContaining(' — ')]);
    expect(scriptErrorLabel('lua.syntax.missingEnd')).toBe('Lua — Не хватает end');
    expect(scriptErrorLabel('py.bridge.unavailable')).toBe('Python — Нет связи с Python на ПК');
    expect(scriptErrorLabel('py.runtime.other.typeerror')).toBe('Python — остановка без объяснения (TypeError)');
    expect(scriptErrorLabel('py.runtime.other.typeerror', false)).toBe('остановка без объяснения (TypeError)');
    expect(scriptErrorLabel('py.syntax.other')).toBe('Python — опечатка без объяснения');
    expect(scriptErrorLabel('lua.runtime.other')).toBe('Lua — остановка без объяснения');
});

test('категория — запись словаря либо класс исключения; произвольный текст сервер не принимает', () => {
    expect(scriptErrorCategory('lua', 'syntax', 'lua.syntax.missingEnd', 'что угодно')).toBe('lua.syntax.missingEnd');
    expect(scriptErrorCategory('lua', 'runtime', null, "[string \"...\"]:3: attempt to index a nil value (local 'x')")).toBe('lua.runtime.other');
    const traceback = 'Traceback (most recent call last):\n  File "<user-script>", line 1, in <module>\nValueError: математическая ошибка domain';
    expect(scriptErrorCategory('python', 'runtime', null, traceback)).toBe('py.runtime.other.valueerror');
    expect(scriptErrorCategory('python', 'syntax', null, 'SyntaxError: invalid syntax')).toBe('py.syntax.other.syntaxerror');
    expect(scriptErrorCategory('python', 'syntax', null, 'invalid syntax')).toBe('py.syntax.other');

    expect(safeScriptErrorCategory('lua.syntax.missingEnd')).toBe('lua.syntax.missingEnd');
    expect(safeScriptErrorCategory('py.runtime.other.modulenotfounderror')).toBe('py.runtime.other.modulenotfounderror');
    expect(safeScriptErrorCategory('py.syntax.other')).toBe('py.syntax.other');
    for (const rejected of ['Дрон не взлетел', 'py.runtime.other.madeup', 'py.runtime.madeUp', 'lua.runtime.other.typeerror', 'py.runtime.other.TypeError',
        'py.runtime.other.typeerror.extra', ['lua.syntax.missingEnd'], null, 'x'.repeat(61)]) {
        expect(safeScriptErrorCategory(rejected)).toBeUndefined();
    }
    // Всё, что сервер принимает, клиент умеет подписать.
    for (const category of [...SCRIPT_ERROR_IDS, 'py.syntax.other', 'lua.runtime.other', ...SCRIPT_ERROR_CLASSES.map((name) => `py.runtime.other.${name}`)]) {
        expect(scriptErrorLabel(category)).not.toBe(category);
    }
});

test('сообщение об ошибке берётся там, где интерпретатор её называет: у Python — в конце, у Lua — в начале', () => {
    expect(primaryErrorLine('python', 'Traceback (most recent call last):\n  File "<user-script>", line 2, in <module>\n\nZeroDivisionError: division by zero\n'))
        .toBe('ZeroDivisionError: division by zero');
    expect(primaryErrorLine('lua', '[string "..."]:4: attempt to index a nil value\nstack traceback:')).toBe('[string "..."]:4: attempt to index a nil value');
    expect(primaryErrorLine('lua', '')).toBe('');
});

test('шаблон оставляет только слова закрытого списка: имена, числа и текст ученика заменены', () => {
    const cases: [string, string, string][] = [
        ['python', 'Traceback (most recent call last):\n  File "/lib/python312.zip/_pyodide/_base.py", line 12, in eval_code\n'
            + '  File "<user-script>", line 3, in <module>\nTypeError: pioneer.go_to_local_point() got an unexpected keyword argument \'Yaw\'',
            'TypeError: *.*() got an unexpected keyword argument *'],
        ['python', "NameError: name 'i_van123' is not defined. Did you mean: 'ivan'?", 'NameError: name * is not defined. Did you mean: *?'],
        ['python', "TypeError: can't multiply sequence by non-int of type 'str'", "TypeError: can't * sequence by non-int of type str"],
        ['python', "OSError: [Errno 29] I/O error(9): '/home/ivan/secret.txt'", 'OSError: [Errno #] */* error(#): *'],
        ['lua', '[string "...."]:5: attempt to call a nil value (global \'led\')', 'attempt to call a nil value (global *)'],
        ['lua', "[string \"....\"]:3: unexpected symbol near '<\\226>'", 'unexpected symbol near *'],
        // Сообщения самого симулятора: русские слова — тильды, латинские имена — звёздочки.
        ['lua', 'ap.push ожидал число, но получил nil', '*.* ~ ~, ~ ~ nil'],
        ['lua', 'Программа остановлена: превышена высота 150', '~ ~: ~ ~ #']
    ];
    for (const [language, raw, expected] of cases) {
        const template = errorTemplate(language as 'lua' | 'python', raw);
        expect([raw, template]).toEqual([raw, expected]);
        // Каждый шаблон клиент присылает как есть — и сервер его принимает целиком.
        expect(safeErrorTemplate(template)).toBe(template);
        expect(template).not.toMatch(/\d|[^\x20-\x7e]/);
        for (const word of template.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []) expect(TEMPLATE_WORDS.has(word)).toBe(true);
        expect(template).not.toMatch(/ivan|secret|Yaw|led\b|push|pioneer|multiply|\/home/i);
    }
    // Длинное сообщение режется по границе слова и всё равно принимается сервером.
    const long = errorTemplate('python', `ValueError: ${'word '.repeat(40)}`);
    expect(long.length).toBeLessThanOrEqual(TEMPLATE_MAX);
    expect(long).toMatch(/^ValueError:( \*)+$/);
    expect(safeErrorTemplate(long)).toBe(long);
});

test('шаблон с чужим текстом сервер не принимает', () => {
    expect(safeErrorTemplate('TypeError: *() got #')).toBe('TypeError: *() got #');
    for (const rejected of ['TypeError:ivan() not defined', 'ivan', 'ошибка', "TypeError: *() got 'secret'", '', '   ', 'x'.repeat(TEMPLATE_MAX + 1), null, 42]) {
        expect(safeErrorTemplate(rejected)).toBeUndefined();
    }
    // Слово из списка в другом регистре — уже не слово из списка.
    expect(safeErrorTemplate('valueerror: ~')).toBeUndefined();
});

test('первая ошибка проверки попадает в историю проверок, а в журнал — категория и шаблон только без объяснения', () => {
    const signals: ScriptErrorSignal[] = [];
    setScriptErrorRecorder((signal) => { signals.push(signal); });
    forgetScriptFailure();
    recordScriptFailure('python', 'runtime', 'py.runtime.nameError', 4,
        'Traceback (most recent call last):\n  File "<user-script>", line 4, in <module>\nNameError: name \'x\' is not defined');
    recordScriptFailure('lua', 'syntax', null, 7, "[string \"...\"]:7: unexpected symbol near ' Privé '");
    // Ожидание закончено первой же ошибкой: свободный запуск после проверки в историю проверок не попадает.
    expect(lastScriptFailure()).toMatchObject({ language: 'python', kind: 'runtime', id: 'py.runtime.nameError', line: 4,
        message: "NameError: name 'x' is not defined", template: null });
    recordScriptFailure('lua', 'syntax', null, 1, "'eof' expected near 'end'");
    expect(lastScriptFailure()).toMatchObject({ id: 'py.runtime.nameError' });
    forgetScriptFailure();
    expect(lastScriptFailure()).toBeNull();
    expect(signals).toEqual([
        { language: 'python', category: 'py.runtime.nameError', template: null, line: 4 },
        { language: 'lua', category: 'lua.syntax.other', template: 'unexpected symbol near *', line: 7 },
        { language: 'lua', category: 'lua.syntax.other', template: 'eof expected near end', line: 1 }
    ]);
});
