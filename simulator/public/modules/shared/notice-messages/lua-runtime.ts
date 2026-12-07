/*
 * Runtime errors of the Lua interpreter (fengari) and of the simulator ("fsm error: ...", "Константа ... должна
 * использоваться с префиксом Ev.") in plain Russian. The first matching entry wins. The explanations of the
 * simulator's own mission errors live in lua-runtime-missions.ts.
 * No DOM here: covered by tests/notice-messages.test.ts and tests/lua-errors-extra.test.ts.
 */
import { atLine, code, type DictionaryEntry } from './types.js';
import { explainFsm, explainSimultaneous } from './lua-runtime-missions.js';

const TYPE_NAMES: Record<string, string> = {
    nil: 'пустое значение (nil)',
    number: 'число',
    string: 'текст',
    table: 'таблица',
    boolean: 'логическое значение',
    function: 'функция',
    userdata: 'объект симулятора',
    thread: 'сопрограмма'
};

function typeName(raw: string): string {
    return TYPE_NAMES[raw] || raw;
}

const UNAVAILABLE_LIBRARIES = new Set(['io', 'os', 'debug', 'package', 'require', 'dofile', 'loadfile', 'load', 'loadstring', 'collectgarbage']);

/** `(global 'foo')`, `(local 'x')`, `(field 'y')`, `(method 'z')`, `(upvalue 'u')` -> what and which name. */
export function parseVariableHint(body: string): { kind: string; name: string } | null {
    const match = body.match(/\((global|local|field|method|upvalue|constant) '([^']+)'\)/);
    return match ? { kind: match[1], name: match[2] } : null;
}

