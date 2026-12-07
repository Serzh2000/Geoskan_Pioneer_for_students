/*
 * Dictionary of common Python errors in plain Russian.
 *
 * Syntax input: SyntaxError.msg ("expected ':'", "unexpected indent", ...).
 * Runtime input: a full traceback or just its last line ("NameError: name 'x'
 * is not defined"). The line is taken from the traceback ('File "<user-script>",
 * line 7') or from the caller. Also explains failures of the local Python
 * backend / external bridge and the messages of the simulator's own libraries.
 * The entries are grouped by topic: python-syntax.ts, python-simulator.ts, python-values.ts and here.
 * No DOM here: covered by tests/notice-messages.test.ts and tests/python-errors-extra.test.ts.
 */
import { isSdkMethod, PY_SYNTAX_ENTRIES, pythonCodeOnly } from './python-syntax.js';
import { PY_SIMULATOR_ENTRIES } from './python-simulator.js';
import { PY_VALUE_ENTRIES } from './python-values.js';
import { atLine, code, simpleEntry as simple, type DictionaryEntry, type ErrorExplanation, type ExplainContext } from './types.js';

function lastLine(raw: string): string {
    const lines = String(raw || '').replace(/\r/g, '').split('\n').map((line) => line.trim()).filter(Boolean);
    return lines[lines.length - 1] || '';
}

/** Line of the student's code inside a traceback. */
export function parsePythonTracebackLine(raw: string): number | null {
    const matches = [...String(raw || '').matchAll(/File "<user-script>", line (\d+)/g)];
    if (!matches.length) return null;
    return Number(matches[matches.length - 1][1]);
}

/** `Pioneer.__init__()` in a message is the creation of a `Pioneer()` object. */
const callable = (name: string): string => name.replace(/\.__init__$/, '');
/** Libraries the simulator emulates: a missing name in them is more often an unsupported function than a typo. */
const SIMULATOR_MODULES = new Set(['cv2', 'pioneer_sdk', 'pioneer_sdk2', 'pioneer_rknn', 'numpy', 'np']);

const COMMON_NAMES = ['print', 'range', 'len', 'int', 'str', 'float', 'input', 'import', 'time', 'math', 'random', 'sleep', 'list', 'dict', 'abs', 'round', 'min',
    'max', 'sum', 'sorted', 'True', 'False', 'None', 'pioneer', 'Pioneer', 'camera', 'cv2', 'np', 'frame', 'height', 'speed'];

/** How many single-character edits turn one word into the other (enough to notice a typo of one or two letters). */
function editDistance(a: string, b: string): number {
    let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
    for (let i = 1; i <= a.length; i++) {
        const current = [i];
        for (let j = 1; j <= b.length; j++) current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        previous = current;
    }
    return previous[b.length];
}

/** A well-known name the unknown one is probably a typo of: `prnt` → `print`, `Print` → `print`. */
function closestName(name: string): string | undefined {
    const lower = name.toLowerCase();
    const limit = name.length <= 4 ? 1 : 2;
    return COMMON_NAMES.find((candidate) => candidate.toLowerCase() === lower && candidate !== name)
        ?? COMMON_NAMES.find((candidate) => Math.abs(candidate.length - name.length) <= limit && editDistance(candidate.toLowerCase(), lower) <= limit);
}

