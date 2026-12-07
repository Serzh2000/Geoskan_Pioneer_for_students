/**
 * Словарь ошибок Lua на сообщениях настоящего интерпретатора (Fengari) и симулятора. Формы сообщений взяты
 * из журнала попыток и из прогонов типовых ошибок через рантайм.
 *
 * Таблица покрывает каждую запись: если запись не объясняет ни одно сообщение, она мёртвая — перекрыта другой
 * или с ошибкой в шаблоне.
 */
import { explainLuaError, luaDictionaryIds } from '../public/modules/shared/notice-messages/lua-errors.js';

const lua = (body: string, line = 3) => `[string "..."]:${line}: ${body}`;

/** [запись, сообщение интерпретатора, строка программы ученика (если известна), заголовок] */
type Case = [id: string, raw: string, source?: string, title?: string];

const SYNTAX: Case[] = [
    ['lua.syntax.callLaterCall', lua("')' expected (to close '(' at line 11) near 'end'", 11), 'Timer.callLater(1, changeColor({0,1,0}) end)', 'Лишний end в Timer.callLater'],
    ['lua.syntax.brokenName', lua("unexpected symbol near 'or'"), 'changeCol or({0, 1, 0})', 'Имя разорвано пробелом'],
    ['lua.syntax.strangeSymbol', lua("')' expected near '<\\194>'"), 'ap.updateYaw(90°)', 'Необычный символ в коде'],
    ['lua.syntax.missingName', lua("<name> expected near '('"), 'local gx, gy, gz = Sensors.()', 'Не написано имя после точки'],
    ['lua.syntax.parameterName', lua("<name> or '...' expected near '0.25'"), 'local function red_signal(0.25)', 'В скобках функции нужны имена'],
    ['lua.syntax.missingEnd', lua("'end' expected (to close 'if' at line 3) near <eof>", 4), 'if x > 1 then', 'Не хватает end'],
    ['lua.syntax.extraEnd', lua("<eof> expected near 'else'"), 'else', 'Лишнее слово else'],
    ['lua.syntax.missingThen', lua("'then' expected near 'print'", 4), 'if height > 1', 'После условия нужно then'],
    ['lua.syntax.missingDo', lua("'do' expected near 'print'", 4), 'for i = 1, 3', 'После цикла нужно do'],
    ['lua.syntax.missingUntil', lua("'until' expected (to close 'repeat' at line 3) near 'end'", 5), 'end', 'Цикл repeat не закрыт'],
    // Формулировка справочника Lua: Fengari в этом месте пишет иначе.
    ['lua.syntax.missingEquals', lua("'=' expected near 'x'")],
    ['lua.syntax.missingParen', lua("')' expected near <eof>"), 'print("a" .. tostring(x)', 'Не закрыта скобка'],
    ['lua.syntax.missingComma', lua("')' expected near '2'"), 'print(1 2)', 'Не хватает запятой'],
    ['lua.syntax.missingBracket', lua("']' expected near '='"), 't[1 = 2', 'Не закрыта квадратная скобка'],
    ['lua.syntax.missingBrace', lua("'}' expected near '0'"), 'color = {1 0 0}', 'Не закрыта таблица { }'],
    ['lua.syntax.missingCallParen', lua("'(' expected near 'event'"), 'function callback event', 'Не хватает скобок'],
    ['lua.syntax.missingArgument', lua("unexpected symbol near ','"), 'mailbox.send(, "высота?")', 'Перед запятой нет значения'],
    ['lua.syntax.earlyCloseParen', lua("unexpected symbol near ')'"), 'leds:set(0, 0, 255,)', 'Лишняя запятая перед скобкой'],
    ['lua.syntax.missingValue', lua("unexpected symbol near 'end'", 4), 'leader = ', 'Не записано значение'],
    // Формулировка справочника Lua: Fengari в этом месте пишет иначе.
    ['lua.syntax.functionArgs', lua("function arguments expected near 'x'")],
    ['lua.syntax.unexpectedSymbolEquals', lua("unexpected symbol near '='"), '= 5', 'Лишний знак ='],
    ['lua.syntax.compareInsteadOfAssign', lua("unexpected symbol near '=='"), 'local height == 1', 'Сравнение вместо присваивания'],
    ['lua.syntax.numberStartsWithDot', lua("unexpected symbol near '.3'"), 'ap.updateYaw(.3)', 'Число должно начинаться с цифры'],
    ['lua.syntax.malformedNumber', lua("malformed number near '1abc'"), 'x = 1abc', 'Число записано неверно'],
    ['lua.syntax.invalidEscape', lua(`invalid escape sequence near '"a\\q"'`), 'print("a\\q")', 'Странный обратный слэш в тексте'],
    ['lua.syntax.hexEscape', lua(`hexadecimal digit expected near '"\\x"'`), 'x = "\\x"', 'Странный обратный слэш в тексте'],
    ['lua.syntax.otherLanguageOperators', lua("syntax error near '!'"), 'x != y', '!= в Lua не используют'],
    ['lua.syntax.notAStatement', lua('syntax error near <eof>'), 'ap.push', 'Это не команда'],
    // Формулировка справочника Lua: Fengari в этом месте пишет иначе.
    ['lua.syntax.commaExpected', lua("',' expected near 'b'")],
    ['lua.syntax.unfinishedString', lua('unfinished string near <eof>'), 'print("abc', 'Не закрыты кавычки'],
    ['lua.syntax.unfinishedComment', lua('unfinished long comment (starting at line 3) near <eof>'), '--[[ x', 'Не закрыт комментарий'],
    ['lua.syntax.breakOutside', lua('<break> at line 3 not inside a loop'), 'break', 'break вне цикла'],
    ['lua.syntax.unexpectedEof', lua('unexpected symbol near <eof>', 4), '1 +', 'Программа оборвалась'],
    ['lua.syntax.unexpectedSymbol', lua("unexpected symbol near '#'"), 'x = a # b', 'Непонятный символ в строке'],
    ['lua.syntax.eofExpected', lua("<eof> expected near '2'"), 'return 1 2', 'Лишний текст в конце']
];