export const LUA_RUNTIME_ENTRIES: DictionaryEntry[] = [
    {
        id: 'lua.runtime.fsmTransition',
        test: /fsm error:\s*invalid transition from\s+([A-Z_]+)\s+by command\s+([A-Z_]+)/i,
        build: (m) => explainFsm(m[1], m[2])
    },
    {
        id: 'lua.runtime.fsmGeneric',
        test: /fsm error:/i,
        build: () => ({
            title: 'Команда не в свой черёд',
            message: 'Эта команда не подходит к текущему этапу полёта. Соблюдайте порядок: подготовка, взлёт, маршрут, посадка.'
        })
    },
    {
        id: 'lua.runtime.evMissingPrefix',
        test: /константа [`"]?([A-Z0-9_]+)[`"]? должна использоваться с префиксом [`"]?Ev\.[`"]?/i,
        build: (m) => {
            const name = m[1].toUpperCase();
            return {
                title: `Нужно писать Ev.${name}`,
                message: `Константу ${code(name)} нужно писать с префиксом: ${code(`Ev.${name}`)}. Замените её везде в условиях и вызовах.`,
                example: `if event == Ev.${name} then\n    ...\nend`
            };
        }
    },
    {
        id: 'lua.runtime.evUnknown',
        test: /событие или команда [`"]?([A-Z0-9_]+)[`"]? отсутствует в справочнике lua api/i,
        build: (m) => {
            const name = m[1].toUpperCase();
            return {
                title: 'Такого события нет',
                message: `Название ${code(name)} не найдено среди событий и команд. Проверьте написание в справочнике и пишите ${code('Ev.ИМЯ')}.`,
                hint: 'Частая причина — опечатка в одной букве, например MCE_TAKOFF вместо MCE_TAKEOFF. Правильные названия есть в «Справочнике API» (кнопка в шапке редактора).'
            };
        }
    },
    {
        id: 'lua.runtime.simultaneous',
        test: /команды миссии запущены одновременно без паузы:\s*([A-Za-z_,\s]+)\./i,
        build: (m) => explainSimultaneous(m[1])
    },
    {
        id: 'lua.runtime.simultaneousEnglish',
        test: /Commands ([A-Za-z_,\s]+?) run at the same time/i,
        build: (m) => explainSimultaneous(m[1])
    },
    {
        id: 'lua.runtime.infiniteLoop',
        test: /зависла в (?:бесконечном )?цикле|infinite loop|too long without yielding/i,
        build: () => ({
            title: 'Цикл не даёт дрону лететь',
            message: `Цикл крутится без остановки и без ожидания, поэтому симулятор остановил программу. Добавьте в цикл ${code('sleep(0.1)')} или условие выхода.`,
            hint: 'Внутри бесконечного цикла нужна пауза, иначе всё время уходит на цикл и дрон не получает управление.',
            example: 'while true do\n    sleep(0.1)\nend'
        })
    },
    {
        id: 'lua.runtime.stackOverflow',
        test: /stack overflow/i,
        build: (_m, { line }) => ({
            title: 'Функция зовёт сама себя',
            message: `${atLine(line)} функция вызывает сама себя без конца. Добавьте условие, при котором она остановится.`
        })
    },
    {
        id: 'lua.runtime.callNil',
        test: /attempt to call a nil value(?: \((global|local|field|method|upvalue) '([^']+)'\))?/,
        build: (m, { line }) => {
            const name = m[2];
            if (name && UNAVAILABLE_LIBRARIES.has(name)) {
                return {
                    title: 'Эта функция недоступна',
                    message: `${atLine(line)} вызывается ${code(name)}, но в симуляторе она недоступна. Задачу можно решить командами автопилота и таймерами.`
                };
            }
            if (!name) {
                return {
                    title: 'Вызвана несуществующая функция',
                    message: `${atLine(line)} вызывается то, чего нет. Проверьте имя функции: Lua различает большие и маленькие буквы.`
                };
            }
            const what = m[1] === 'method' || m[1] === 'field' ? 'метода' : 'функции';
            return {
                title: m[1] === 'method' || m[1] === 'field' ? `Нет метода ${name}` : `Нет функции ${name}`,
                message: `${atLine(line)} вызывается ${code(name)}, но такого ${what} нет. Проверьте написание: Lua различает большие и маленькие буквы.`,
                hint: 'Если функция ваша, она должна быть объявлена выше места вызова. Если это команда симулятора, сверьте имя со справочником.',
                example: `function ${name}()\n    -- ...\nend\n\n${name}()`
            };
        }
    },
    {
        id: 'lua.runtime.callNonFunction',
        test: /attempt to call a (number|string|table|boolean|function|userdata) value(?: \((global|local|field|method|upvalue) '([^']+)'\))?/,
        build: (m, { line }) => ({
            title: m[3] ? `${m[3]} — это не функция` : 'Это не функция',
            message: `${atLine(line)} со скобками вызывается ${m[3] ? code(m[3]) : 'значение'}, но это ${typeName(m[1])}. Уберите скобки или проверьте, не затёрли ли вы имя функции переменной.`
        })
    },
    {
        id: 'lua.runtime.indexNil',
        test: /attempt to index a nil value/,
        build: (m, { line, raw }) => {
            const variable = parseVariableHint(raw);
            const name = variable?.name;
            if (name && UNAVAILABLE_LIBRARIES.has(name)) {
                return {
                    title: 'Эта часть Lua недоступна',
                    message: `${atLine(line)} используется ${code(name)}, но в симуляторе такого набора функций нет. Используйте команды автопилота и таймеры.`
                };
            }
            if (name) {
                return {
                    title: `${name} пока пусто`,
                    message: `${atLine(line)} у ${code(name)} запрашивается поле или метод, но в ${code(name)} ничего нет (nil). Создайте и заполните её до этой строки.`,
                    hint: 'Так бывает, если переменная не создана, написана с опечаткой или функция ничего не вернула.',
                    example: `${name} = {}\n${name}.x = 1`
                };
            }
            return {
                title: 'Обращение к пустому значению',
                message: `${atLine(line)} запрашивается поле у значения, которого нет (nil). Проверьте, что переменная создана и в ней что-то лежит.`
            };
        }
    },
    {
        // `x.y` where x is a number or a boolean: only tables and simulator objects have fields.
        id: 'lua.runtime.indexType',
        test: /attempt to index a (number|string|boolean|function|userdata|thread) value(?: \((global|local|field|method|upvalue) '([^']+)'\))?/,
        build: (m, { line }) => ({
            title: m[3] ? `У ${m[3]} нет полей` : 'У значения нет полей',
            message: `${atLine(line)} у ${m[3] ? code(m[3]) : 'значения'} запрашивается поле через точку, а это ${typeName(m[1])}. Поля есть только у таблиц и объектов симулятора: проверьте, что лежит в переменной.`,
            hint: 'Частая причина — переменная перезаписана числом или функция вернула не то, что ожидалось.'
        })
    },
    {
        // `t[key] = 1` with an empty key.
        id: 'lua.runtime.tableIndexNil',
        test: /table index is (nil|NaN)/,
        build: (m, { line }) => ({
            title: 'Пустой ключ в таблице',
            message: `${atLine(line)} в таблицу записывают по ключу, в котором ${m[1] === 'nil' ? 'ничего нет (nil)' : 'не число (NaN)'}. Задайте ключ до записи.`
        })
    },
    {
        id: 'lua.runtime.arithmetic',
        test: /attempt to perform arithmetic on (?:a |an )?(\w+) value/,
        build: (m, { line, raw }) => {
            const variable = parseVariableHint(raw);
            const name = variable?.name;
            const typeLabel = typeName(m[1]);
            const target = name ? `${code(name)} — ${typeLabel}` : `в расчёте ${typeLabel}`;
            return {
                title: m[1] === 'nil' ? 'Считаем с пустым значением' : 'Считать можно только числа',
                message: `${atLine(line)} в расчёте участвует ${m[1] === 'nil' ? (name ? `${code(name)}, а в ней пусто (nil)` : 'пустое значение (nil)') : target}. ${name ? `Задайте ${code(name)} число до этой строки.` : 'Проверьте, что все части расчёта — числа.'}`,
                hint: 'Пустое значение появляется, когда переменная не создана или имя написано с опечаткой. Текст вроде "5" тоже не число: используйте tonumber("5").',
                example: name ? `${name} = 1\nresult = ${name} + 2` : 'speed = 1\nresult = speed + 2'
            };
        }
    },
    {
        id: 'lua.runtime.compare',
        test: /attempt to compare (?:two )?(\w+)(?: with (\w+)| values)/,
        build: (m, { line }) => {
            const first = m[1];
            const second = m[2] || m[1];
            const hasNil = first === 'nil' || second === 'nil';
            return {
                title: hasNil ? 'Сравнение с пустым значением' : 'Сравниваются разные типы',
                message: hasNil
                    ? `${atLine(line)} число сравнивается с пустым значением (nil). Проверьте, что переменная в условии создана и получила значение до сравнения.`
                    : `${atLine(line)} сравниваются ${typeName(first)} и ${typeName(second)}. Сравнивать с ${code('<')} и ${code('>')} можно только два числа или два текста.`,
                example: 'height = 0\nif height < 1 then\n    ...\nend'
            };
        }
    },
    {
        id: 'lua.runtime.concatenate',
        test: /attempt to concatenate (?:a |an )?(\w+) value/,
        build: (m, { line, raw }) => {
            const name = parseVariableHint(raw)?.name;
            return {
                title: 'Склеить не получилось',
                message: `${atLine(line)} к тексту через ${code('..')} добавляется ${name ? code(name) : 'значение'}, а это ${typeName(m[1])}. ${m[1] === 'nil' ? 'Сначала задайте значение переменной.' : `Оберните в ${code('tostring(...)')}.`}`,
                example: 'print("Высота: " .. tostring(height))'
            };
        }
    },
    {
        id: 'lua.runtime.length',
        test: /attempt to get length of (?:a |an )?(\w+) value/,
        build: (m, { line }) => ({
            title: 'У значения нет длины',
            message: `${atLine(line)} запрашивается длина через ${code('#')} у значения типа «${typeName(m[1])}». Длину можно узнать только у текста и таблицы.`
        })
    },
    {
        // The simulator's own check of the Lua API arguments (lua/setup-script.ts): `ap.push ожидал число, но получил nil`.
        id: 'lua.runtime.argumentNumber',
        test: /([\w.]+(?:\(\w+\))?) ожидал число, но получил (\w+)/,
        build: (m, { line }) => ({
            title: 'Неверный аргумент',
            message: `${atLine(line)} в ${code(m[1])} должно быть число, а передан ${typeName(m[2])}. ${m[2] === 'nil' ? 'В переменной ничего нет: задайте ей значение до этой строки.' : 'Проверьте, что лежит в переменной: возможно, там текст.'}`,
            hint: 'Частая причина — имя переменной написано с опечаткой: тогда Lua не находит её и видит пустое значение (nil).'
        })
    },
    {
        // `Timer.callLater(1, blink())`: the result of a call stands where the function itself is needed.
        id: 'lua.runtime.argumentFunction',
        test: /([\w.]+(?:\(\w+\))?) ожидал функцию callback, но получил (\w+)/,
        build: (m, { line }) => ({
            title: 'Вместо функции — другое значение',
            message: `${atLine(line)} в ${code('Timer.callLater(delay, callback)')} нужна функция, а передан ${typeName(m[2])}. Передайте имя функции без скобок (${code('blink')}) или оберните вызов с аргументами: ${code('function() blink(0.5) end')}.`,
            example: 'Timer.callLater(1, blink)\nTimer.callLater(1, function() blink(0.5) end)'
        })
    },
    {
        id: 'lua.runtime.badArgument',
        test: /bad argument #(\d+) to '([^']+)'(?: \((.*)\))?/,
        build: (m, { line }) => {
            const detail = m[3] || '';
            const typed = detail.match(/(\w+) expected, got (\w+|no value)/);
            const reason = typed
                ? `ожидается ${typeName(typed[1])}, а передано ${typed[2] === 'no value' ? 'ничего' : typeName(typed[2])}`
                : detail || 'передан неподходящий аргумент';
            return {
                title: `Неверный аргумент у ${m[2]}`,
                message: `${atLine(line)} в ${code(`${m[2]}(...)`)} аргумент №${m[1]}: ${reason}. Проверьте порядок и количество значений в скобках.`,
                hint: 'Частая причина — переменная с этим значением ещё пустая (nil) или написана с опечаткой.'
            };
        }
    },
    {
        id: 'lua.runtime.forLoop',
        test: /'for' (initial value|limit|step) must be a number/,
        build: (m, { line }) => {
            const part = m[1] === 'initial value' ? 'начало' : m[1] === 'limit' ? 'конец' : 'шаг';
            return {
                title: 'В цикле for нужно число',
                message: `${atLine(line)} ${part} счётчика ${code('for')} не число. Проверьте значения в заголовке цикла.`,
                example: 'for i = 1, 5 do\n    print(i)\nend'
            };
        }
    },
    {
        id: 'lua.runtime.divideByZero',
        test: /attempt to (?:perform 'n(?:\/\/|%%?)0'|divide by zero)/,
        build: (_m, { line }) => ({
            title: 'Деление на ноль',
            message: `${atLine(line)} число делится на ноль. Проверьте делитель перед делением.`
        })
    },
    {
        id: 'lua.runtime.noIntegerRepresentation',
        test: /number has no integer representation/,
        build: (_m, { line }) => ({
            title: 'Нужно целое число',
            message: `${atLine(line)} там, где ждут целое число, передано дробное. Округлите его через ${code('math.floor(...)')}.`
        })
    }
];