const PY_RUNTIME_CORE: DictionaryEntry[] = [
    {
        id: 'py.runtime.nameError',
        test: /NameError: name '([^']+)' is not defined(?:\. Did you mean: '([^']+)'\?)?/,
        build: (m, { line }) => {
            const name = m[1];
            if (/^_+$/.test(name)) {
                return { title: 'Остался пропуск в коде', message: `${atLine(line)} вместо имени стоит ${code(name)}: это пропуск из заготовки. Замените его именем переменной или функции из задания.` };
            }
            if (isSdkMethod(name)) {
                return { title: 'Метод вызван без объекта', message: `${atLine(line)} вызывается ${code(`${name}()`)}, но это метод дрона, а не отдельная функция. Напишите ${code(`pioneer.${name}()`)}: с именем вашей переменной и точкой.`, example: `pioneer = Pioneer()\npioneer.${name}()` };
            }
            const suggested = m[2] ?? closestName(name);
            return {
                title: `Имя ${name} не найдено`,
                message: `${atLine(line)} используется ${code(name)}, но Python такого имени не знает. ${suggested ? `Возможно, имелось в виду ${code(suggested)}. ` : ''}Проверьте написание (большие и маленькие буквы различаются) и то, что переменная создана выше, а модуль подключён через ${code('import')}.`,
                example: `${name} = 1\nprint(${name})`
            };
        }
    },
    simple('py.runtime.moduleNotFound', /(?:ModuleNotFoundError|ImportError): No module named '([^']+)'/, (m) => `Модуль ${m[1]} недоступен`,
        (m) => `подключается модуль ${code(m[1])}, которого нет в симуляторе. Проверьте название или используйте ${code('pioneer_sdk')}, ${code('time')} и стандартные модули.`,
        { example: 'from pioneer_sdk import Pioneer\nimport time' }),
    simple('py.runtime.importName', /ImportError: cannot import name '([^']+)'(?: from '([^']+)')?/, (m) => `Не найдено ${m[1]}`,
        (m) => `из ${m[2] ? code(m[2]) : 'модуля'} запрашивается ${code(m[1])}, но такого имени там нет. Проверьте написание.`),
    {
        id: 'py.runtime.attributeError',
        test: /AttributeError: '([^']+)' object has no attribute '([^']+)'(?:\. Did you mean: '([^']+)'\?)?/,
        build: (m, { line }) => {
            const blank = /^_+$/.test(m[2]);
            return {
                title: blank ? 'Остался пропуск в коде' : `Нет метода ${m[2]}`,
                message: blank
                    ? `${atLine(line)} после точки стоит ${code(m[2])}: это пропуск из заготовки. Замените его именем метода из задания.`
                    : `${atLine(line)} у объекта типа ${code(m[1])} нет ${code(m[2])}. ${m[3] ? `Возможно, имелось в виду ${code(m[3])}. ` : ''}Проверьте написание метода и справочник.`
            };
        }
    },
    simple('py.runtime.attributeErrorModule', /AttributeError: module '([^']+)' has no attribute '([^']+)'/, (m) => `В ${m[1]} нет ${m[2]}`,
        (m) => `в модуле ${code(m[1])} нет ${code(m[2])}. ${SIMULATOR_MODULES.has(m[1]) ? 'Библиотеки симулятора знают не всё, что есть в настоящих: сверьтесь со справочником.' : 'Проверьте написание.'}`),
    {
        id: 'py.runtime.noneType',
        test: /TypeError: 'NoneType' object (?:is not subscriptable|is not iterable|is not callable|has no attribute '([^']+)'|has no len\(\))|AttributeError: 'NoneType' object has no attribute '([^']+)'|TypeError: object of type 'NoneType' has no len\(\)|TypeError: argument of type 'NoneType' is not iterable/,
        build: (_m, { line }) => ({
            title: 'Вместо значения — None',
            message: `${atLine(line)} работа идёт со значением None, то есть «ничего». Скорее всего, функция ничего не вернула или переменная не заполнена.`
        })
    },
    simple('py.runtime.keywordArgument', /TypeError: ([\w.]+)\(\) got an unexpected keyword argument '([^']+)'/, 'Нет такого аргумента',
        (m) => `у ${code(`${callable(m[1])}(...)`)} нет параметра с именем ${code(m[2])}. Проверьте написание: возможно, опечатка или у параметра другое имя.`),
    simple('py.runtime.argumentTwice', /TypeError: [\w.]+\(\) got multiple values for argument '([^']+)'/, 'Аргумент задан дважды',
        (m) => `аргумент ${code(m[1])} передан и по порядку, и по имени. Оставьте один способ.`),
    {
        // The name in the message can carry a dot: `Pioneer.go_to_local_point() missing ...`.
        id: 'py.runtime.argCount',
        test: /TypeError: ([\w.]+)\(\) (?:takes|missing|got)[^\n]*(?:argument|arguments)/,
        build: (m, { line, raw }) => {
            const missing = raw.match(/missing (\d+) required (?:positional )?arguments?: ([^\n]+)/);
            const extra = raw.match(/takes (?:from \d+ to )?\d+ positional arguments? but (\d+) were given/);
            const none = /takes no arguments/.test(raw);
            return {
                title: `Неверные аргументы у ${callable(m[1])}`,
                message: missing
                    ? `${atLine(line)} в ${code(`${callable(m[1])}(...)`)} не хватает значений: ${missing[2]}. Добавьте их в скобки.`
                    : extra
                        ? `${atLine(line)} в ${code(`${callable(m[1])}(...)`)} передано лишних аргументов: получилось ${extra[1]}. Уберите лишнее или сверьтесь со справочником.`
                        : none
                            ? `${atLine(line)} в ${code(`${callable(m[1])}(...)`)} аргументов быть не должно. Уберите их.`
                            : `${atLine(line)} в ${code(`${callable(m[1])}(...)`)} передано неверное количество или названия аргументов. Сверьтесь со справочником.`
            };
        }
    },
    simple('py.runtime.notCallable', /TypeError: '([^']+)' object is not callable/, 'Это не функция',
        (m) => `значение типа ${code(m[1])} вызывается как функция. Уберите скобки или проверьте, не затёрли ли вы имя функции переменной.`)
];

