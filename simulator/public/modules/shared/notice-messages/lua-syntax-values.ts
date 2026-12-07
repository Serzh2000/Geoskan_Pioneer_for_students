/*
 * Values, brackets, numbers and strings in Lua syntax errors: the second half of the syntax dictionary.
 *
 * The order of entries is part of the contract (the first matching entry wins), so lua-syntax.ts spreads this
 * list right after its own entries. No DOM here: covered by tests/lua-errors-extra.test.ts.
 */
import { atLine, code, type DictionaryEntry } from './types.js';

/** The second half of the syntax dictionary: continues LUA_SYNTAX_ENTRIES from lua-syntax.ts. */
export const LUA_SYNTAX_VALUE_ENTRIES: DictionaryEntry[] = [
    {
        // `mailbox.send(, "текст")`: a comma with nothing before it.
        id: 'lua.syntax.missingArgument',
        test: /unexpected symbol near ','/,
        build: (_m, { line, source }) => ({
            title: 'Перед запятой нет значения',
            message: `${atLine(line)} перед запятой нет значения: не хватает аргумента или стоит лишняя запятая. ${source && /[,(]\s*,/.test(source) ? 'Удалите лишнюю запятую или впишите пропущенный аргумент.' : 'Проверьте аргументы в скобках.'}`,
            example: 'mailbox.send(1, "высота?")'
        })
    },
    {
        // `leds:set(0, 0, 255,)`, `x = ()`: the bracket closes before the expression is complete.
        id: 'lua.syntax.earlyCloseParen',
        test: /unexpected symbol near '\)'/,
        build: (_m, { line, source }) => {
            const trailing = Boolean(source && /,\s*\)/.test(source));
            return {
                title: trailing ? 'Лишняя запятая перед скобкой' : 'Скобка закрыта слишком рано',
                message: trailing
                    ? `${atLine(line)} за последним аргументом стоит запятая, а после неё уже закрывающая скобка. Удалите запятую.`
                    : `${atLine(line)} перед скобкой ${code(')')} не хватает выражения: возможно, пустые скобки или не дописано значение.`,
                example: 'leds:set(0, 0, 255, 0)'
            };
        }
    },
    {
        // `leader = ` and then `end`: the value was never written.
        id: 'lua.syntax.missingValue',
        test: /unexpected symbol near 'end'/,
        build: (_m, { line, source }) => {
            const unfinished = /(?:=|\.\.|[-+*/])\s*$/.test(source ?? '');
            return {
                title: unfinished ? 'Не записано значение' : 'Лишнее слово end',
                message: unfinished
                    ? `${atLine(line)} строка закончилась знаком, а значение не записано. Допишите его, например ${code('leader = Sensors.boardNumber()')}.`
                    : `${atLine(line)} слово ${code('end')} стоит не на своём месте. Проверьте, не потерялось ли начало блока или условие перед ним.`,
                example: 'leader = Sensors.boardNumber()'
            };
        }
    },
    {
        id: 'lua.syntax.functionArgs',
        test: /function arguments expected near/,
        build: (_m, { line }) => ({
            title: 'У функции нет скобок',
            message: `${atLine(line)} после имени функции должны идти скобки ${code('(...)')}, даже если аргументов нет.`,
            example: 'ap.push(Ev.MCE_PREFLIGHT)'
        })
    },
    {
        id: 'lua.syntax.unexpectedSymbolEquals',
        test: /unexpected symbol near '='/,
        build: (_m, { line }) => ({
            title: 'Лишний знак =',
            message: `${atLine(line)} перед ${code('=')} должно стоять имя переменной. Возможно, имя пропущено или стоит лишняя запятая.`,
            example: 'speed = 2'
        })
    },
    {
        // `height == 1` on a line of its own: a comparison where an assignment is meant.
        id: 'lua.syntax.compareInsteadOfAssign',
        test: /unexpected symbol near '=='/,
        build: (_m, { line }) => ({
            title: 'Сравнение вместо присваивания',
            message: `${atLine(line)} стоит ${code('==')}: так записывают сравнение. Чтобы записать значение в переменную, нужен один знак ${code('=')}: ${code('height = 1')}.`,
            example: 'height = 1\nif height == 1 then\n    print("единица")\nend'
        })
    },
    {
        // `.3` is not a number in Lua.
        id: 'lua.syntax.numberStartsWithDot',
        test: /unexpected symbol near '\.\d/,
        build: (_m, { line }) => ({
            title: 'Число должно начинаться с цифры',
            message: `${atLine(line)} дробное число записано с точки. В Lua перед точкой нужна цифра: ${code('0.3')}, а не ${code('.3')}.`,
            example: 'ap.goToLocalPoint(0.5, 0, 1)'
        })
    },
    {
        id: 'lua.syntax.malformedNumber',
        test: /malformed number near '([^']*)'/,
        build: (m, { line, source }) => {
            // `Sensors.9.8()`: a number stands where the method name should be.
            if (source && /[A-Za-z_]\w*\s*\.\s*\d/.test(source)) {
                return {
                    title: 'Не написано имя после точки',
                    message: `${atLine(line)} после точки стоит число ${code(m[1])}, а там должно быть имя метода. Допишите его.`,
                    example: 'local ax, ay, az = Sensors.gyro()'
                };
            }
            return {
                title: 'Число записано неверно',
                message: `${atLine(line)} число ${code(m[1])} написано неверно. ${m[1].startsWith('.') ? 'В Lua перед точкой нужна цифра: `0.3`.' : 'Проверьте точку и лишние буквы внутри числа.'}`,
                example: 'x = 1.5'
            };
        }
    },
    {
        // `"a\q"` or a regular expression copied into a string.
        id: 'lua.syntax.invalidEscape',
        test: /invalid escape sequence near '(.*)'/,
        build: (m, { line }) => ({
            title: 'Странный обратный слэш в тексте',
            message: `${atLine(line)} в тексте ${code(m[1])} стоит слэш с недопустимым знаком после него. После слэша в строках Lua бывают только специальные знаки: ${code('\\n')}, ${code('\\t')}, ${code('\\"')}, ${code('\\\\')}. Чтобы написать просто слэш, поставьте два: ${code('\\\\')}.`
        })
    },
    {
        // `"\x"` with no two hexadecimal digits after it.
        id: 'lua.syntax.hexEscape',
        test: /hexadecimal digit expected near '(.*)'/,
        build: (_m, { line }) => ({
            title: 'Странный обратный слэш в тексте',
            message: `${atLine(line)} в тексте стоит ${code('\\x')} без двух шестнадцатеричных цифр после него. Чтобы написать просто слэш, поставьте два: ${code('\\\\')}.`
        })
    },
    {
        // `x != y`, `a && b`, `x += 1`: operators of other languages that Lua does not have.
        id: 'lua.syntax.otherLanguageOperators',
        test: /syntax error near '[-!&|+]'/,
        build: (_m, { line, source }) => {
            const found = [['!=', '«не равно» записывают как ~='], ['&&', 'вместо && пишут слово and'], ['||', 'вместо || пишут слово or'],
                ['+=', 'прибавить можно так: x = x + 1'], ['++', 'прибавить единицу можно так: x = x + 1'], ['-=', 'отнять можно так: x = x - 1']]
                .find(([symbol]) => (source ?? '').includes(symbol));
            return found ? { title: `${found[0]} в Lua не используют`, message: `${atLine(line)} в Lua нет знака ${code(found[0])}: ${found[1]}.` } : null;
        }
    },
    {
        // `speed + 1` on a line of its own: an expression that is neither a call nor an assignment.
        id: 'lua.syntax.notAStatement',
        test: /syntax error near (?:'[^']*'|<eof>)/,
        build: (_m, { line }) => ({
            title: 'Это не команда',
            message: `${atLine(line)} записано просто выражение, а не команда. Строкой программы бывает вызов функции (например, ${code('print(x)')}) или присваивание (например, ${code('speed = 2')}).`
        })
    },
    {
        id: 'lua.syntax.commaExpected',
        test: /',' expected near/,
        build: (_m, { line }) => ({
            title: 'Не хватает запятой',
            message: `${atLine(line)} между значениями или именами нет запятой. Проверьте список аргументов или значений в таблице.`,
            example: 'local x, y, z = Sensors.lpsPosition()'
        })
    },
    {
        id: 'lua.syntax.unfinishedString',
        test: /unfinished (?:long )?string/,
        build: (_m, { line }) => ({
            title: 'Не закрыты кавычки',
            message: `${atLine(line)} текст открыт кавычкой, но не закрыт. Поставьте такую же кавычку в конце текста.`,
            example: 'print("Привет!")'
        })
    },
    {
        id: 'lua.syntax.unfinishedComment',
        test: /unfinished long comment/,
        build: () => ({
            title: 'Не закрыт комментарий',
            message: 'Длинный комментарий открыт, но не закрыт. Закончите его знаками `]]`.'
        })
    },
    {
        id: 'lua.syntax.breakOutside',
        test: /break.*not inside a loop|break outside a loop/,
        build: (_m, { line }) => ({
            title: 'break вне цикла',
            message: `${atLine(line)} стоит ${code('break')}, но цикла вокруг нет. ${code('break')} работает только внутри ${code('for')} и ${code('while')}.`
        })
    },
    {
        id: 'lua.syntax.unexpectedEof',
        test: /unexpected (?:symbol near <eof>|end)/,
        build: () => ({
            title: 'Программа оборвалась',
            message: 'Файл закончился раньше, чем закончилась команда. Проверьте последнюю строку: возможно, не дописано выражение.'
        })
    },
    {
        id: 'lua.syntax.unexpectedSymbol',
        test: /unexpected symbol near '([^']*)'/,
        build: (m, { line }) => ({
            title: 'Непонятный символ в строке',
            message: `${atLine(line)} Lua не понял ${code(m[1])}. Проверьте запятые, скобки и кавычки рядом с ним.`
        })
    },
    {
        id: 'lua.syntax.eofExpected',
        test: /<eof> expected near/,
        build: (_m, { line }) => ({
            title: 'Лишний текст в конце',
            message: `${atLine(line)} начинается новая команда там, где блок уже закончен (например, после ${code('return')}). Перенесите её выше или уберите.`
        })
    }
];