const RUNTIME: Case[] = [
    ['lua.runtime.fsmTransition', 'FSM error: invalid transition from IDLE by command MCE_TAKEOFF', undefined, 'Взлёт раньше подготовки'],
    ['lua.runtime.fsmGeneric', 'FSM error: unexpected state', undefined, 'Команда не в свой черёд'],
    ['lua.runtime.evMissingPrefix', 'Константа `MCE_PREFLIGHT` должна использоваться с префиксом `Ev.`: `Ev.MCE_PREFLIGHT`.', undefined, 'Нужно писать Ev.MCE_PREFLIGHT'],
    ['lua.runtime.evUnknown', 'Событие или команда `MCE_TAKOFF` отсутствует в справочнике Lua API.', undefined, 'Такого события нет'],
    ['lua.runtime.simultaneous', 'Команды миссии запущены одновременно без паузы: PREFLIGHT, PREFLIGHT.', undefined, 'Подготовка запущена дважды'],
    ['lua.runtime.simultaneousEnglish', 'CRITICAL ERROR: Commands TAKEOFF, goToLocalPoint run at the same time. Split them.', undefined, 'Команды наступают друг на друга'],
    ['lua.runtime.infiniteLoop', 'Похоже, программа зависла в бесконечном цикле', undefined, 'Цикл не даёт дрону лететь'],
    ['lua.runtime.stackOverflow', lua('stack overflow', 2), undefined, 'Функция зовёт сама себя'],
    ['lua.runtime.callNil', lua("attempt to call a nil value (global 'goTo')", 12), undefined, 'Нет функции goTo'],
    ['lua.runtime.callNonFunction', lua("attempt to call a boolean value (local 'b')", 4), 'local b = true', 'b — это не функция'],
    ['lua.runtime.indexNil', lua("attempt to index a nil value (local 'leds')", 5), undefined, 'leds пока пусто'],
    ['lua.runtime.indexType', lua("attempt to index a number value (local 'x')", 4), 'print(x.y)', 'У x нет полей'],
    ['lua.runtime.tableIndexNil', lua('table index is nil', 4), 't[nil] = 1', 'Пустой ключ в таблице'],
    ['lua.runtime.arithmetic', lua("attempt to perform arithmetic on a nil value (global 'speed')", 8), undefined, 'Считаем с пустым значением'],
    ['lua.runtime.compare', lua('attempt to compare number with nil', 4), 'if h > 1 then', 'Сравнение с пустым значением'],
    ['lua.runtime.concatenate', lua("attempt to concatenate a nil value (local 'h')", 4), undefined, 'Склеить не получилось'],
    ['lua.runtime.length', lua("attempt to get length of a number value (local 'x')", 4), 'print(#x)', 'У значения нет длины'],
    ['lua.runtime.argumentNumber', lua('ap.push ожидал число, но получил nil; место вызова: [string "..."]:123 [push]'), 'ap.push()', 'Неверный аргумент'],
    ['lua.runtime.argumentFunction', lua('Timer.callLater(callback) ожидал функцию callback, но получил nil; место вызова: [string "..."]:215 [callLater]', 4), 'Timer.callLater(1, blink())', 'Вместо функции — другое значение'],
    ['lua.runtime.badArgument', lua("bad argument #1 to 'push' (number expected, got nil)", 6), undefined, 'Неверный аргумент у push'],
    ['lua.runtime.forLoop', lua("'for' limit must be a number"), 'for i = 1, "a" do', 'В цикле for нужно число'],
    ['lua.runtime.divideByZero', lua('attempt to divide by zero'), 'x = 1 // 0', 'Деление на ноль'],
    ['lua.runtime.noIntegerRepresentation', lua('number has no integer representation'), 't[1.5] = 1', 'Нужно целое число']
];

