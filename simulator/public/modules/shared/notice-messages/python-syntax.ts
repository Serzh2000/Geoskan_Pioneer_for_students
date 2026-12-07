/*
 * Syntax errors of Python (CPython 3.12 in Pyodide) in plain Russian.
 *
 * Input is SyntaxError.msg ("expected ':'", "unexpected indent", ...). The first matching entry wins, so specific
 * entries go first. Python reports many mistakes as a bare "invalid syntax", so those entries also look at the
 * student's line (`source`, already without strings and comments) and step aside (return null) when it does not match.
 * No DOM here: covered by tests/notice-messages.test.ts and tests/python-errors-extra.test.ts.
 */
import { atLine, code, simpleEntry as simple, type DictionaryEntry } from './types.js';

/** The line as Python reads it: no comment and no string contents, so checks look at code only. */
export function pythonCodeOnly(source: string | null | undefined): string | null {
    if (!source) return null;
    let quote = '';
    let out = '';
    for (let i = 0; i < source.length; i++) {
        const char = source[i];
        if (!quote && char === '#') break;
        if (quote) {
            if (char === quote && source[i - 1] !== '\\') { quote = ''; out += char; }
            continue;
        }
        if (char === '"' || char === "'") quote = char;
        out += char;
    }
    return out;
}

const KEYWORDS = new Set(('False None True and as assert async await break class continue def del elif else except finally for from global if '
    + 'import in is lambda nonlocal not or pass raise return try while with yield').split(' '));

const SDK_METHODS = new Set(['arm', 'disarm', 'takeoff', 'land', 'go_to_local_point', 'go_to_local_point_body_fixed', 'point_reached', 'set_manual_speed',
    'get_local_position_lps', 'get_dist_sensor_data', 'get_battery_status', 'get_autopilot_state', 'led_control', 'send_rc_channels', 'lua_script_control',
    'connect', 'disconnect', 'connected', 'get_frame', 'get_cv_frame', 'start', 'stop', 'wait', 'close_connection', 'press', 'grab', 'release']);
export const isSdkMethod = (name: string): boolean => SDK_METHODS.has(name);

/** A word of the line that contains a Russian letter: from the outside it looks the same as a Latin one. */
function russianWord(codeLine: string): string | null {
    return codeLine.match(/[\w\u0400-\u04ff]*[\u0400-\u04ff][\w\u0400-\u04ff]*/)?.[0] ?? null;
}