const PY_RUNTIME_REST: DictionaryEntry[] = [
    simple('py.runtime.zeroDivision', /ZeroDivisionError|division by zero/, 'Деление на ноль',
        'число делится на ноль. Проверьте делитель перед делением.', { example: 'if count != 0:\n    average = total / count' }),
    simple('py.runtime.indexError', /IndexError: (?:list|tuple|string) index out of range/, 'Элемента с таким номером нет',
        'запрашивается элемент списка, которого нет. Номера идут с нуля, а последний элемент — на единицу меньше длины списка.'),
    simple('py.runtime.keyError', /KeyError: (.+)/, 'Нет такого ключа',
        (m) => `в словаре нет ключа ${code(m[1])}. Проверьте написание ключа.`),
    simple('py.runtime.popEmpty', /IndexError: pop from empty list/, 'Список пуст',
        'из пустого списка нечего доставать (pop). Проверьте, что в списке есть элементы, или задайте запасное значение: `items.pop(0) if items else 0`.'),
    {
        // `x[0] = 1` where x is a number or a string.
        id: 'py.runtime.itemAssignment',
        test: /TypeError: '(\w+)' object does not support item assignment/,
        build: (m, { line }) => ({
            title: 'Элемент нельзя записать',
            message: `${atLine(line)} в значение типа ${code(m[1])} нельзя записать элемент по номеру: это не список. Создайте список или измените значение переменной целиком.`
        })
    },
    {
        id: 'py.runtime.valueError',
        test: /ValueError: (?:invalid literal for (?:int|float)\(\)(?: with base \d+)?:|could not convert string to (?:float|int):) (.+)/,
        build: (m, { line }) => ({
            title: 'Это не число',
            message: `${atLine(line)} из значения ${code(m[1])} нельзя сделать число. Проверьте, что в нём только цифры (и одна точка).`
        })
    },
    simple('py.runtime.recursion', /RecursionError/, 'Функция зовёт сама себя',
        'функция вызывает сама себя без конца. Добавьте условие, при котором она остановится.'),
    simple('py.runtime.indentation', /IndentationError: (.+)/, 'Проблема с отступами',
        'отступы расставлены неверно. Выровняйте строки внутри блока на одну и ту же глубину.'),
    {
        id: 'py.bridge.unavailable',
        test: /Не удалось получить события внешнего Python bridge/i,
        build: () => ({
            title: 'Нет связи с Python на ПК',
            message: 'Симулятор не достучался до внешнего Python. Проверьте, что программа с Python запущена на этом же компьютере, и попробуйте ещё раз.'
        })
    },
    {
        // `round(math)`: a module is passed where a number or a value is expected.
        id: 'py.runtime.moduleAsValue',
        test: /TypeError: type module doesn't define __\w+__ method/,
        build: (_m, { line }) => ({
            title: 'Вместо значения — модуль',
            message: `${atLine(line)} туда, где ждут число или другое значение, передан целый модуль (${code('math')}, ${code('time')}). Модуль — это набор функций: обратитесь к одной из них через точку, например ${code('math.sqrt(16)')}.`
        })
    },
    {
        // The last resort: the interpreter's own text, shortened.
        id: 'py.runtime.typeError',
        test: /TypeError: (.+)/,
        build: (m, { line }) => ({
            title: 'Значение неподходящего типа',
            message: `${atLine(line)} значение не того типа: ${m[1].slice(0, 120)}. Проверьте, что числа, тексты и списки используются по назначению.`
        })
    }
];

const RUNTIME_ENTRIES: DictionaryEntry[] = [...PY_SIMULATOR_ENTRIES, ...PY_RUNTIME_CORE, ...PY_VALUE_ENTRIES, ...PY_RUNTIME_REST];

function lookup(entries: DictionaryEntry[], kind: 'syntax' | 'runtime', raw: string, context: ExplainContext): ErrorExplanation | null {
    const text = String(raw || '').replace(/\r/g, '');
    const line = parsePythonTracebackLine(text) ?? (typeof context.line === 'number' ? context.line : null);
    const last = lastLine(text);
    // Only the code of the line: string contents and comments must not look like a mistake.
    const facts = { line, source: kind === 'syntax' ? pythonCodeOnly(context.source) : (context.source ?? null) };
    for (const entry of entries) {
        for (const haystack of [last, text]) {
            const match = haystack.match(entry.test);
            if (match) {
                const built = entry.build(match, { ...facts, raw: text });
                if (built) return { id: entry.id, line, ...built };
            }
        }
    }
    return null;
}

export function explainPythonSyntaxError(raw: string, context: ExplainContext = {}): ErrorExplanation | null {
    return lookup(PY_SYNTAX_ENTRIES, 'syntax', raw, context);
}

export function explainPythonRuntimeError(raw: string, context: ExplainContext = {}): ErrorExplanation | null {
    return lookup(RUNTIME_ENTRIES, 'runtime', raw, context);
}

export function explainPythonError(kind: 'syntax' | 'runtime', raw: string, context: ExplainContext = {}): ErrorExplanation | null {
    return kind === 'syntax' ? explainPythonSyntaxError(raw, context) : explainPythonRuntimeError(raw, context);
}

export const pythonDictionaryIds = {
    syntax: PY_SYNTAX_ENTRIES.map((entry) => entry.id),
    runtime: RUNTIME_ENTRIES.map((entry) => entry.id)
};