/** Сырой жаргон интерпретатора и упрёки ученику не должны попадать в объяснения. */
const FORBIDDEN = [/attempt to/i, /unexpected symbol/i, /Traceback/, /\bfatal\b/i, /критическая ошибка/i, /вы ошиблись/i, /вы неправильно/i];
const wordCount = (text: string): number => text.trim().split(/\s+/).length;

describe.each([['syntax', SYNTAX], ['runtime', RUNTIME]] as const)('словарь ошибок Lua: %s', (kind, cases) => {
    // Строка программы известна не для каждого сообщения, поэтому аргументы читаются из массива.
    test.each(cases)('%s → %s', (...args) => {
        const [id, raw, source] = args as Case;
        const result = explainLuaError(kind, raw, { source });
        expect([id, result?.id]).toEqual([id, id]);
    });

    test('у каждой записи короткий заголовок и понятный текст без жаргона', () => {
        for (const [id, raw, source, title] of cases) {
            const result = explainLuaError(kind, raw, { source })!;
            if (title) expect([id, result.title]).toEqual([id, title]);
            expect(wordCount(result.title)).toBeLessThanOrEqual(6);
            expect(result.message.split(/(?<=[.!?])\s+/).filter(Boolean).length).toBeLessThanOrEqual(4);
            for (const pattern of FORBIDDEN) {
                expect(`${result.title} ${result.message} ${result.hint ?? ''}`).not.toMatch(pattern);
            }
        }
    });

    test('таблица покрывает каждую запись словаря', () => {
        expect(cases.map(([id]) => id).sort()).toEqual([...luaDictionaryIds[kind]].sort());
    });
});

describe('объяснение учитывает строку программы', () => {
    const syntax = (raw: string, source?: string) => explainLuaError('syntax', lua(raw), { source })!;

    test('точка внутри текста в кавычках не считается обращением к объекту', () => {
        const result = syntax("<name> expected near '('", 'print("конец.")');
        expect(result.title).toBe('Здесь нет имени');
        expect(result.message).not.toContain('конец');
    });

    test('необычный символ называется точно, когда строка известна', () => {
        expect(syntax("')' expected near '<\\194>'", 'ap.updateYaw(90°)').message).toContain('знак градуса');
        expect(syntax("unexpected symbol near '<\\207>'", 'ap.updateYaw(π/2)').message).toContain('math.pi');
        expect(syntax("unexpected symbol near '<\\208>'", 'После arm').message).toContain('русская буква «П»');
        expect(syntax("unexpected symbol near '<\\194>'", 'print\u00a0(1)').message).toContain('неразрывный пробел');
    });

    test('без строки программы необычный символ называется по классу', () => {
        expect(syntax("unexpected symbol near '<\\208>'").message).toContain('русская буква');
        expect(syntax("unexpected symbol near '<\\226>'").message).toContain('типографский знак');
    });

    test('запятая после последнего аргумента и знаки из других языков', () => {
        const explain = (source: string) => explainLuaError('syntax', lua("unexpected symbol near ')'"), { line: 3, source })!;
        expect(explain('leds:set(0, 0, 255,)').title).toBe('Лишняя запятая перед скобкой');
        // Знаки из других языков объясняются словом Lua, а не «это не команда».
        const other = (body: string, source: string) => explainLuaError('syntax', lua(body), { line: 3, source })!;
        expect(other("syntax error near '!'", 'x != y').message).toContain('записывают как ~=');
        expect(other("syntax error near '&'", 'ready && flying').message).toContain('пишут слово and');
        expect(other("syntax error near '+'", 'height += 1').message).toContain('x = x + 1');
        expect(other("syntax error near '+'", 'speed + 1').title).toBe('Это не команда');
    });

    test('запятая после последнего аргумента и незаписанное значение', () => {
        expect(syntax("unexpected symbol near ')'").title).toBe('Скобка закрыта слишком рано');
        expect(syntax("unexpected symbol near 'end'", 'end').title).toBe('Лишнее слово end');
        expect(syntax("unexpected symbol near 'end'", 'leader = ').title).toBe('Не записано значение');
    });

    test('число вместо имени метода и функция без имени', () => {
        expect(syntax("malformed number near '.9.8'", 'local ax, ay, az = Sensors.9.8()').title).toBe('Не написано имя после точки');
        expect(syntax("<name> expected near '('", 'function (event)').title).toBe('У функции нет имени');
        expect(syntax('<name> expected near <eof>', 'local x = t.').title).toBe('Не написано имя после точки');
        expect(syntax("<name> expected near '1'", 'local 1 = 2').title).toBe('Здесь нет имени');
    });

    test('проверки симулятора о типах аргументов объясняются по-человечески', () => {
        const number = explainLuaError('runtime', lua('ap.push ожидал число, но получил nil; место вызова: [string "..."]:123 [push]'))!;
        expect(number.message).toContain('должно быть число');
        expect(number.message).toContain('В переменной ничего нет');
        const callback = explainLuaError('runtime', lua('Timer.callLater(callback) ожидал функцию callback, но получил nil; место вызова: [string "..."]:215 [callLater]'))!;
        expect(callback.message).toContain('имя функции без скобок');
    });
});
