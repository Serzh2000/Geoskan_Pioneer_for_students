/*
 * Syntax errors of the Lua interpreter (fengari) in plain Russian.
 *
 * Input is the raw message of the interpreter ("[string "..."]:3: 'then' expected"), output is a title, a message
 * with the cause and the next step, and an example. The first matching entry wins, so specific entries go first.
 * When the student's line is known (`source`), the explanation names the exact place: the interpreter reports
 * many mistakes one token later, and the same message can mean different things.
 * The second half of the list (values, brackets, numbers, strings) lives in lua-syntax-values.ts and is spread
 * after the entries below: the order of entries is part of the contract.
 * No DOM here: covered by tests/notice-messages.test.ts and tests/lua-errors-extra.test.ts.
 */
import { BLOCK_NAMES, strangeSymbolNote } from './lua-symbols.js';
import { atLine, code, type DictionaryEntry } from './types.js';
import { LUA_SYNTAX_VALUE_ENTRIES } from './lua-syntax-values.js';

export const LUA_SYNTAX_ENTRIES: DictionaryEntry[] = [
    {
        id: 'lua.syntax.callLaterCall',
        test: /'\)' expected \(to close '\(' at line \d+\) near 'end'/,
        build: () => ({
            title: 'Лишний end в Timer.callLater',
            message: 'Похоже, в `Timer.callLater(...)` вместо функции передан её вызов. Передайте имя функции без скобок или оберните вызов в `function() ... end`.',
            hint: 'В записи вроде `Timer.callLater(1, changeColor({0,1,0}) end)` появляется лишний `end`. Готовую функцию передают без скобок, а вызов с аргументами оборачивают в `function() ... end`.',
            example: 'Timer.callLater(1, blinkGreen)\nTimer.callLater(1, function() changeColor({0, 1, 0}) end)'
        })
    },
    {
        id: 'lua.syntax.brokenName',
        test: /unexpected symbol near 'or'/,
        build: (_m, { line }) => ({
            title: 'Имя разорвано пробелом',
            message: `${atLine(line)} слово \`or\` попало внутрь имени. Скорее всего, имя переменной или функции разбилось на две части. Склейте его обратно.`,
            hint: 'Например, вместо `changeColor` случайно написано `changeCol or`. Проверьте, нет ли пробела посреди имени.',
            example: 'changeColor({0, 1, 0})'
        })
    },
    {
        // Any error next to a character Lua cannot read: a Russian letter in the code, typographic quotes, a degree sign.
        id: 'lua.syntax.strangeSymbol',
        test: /near '<\\(\d+)>/,
        build: (m, { line, source }) => {
            const note = strangeSymbolNote(source, m[1]);
            return {
                title: 'Необычный символ в коде',
                message: `${atLine(line)} есть символ, который Lua не понимает. ${note || 'Часто это русская буква, «умные» кавычки или длинное тире.'} Перепечатайте этот фрагмент вручную.`,
                hint: 'Код пишется английскими буквами и обычными прямыми кавычками "…". Русский текст допустим только внутри кавычек и комментариев.'
            };
        }
    },
    {
        // `Sensors.()`, `Ev. then`, `function (event)`: the place where a name must be is empty or holds something else.
        id: 'lua.syntax.missingName',
        test: /<name> expected near '?([^'<]+|<eof>)'?/,
        build: (m, { line, source }) => {
            const token = m[1];
            const named = token === '(' ? 'сразу идут скобки' : token === '<eof>' ? 'строка закончилась' : token === 'nil' ? 'стоит `nil`'
                : /^\d/.test(token) ? `стоит число ${code(token)}` : `стоит слово ${code(token)}`;
            // `function (event)`: the function itself has no name.
            if (/^\s*(?:local\s+)?function\s*\(/.test(source ?? '')) {
                return {
                    title: 'У функции нет имени',
                    message: `${atLine(line)} после ${code('function')} нужно написать имя функции и только потом скобки.`,
                    example: 'function callback(event)\n    ...\nend'
                };
            }
            // `Sensors.` or `timer:` followed by anything but a name. The owner is a whole name, not a part of a number.
            const owner = source?.match(/(?<![\w.])([A-Za-z_]\w*)\s*[.:]\s*(?=[^\w\s]|nil\b|then\b|end\b|do\b|else\b|elseif\b|until\b|$)/)?.[1];
            if (owner || /^(?:\(|nil$|\d|then$|end$|do$|else$|elseif$|until$|<eof>$)/.test(token)) {
                const examples: Record<string, string> = { Sensors: 'Sensors.gyro()', ap: 'ap.push(Ev.MCE_PREFLIGHT)', Ev: 'Ev.MCE_TAKEOFF', Timer: 'Timer.callLater(1, blink)' };
                return {
                    title: owner ? 'Не написано имя после точки' : 'Здесь нет имени',
                    message: owner
                        ? `${atLine(line)} после ${code(`${owner}.`)} ${named}, а там должно быть имя метода или константы. Допишите его.`
                        : `${atLine(line)} ${named}, а здесь должно стоять имя. Допишите его.`,
                    hint: 'В заготовках место для имени иногда оставляют пустым или отмечают `___`. Нужное имя написано в задании или в справочнике API.',
                    example: owner ? (examples[owner] ?? `${owner}.имяМетода()`) : 'local gx, gy, gz = Sensors.gyro()'
                };
            }
            return {
                title: 'Здесь нужно имя',
                message: `${atLine(line)} вместо имени стоит число или знак. Имя должно начинаться с буквы, например ${code('speed')}.`
            };
        }
    },
    {
        // `function red_signal(0.25)`: a value in the parameter list.
        id: 'lua.syntax.parameterName',
        test: /<name> or '\.\.\.' expected near '([^']*)'/,
        build: (m, { line }) => ({
            title: 'В скобках функции нужны имена',
            message: `${atLine(line)} в скобках после имени функции должно стоять имя параметра, а там ${code(m[1])}. Параметр — это имя, которому при вызове передадут значение.`,
            example: 'local function red_signal(level)\n    leds:set(0, level, 0, 0)\nend\n\nred_signal(0.25)'
        })
    },
    {
        id: 'lua.syntax.missingEnd',
        test: /'end' expected(?: \(to close '(\w+)' at line (\d+)\))?/,
        build: (m, { line }) => {
            const opener = m[1] ? BLOCK_NAMES[m[1]] || m[1] : null;
            const openedAt = m[2] ? Number(m[2]) : null;
            const where = opener && openedAt
                ? `Блок ${code(opener)}, начатый в строке ${openedAt}, не закрыт.`
                : `${atLine(line)} не хватает слова ${code('end')}.`;
            return {
                title: 'Не хватает end',
                message: `${where} Добавьте ${code('end')} там, где блок должен закончиться.`,
                hint: `Каждому ${code('if')}, ${code('for')}, ${code('while')} и ${code('function')} нужен свой ${code('end')}. Удобно ставить его сразу после открытия блока и писать код между ними.`,
                example: 'if x > 0 then\n    print("положительное")\nend'
            };
        }
    },
    {
        id: 'lua.syntax.extraEnd',
        test: /<eof> expected near '(end|else|elseif|until)'/,
        build: (m, { line }) => ({
            title: m[1] === 'end' ? 'Лишний end' : `Лишнее слово ${m[1]}`,
            message: `${atLine(line)} слово ${code(m[1])} лишнее: все блоки перед ним уже закрыты. Удалите его или проверьте, не потерялось ли начало блока выше.`,
            hint: 'Посчитайте: сколько открывающих слов (`if`, `for`, `while`, `function`) и сколько `end`. Их должно быть поровну.'
        })
    },
    {
        id: 'lua.syntax.missingThen',
        test: /'then' expected/,
        build: (_m, { line }) => ({
            title: 'После условия нужно then',
            message: `${atLine(line)} после условия ${code('if')} пропущено слово ${code('then')}. Допишите его в конце строки с условием.`,
            example: 'if height > 1 then\n    print("высоко")\nend'
        })
    },
    {
        id: 'lua.syntax.missingDo',
        test: /'do' expected/,
        build: (_m, { line }) => ({
            title: 'После цикла нужно do',
            message: `${atLine(line)} после заголовка цикла пропущено слово ${code('do')}. Допишите его в конце строки.`,
            example: 'for i = 1, 3 do\n    print(i)\nend'
        })
    },
    {
        id: 'lua.syntax.missingUntil',
        test: /'until' expected/,
        build: (_m, { line }) => ({
            title: 'Цикл repeat не закрыт',
            message: `${atLine(line)} цикл ${code('repeat')} должен заканчиваться словом ${code('until')} с условием выхода. Добавьте его.`,
            example: 'repeat\n    sleep(0.1)\nuntil done'
        })
    },
    {
        id: 'lua.syntax.missingEquals',
        test: /'=' expected near/,
        build: (_m, { line }) => ({
            title: 'Не хватает знака =',
            message: `${atLine(line)} после имени ожидается ${code('=')}. Если это вызов функции, проверьте скобки: ${code('имя(...)')}.`,
            example: 'speed = 2\nleds:set(0, 1, 0, 0)'
        })
    },
    {
        // `print(1 2)`: Lua expected the closing bracket because a comma is missing between the values.
        id: 'lua.syntax.missingComma',
        test: /'\)' expected near '(\w+)'/,
        build: (m, { line }) => ({
            title: 'Не хватает запятой',
            message: `${atLine(line)} перед ${code(m[1])} нет запятой: Lua ждал либо запятую, либо закрывающую скобку. Разделите значения запятой.`,
            example: 'print(1, 2)'
        })
    },
    {
        id: 'lua.syntax.missingParen',
        test: /'\)' expected(?: \(to close '\(' at line (\d+)\))? near/,
        build: (m, { line }) => ({
            title: 'Не закрыта скобка',
            message: m[1]
                ? `Скобка, открытая в строке ${m[1]}, не закрыта. Добавьте ${code(')')} в конце выражения.`
                : `${atLine(line)} не хватает закрывающей скобки ${code(')')}. Проверьте, что каждой ${code('(')} есть пара.`
        })
    },
    {
        id: 'lua.syntax.missingBracket',
        test: /'\]' expected(?: \(to close '\[' at line (\d+)\))? near/,
        build: (m, { line }) => ({
            title: 'Не закрыта квадратная скобка',
            message: m[1]
                ? `Скобка, открытая в строке ${m[1]}, не закрыта. Добавьте ${code(']')} в конце выражения.`
                : `${atLine(line)} не хватает закрывающей скобки ${code(']')}.`
        })
    },
    {
        id: 'lua.syntax.missingBrace',
        test: /'\}' expected(?: \(to close '\{' at line (\d+)\))?/,
        build: (m, { line }) => ({
            title: 'Не закрыта таблица { }',
            message: m[1]
                ? `Таблица, начатая в строке ${m[1]}, не закрыта. Добавьте ${code('}')} и проверьте запятые между значениями.`
                : `${atLine(line)} не хватает ${code('}')}. Проверьте запятые между значениями в таблице.`,
            example: 'color = {1, 0, 0}'
        })
    },
    {
        // `function callback event`, `leds.set 0, 1, 0, 0`: the parameter or argument list has no parentheses.
        id: 'lua.syntax.missingCallParen',
        test: /'\(' expected near/,
        build: (_m, { line }) => ({
            title: 'Не хватает скобок',
            message: `${atLine(line)} после имени функции или метода нужны скобки ${code('(...)')}, даже если аргументов нет.`,
            example: 'function callback(event)'
        })
    },
    ...LUA_SYNTAX_VALUE_ENTRIES
];