export const PY_SYNTAX_ENTRIES: DictionaryEntry[] = [
    simple('py.syntax.expectedColon', /expected ':'/, 'Не хватает двоеточия',
        `в конце строки с ${code('if')}, ${code('for')}, ${code('while')} или ${code('def')} нужно двоеточие ${code(':')}. Поставьте его.`,
        { example: 'if height > 1:\n    print("высоко")' }),
    {
        id: 'py.syntax.expectedIndentedBlock',
        test: /expected an indented block(?: after '([^']+)' statement on line (\d+))?/,
        build: (m, { line }) => ({
            title: 'Нужен отступ внутри блока',
            message: m[1]
                ? `После ${code(m[1])} из строки ${m[2]} команды внутри блока должны идти с отступом. Сдвиньте их вправо на 4 пробела.`
                : `${atLine(line)} команды внутри блока должны идти с отступом. Сдвиньте их вправо на 4 пробела.`,
            example: 'for i in range(3):\n    print(i)'
        })
    },
    simple('py.syntax.unexpectedIndent', /unexpected indent/, 'Лишний отступ',
        `строка сдвинута вправо без причины. Уберите пробелы в начале: отступ нужен только внутри ${code('if')}, ${code('for')}, ${code('while')} и ${code('def')}.`),
    simple('py.syntax.unindentMismatch', /unindent does not match any outer indentation level/, 'Отступы не совпали',
        'отступ не совпадает с отступами выше. Выровняйте строку по соседним и не смешивайте пробелы с табуляцией.'),
    simple('py.syntax.tabsSpaces', /inconsistent use of tabs and spaces/, 'Табы и пробелы перемешаны',
        'отступы набраны то табуляцией, то пробелами. Поставьте в отступах только пробелы (четыре на каждый уровень).'),
    simple('py.syntax.unterminatedString', /unterminated (?:f-)?(?:string|triple-quoted string) literal|EOL while scanning (?:f-)?string literal/,
        'Не закрыты кавычки', 'текст открыт кавычкой, но не закрыт. Поставьте такую же кавычку в конце текста.', { example: 'print("Привет!")' }),
    {
        // `if x > 1 {`: braces do not open a block in Python. Steps aside when the brace is a real dictionary.
        id: 'py.syntax.curlyBlock',
        test: /'\{' was never closed|invalid syntax/,
        build: (_m, { line, source }) => source && /\)\s*\{|\b(?:if|elif|for|while|def|else|try)\b[^\n]*\{\s*$/.test(source)
            ? { title: 'Фигурные скобки не нужны', message: `${atLine(line)} блоки в Python выделяют отступом, а не фигурными скобками. Уберите скобки и сдвиньте строки блока вправо на 4 пробела.`,
                example: 'if height > 1:\n    print("высоко")' }
            : null
    },
    {
        id: 'py.syntax.neverClosed',
        test: /'(.)' was never closed/,
        build: (m, { line }) => ({
            title: 'Не закрыта скобка',
            message: `Скобка ${code(m[1])}${line ? ` в строке ${line}` : ''} не закрыта. Добавьте закрывающую скобку ${code({ '(': ')', '[': ']', '{': '}' }[m[1]] || m[1])}.`
        })
    },
    simple('py.syntax.unmatchedBracket', /unmatched '(.)'/, 'Лишняя закрывающая скобка',
        (m) => `стоит лишняя скобка ${code(m[1])}: у неё нет пары. Удалите её или добавьте открывающую.`),
    simple('py.syntax.missingComma', /Perhaps you forgot a comma/, 'Возможно, пропущена запятая',
        'между значениями не хватает запятой. Проверьте списки и аргументы функций.', { example: 'pioneer.go_to_local_point(x=1, y=0, z=1)' }),
    simple('py.syntax.printParens', /Missing parentheses in call to 'print'/, 'У print нужны скобки',
        `${code('print')} пишется со скобками: ${code('print("текст")')}.`),
    {
        // `if height = 1:`, `x + 1 = 5`, `f(a.b = 1)`: assignment where an expression is expected.
        id: 'py.syntax.cannotAssign',
        test: /cannot assign to (.+?)(?: here|$)|invalid syntax\. Maybe you meant '==' or ':=' instead of '='\?|expression cannot contain assignment/,
        build: (m, { line }) => ({
            title: 'Сюда нельзя записать значение',
            message: `${atLine(line)} знак ${code('=')} ставится после имени переменной, а не после ${m[1] ? code(m[1]) : 'выражения'}. Для сравнения используйте ${code('==')}.`,
            example: 'speed = 2\nif speed == 2:\n    ...'
        })
    },
    simple('py.syntax.parameterDefault', /parameter without a default follows parameter with a default/, 'Параметры идут не в том порядке',
        `параметр без значения не может идти после параметра со значением. Переставьте их или задайте значение: ${code('def f(a=1, b=2)')}.`),
    {
        // `import` or `from pioneer_sdk` / `from pioneer_sdk import` with nothing after it.
        id: 'py.syntax.importNameMissing',
        test: /Expected one or more names after 'import'|invalid syntax/,
        build: (_m, { line, source, raw }) => {
            const text = source ?? '';
            const bare = /Expected one or more names after 'import'/.test(raw) || /^\s*import\s*$/.test(text) || /^\s*from\s+[\w.]+\s*$/.test(text);
            const imported = /^\s*from\s+[\w.]+\s+import\s*$/.test(text);
            if (!bare && !imported) return null;
            return { title: 'После import нет имени', message: imported
                ? `${atLine(line)} после ${code('import')} напишите имя, которое берёте из модуля: ${code('from pioneer_sdk import Pioneer')}.`
                : `${atLine(line)} после ${code('import')} нужно написать имя модуля, например ${code('import time')}.` };
        }
    },
    simple('py.syntax.keywordArgumentOrder', /positional argument follows keyword argument/, 'Перепутан порядок аргументов',
        `сначала идут обычные аргументы, а уже за ними — именованные (${code('x=1')}). Поменяйте их местами.`),
    simple('py.syntax.keywordNotName', /keyword can't be an expression/, 'Неверное имя аргумента',
        `перед знаком ${code('=')} в аргументе должно стоять имя параметра, а не число или выражение. Сверьтесь со справочником.`),
    {
        // `fly_to(1, 0, 1, yaw=)`: a named argument with no value.
        id: 'py.syntax.keywordValueMissing',
        test: /expected argument value expression/,
        build: (_m, { line, source }) => {
            const name = source?.match(/(\w+)\s*=\s*[,)]/)?.[1];
            return { title: 'Аргументу не задано значение', message: `${atLine(line)} ${name ? `после ${code(`${name} =`)} ` : ''}нет значения. Допишите его: ${code(name ? `${name} = 90` : 'yaw = 90')}.` };
        }
    },
    simple('py.syntax.expectedExcept', /expected 'except' or 'finally' block/, 'Блок try не закончен',
        `после ${code('try')} нужен блок ${code('except')} или ${code('finally')} с отступом внутри него.`),
    simple('py.syntax.fstring', /f-string:/i, 'Ошибка внутри f-строки',
        `в строке с ${code('f')} перед кавычками не всё в порядке. Проверьте фигурные скобки и кавычки вокруг выражений: ${code('f"Высота: {height}")')}.`),
    simple('py.syntax.eof', /unexpected EOF/, 'Программа оборвалась',
        'программа закончилась раньше, чем закончилась команда. Проверьте последние строки: не закрыты скобки или не дописано выражение.'),
    simple('py.syntax.invalidDecimal', /invalid decimal literal|invalid character/, 'Странный символ в коде',
        'есть символ, который Python не понимает. Часто это русская буква, «умные» кавычки или цифра, склеенная с буквами.'),
    // Everything below is reported by Python as a bare "invalid syntax": each entry looks at the student's line.
    {
        id: 'py.syntax.russianLetter',
        test: /invalid syntax/,
        build: (_m, { line, source }) => {
            const word = russianWord(source ?? '');
            return word ? { title: 'В слове русская буква', message: `${atLine(line)} в слове ${code(word)} есть русская буква: снаружи она неотличима от латинской. Перепечатайте слово, переключившись на английскую раскладку.` } : null;
        }
    },
    {
        // `pioneer.1, 0, 1()`, `cv2.(hsv, LOW, HIGH)`, `cv2.aruco.DICT_4X4_50(cv2.aruco.)`, `x = math.`: no name after the dot.
        id: 'py.syntax.missingMethodName',
        test: /invalid syntax/,
        build: (_m, { line, source }) => {
            const text = source ?? '';
            // The owner is a whole name (`aruco` in `cv2.aruco.(`), not a digit group of a number (`1_000.5`).
            const owner = text.match(/(?<!\w)([A-Za-z_]\w*)\s*\.\s*(?=\d|[^\w\s]|$)/)?.[1]
                // `pioneer.arm().`: the line ends with a dot, the name would stand after it.
                ?? text.match(/([A-Za-z_]\w*(?:\([^()]*\))?(?:\.[A-Za-z_]\w*(?:\([^()]*\))?)*)\.\s*$/)?.[1];
            if (!owner) return null;
            return {
                title: 'Не написано имя после точки',
                message: `${atLine(line)} после ${code(`${owner}.`)} нет имени метода, а сразу идёт дальше. Напишите имя метода после точки: ${code(`${owner}.имя_метода(...)`)}.`,
                hint: 'В заготовках место для имени иногда оставляют пустым или отмечают `___`. Нужное имя написано в задании или в справочнике API.'
            };
        }
    },
    {
        // `pioneer arm()`, `time sleep(1)`: two names in a row, the second one called.
        id: 'py.syntax.missingDot',
        test: /invalid syntax/,
        build: (_m, { line, source }) => {
            const pair = [...(source ?? '').matchAll(/([A-Za-z_]\w*)\s+([A-Za-z_]\w*)\s*\(/g)].find((match) => !KEYWORDS.has(match[1]));
            if (!pair) return null;
            return {
                title: 'Не хватает точки',
                message: `${atLine(line)} два имени подряд: ${code(pair[1])} и ${code(`${pair[2]}()`)}. Если это метод объекта, между ними нужна точка: ${code(`${pair[1]}.${pair[2]}()`)}.`,
                example: 'pioneer.arm()'
            };
        }
    },
    {
        // `fly_to(, 0, 1)`, `square = [(1, 0), (1, 1), , (0, 0)]`: a comma with no value in front of it.
        id: 'py.syntax.missingArgument',
        test: /invalid syntax/,
        build: (_m, { line, source }) => /[(,]\s*,/.test(source ?? '')
            ? { title: 'Перед запятой нет значения', message: `${atLine(line)} перед запятой нет значения: пропущен аргумент или элемент списка. Удалите лишнюю запятую или допишите значение.` }
            : null
    },
    {
        // `from pioneer_sdk import Pioneer()`: the import takes a name, the brackets belong to object creation.
        id: 'py.syntax.importParens',
        test: /invalid syntax/,
        build: (_m, { line, source }) => source && /^\s*from\s+\w+\s+import\s+\w+\s*\(\s*\)/.test(source)
            ? { title: 'После import скобки не нужны', message: `${atLine(line)} после ${code('import')} пишется только имя: ${code('from pioneer_sdk import Pioneer')}. Скобки нужны при создании объекта: ${code('Pioneer()')}.`,
                example: 'from pioneer_sdk import Pioneer\n\npioneer = Pioneer()' }
            : null
    },
    {
        id: 'py.syntax.elseIf',
        test: /invalid syntax/,
        build: (_m, { line, source }) => source && /^\s*else\s+if\b/.test(source)
            ? { title: 'В Python пишут elif', message: `${atLine(line)} вместо ${code('else if')} в Python пишут одно слово ${code('elif')}.`, example: 'if x > 0:\n    print("плюс")\nelif x < 0:\n    print("минус")' }
            : null
    },
    {
        id: 'py.syntax.endKeyword',
        test: /invalid syntax/,
        build: (_m, { line, source }) => source && /\bend\b\s*$/.test(source)
            ? { title: 'В Python нет слова end', message: `${atLine(line)} блоки в Python не закрывают: блок кончается там, где кончается отступ. Удалите ${code('end')} и проверьте отступы.` }
            : null
    },
    {
        id: 'py.syntax.thenKeyword',
        test: /invalid syntax/,
        build: (_m, { line, source }) => source && /\bthen\b/.test(source)
            ? { title: 'Слово then не нужно', message: `${atLine(line)} после условия в Python ставят двоеточие, а слова ${code('then')} нет: ${code('if height > 1:')}` }
            : null
    },
    {
        id: 'py.syntax.wordOperators',
        test: /invalid syntax/,
        build: (_m, { line, source }) => {
            const text = source ?? '';
            // `||` cannot go into a RegExp unescaped, so the two-character operators are looked up as plain text.
            const found = text.includes('&&') ? ['&&', 'and'] : text.includes('||') ? ['||', 'or'] : /(^|[^!=])!(?!=)/.test(text) ? ['!', 'not'] : undefined;
            return found ? { title: `${found[0]} в Python не используют`, message: `${atLine(line)} вместо ${code(found[0])} в Python пишут слово ${code(found[1])}.`,
                example: 'if ready and height > 1:' } : null;
        }
    },
    {
        id: 'py.syntax.otherOperators',
        test: /invalid syntax/,
        build: (_m, { line, source }) => {
            const found = [['=>', 'присваивание — одинарное ='], ['++', 'прибавить единицу: x += 1'], ['--', 'отнять единицу: x -= 1']]
                .find(([symbol]) => (source ?? '').includes(symbol));
            if (found) return { title: `Знак ${found[0]} в Python не используют`, message: `${atLine(line)} в Python ${found[1]}.` };
            return /=\s*!/.test(source ?? '') ? { title: 'Знаки стоят наоборот', message: `${atLine(line)} «не равно» пишется ${code('!=')}: восклицательный знак идёт первым.` } : null;
        }
    },
    {
        id: 'py.syntax.forHeader',
        test: /invalid syntax/,
        build: (_m, { line, source }) => {
            const assignment = /\bfor\s+\w+\s*=/.test(source ?? '');
            return assignment || /\brange\([^)]*\bto\b/.test(source ?? '')
                ? { title: 'Заголовок цикла записан неверно', message: assignment
                    ? `${atLine(line)} в Python цикл пишут так: ${code('for i in range(10):')}, без знака =.`
                    : `${atLine(line)} в ${code('range(...)')} начало и конец пишут через запятую: ${code('range(1, 11)')}.`, example: 'for i in range(1, 11):\n    print(i)' }
                : null;
        }
    },
    {
        id: 'py.syntax.twoDots',
        test: /invalid syntax/,
        build: (_m, { line, source }) => {
            const number = source?.match(/\d+\.\d+\.\d+/)?.[0];
            return number ? { title: 'В числе две точки', message: `${atLine(line)} в числе ${code(number)} две точки. Дробное число содержит одну: ${code('1.5')}.` } : null;
        }
    },
    {
        // `x = 1 +` with nothing on the next line.
        id: 'py.syntax.unfinishedLine',
        test: /invalid syntax/,
        build: (_m, { line, source }) => source && /[-+*/%=]\s*$/.test(source)
            ? { title: 'Строка не закончена', message: `${atLine(line)} строка заканчивается знаком, а продолжение не записано. Допишите значение или перенесите начало выражения на эту строку.` }
            : null
    },
    simple('py.syntax.invalid', /invalid syntax/, 'Python не понял запись',
        'Python не понял запись. Проверьте двоеточия, скобки, кавычки и запятые в этой строке и в строке выше.')
];
