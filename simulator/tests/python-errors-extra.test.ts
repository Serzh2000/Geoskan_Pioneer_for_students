/**
 * Словарь ошибок Python на сообщениях того же интерпретатора, что в браузере (Pyodide, CPython 3.12), и библиотек
 * симулятора. Формы сообщений взяты из журнала попыток и из прогонов типовых ошибок через Pyodide.
 *
 * Таблица покрывает каждую запись: если запись не объясняет ни одно сообщение, она мёртвая — перекрыта другой
 * или с ошибкой в шаблоне.
 */
import { explainPythonError, pythonDictionaryIds } from '../public/modules/shared/notice-messages/python-errors.js';

/** [запись, сообщение интерпретатора, строка программы ученика (если известна), заголовок] */
type Case = [id: string, raw: string, source?: string, title?: string];

const SYNTAX: Case[] = [
    ['py.syntax.expectedColon', "expected ':'", 'for i in range(3)', 'Не хватает двоеточия'],
    ['py.syntax.expectedIndentedBlock', "expected an indented block after 'if' statement on line 1", 'print(1)', 'Нужен отступ внутри блока'],
    ['py.syntax.unexpectedIndent', 'unexpected indent', '    print(index)', 'Лишний отступ'],
    ['py.syntax.unindentMismatch', 'unindent does not match any outer indentation level', undefined, 'Отступы не совпали'],
    ['py.syntax.tabsSpaces', 'inconsistent use of tabs and spaces in indentation', undefined, 'Табы и пробелы перемешаны'],
    ['py.syntax.unterminatedString', 'unterminated string literal (detected at line 1)', 'x = "abc', 'Не закрыты кавычки'],
    ['py.syntax.curlyBlock', "'{' was never closed", 'if x > 1 {', 'Фигурные скобки не нужны'],
    ['py.syntax.neverClosed', "'(' was never closed", 'x = (1, 2', 'Не закрыта скобка'],
    ['py.syntax.unmatchedBracket', "unmatched ')'", 'x = [1, 2])', 'Лишняя закрывающая скобка'],
    ['py.syntax.missingComma', 'invalid syntax. Perhaps you forgot a comma?', 'pioneer.led_control(led 1, 255, 0, 0)', 'Возможно, пропущена запятая'],
    ['py.syntax.printParens', "Missing parentheses in call to 'print'. Did you mean print(...)?", 'print с cv2.countNonZero(mask)', 'У print нужны скобки'],
    ['py.syntax.cannotAssign', "invalid syntax. Maybe you meant '==' or ':=' instead of '='?", 'if height = 1 2 3:', 'Сюда нельзя записать значение'],
    ['py.syntax.parameterDefault', 'parameter without a default follows parameter with a default', 'def f(a=1, b):', 'Параметры идут не в том порядке'],
    ['py.syntax.importNameMissing', 'invalid syntax', 'import', 'После import нет имени'],
    ['py.syntax.keywordArgumentOrder', 'positional argument follows keyword argument', 'pioneer.arm(1, yaw=2, 3)', 'Перепутан порядок аргументов'],
    ['py.syntax.keywordNotName', "keyword can't be an expression", 'f(1=2)', 'Неверное имя аргумента'],
    ['py.syntax.keywordValueMissing', 'expected argument value expression', 'fly_to(1, 0, 1, yaw=)', 'Аргументу не задано значение'],
    ['py.syntax.expectedExcept', "expected 'except' or 'finally' block", 'print(1)', 'Блок try не закончен'],
    ['py.syntax.fstring', "f-string: expecting '}'", 'x = f"{x"', 'Ошибка внутри f-строки'],
    // Формулировка более ранних версий Python: 3.12 в этих местах пишет иначе.
    ['py.syntax.eof', 'unexpected EOF while parsing'],
    ['py.syntax.invalidDecimal', "invalid character '«' (U+00AB)", 'x = «»', 'Странный символ в коде'],
    // Всё ниже Python сообщает одним и тем же «invalid syntax»: запись смотрит на строку программы.
    ['py.syntax.russianLetter', 'invalid syntax', 'x = 10а', 'В слове русская буква'],
    ['py.syntax.missingMethodName', 'invalid syntax', 'pioneer.1, 0, 1()', 'Не написано имя после точки'],
    ['py.syntax.missingDot', 'invalid syntax', 'pioneer arm()', 'Не хватает точки'],
    ['py.syntax.missingArgument', 'invalid syntax', 'fly_to(, 0, 1)', 'Перед запятой нет значения'],
    ['py.syntax.importParens', 'invalid syntax', 'from pioneer_sdk import Pioneer()', 'После import скобки не нужны'],
    ['py.syntax.elseIf', 'invalid syntax', 'else if x > 1:', 'В Python пишут elif'],
    ['py.syntax.endKeyword', 'invalid syntax', 'x = 0 end', 'В Python нет слова end'],
    ['py.syntax.thenKeyword', 'invalid syntax', 'if x then', 'Слово then не нужно'],
    ['py.syntax.wordOperators', 'invalid syntax', 'if x > 1 && y < 2:', '&& в Python не используют'],
    ['py.syntax.otherOperators', 'invalid syntax', 'x => 1', 'Знак => в Python не используют'],
    ['py.syntax.forHeader', 'invalid syntax', 'for i = 1 to 10:', 'Заголовок цикла записан неверно'],
    ['py.syntax.twoDots', 'invalid syntax', 'x = 1_000.5.2', 'В числе две точки'],
    ['py.syntax.unfinishedLine', 'invalid syntax', 'x = 1 +', 'Строка не закончена'],
    ['py.syntax.invalid', 'invalid syntax', 'x = = 1', 'Python не понял запись']
];

const RUNTIME: Case[] = [
    ['py.runtime.sdkForMini2', 'Пионер Мини 2 программируется через pioneer_sdk2', undefined, 'Мини 2 программируется через pioneer_sdk2'],
    ['py.runtime.sdk2ForBasic', 'pioneer_sdk2 - библиотека Пионера Мини 2', undefined, 'pioneer_sdk2 - только для Мини 2'],
    ['py.runtime.rknnForBasic', 'pioneer_rknn - библиотека Пионера Мини 2', undefined, 'pioneer_rknn - только для Мини 2'],
    ['py.runtime.sdk2WrongDrone', 'RuntimeError: Для этого дрона выбран не pioneer_sdk2. Выберите язык «Python · SDK2» на панели «Рой» или используйте pioneer_sdk.', undefined, 'Язык дрона не тот'],
    ['py.runtime.commandForbidden', 'RuntimeError: Команда запрещена: её вызов приведет к некорректному поведению в полете', undefined, 'Команда не по порядку'],
    ['py.runtime.noFrontCamera', 'RuntimeError: NO SIGNAL: у Пионера Базового с pioneer_sdk2 нет передней камеры. Единственная камера (Radxa 8M 219) смотрит вниз.', undefined, 'Нет передней камеры'],
    ['py.runtime.frameTimeout', 'TimeoutError: Не удалось получить кадр в течение 5.0 секунд. Проверьте исправность камеры/media-server.', undefined, 'Камера не дала кадр'],
    ['py.runtime.grabSpeed', 'ValueError: -> Скорость должна быть в диапазоне от 0 до 100 включительно', undefined, 'Скорость захвата вне диапазона'],
    ['py.runtime.cameraType', 'ValueError: camera_type - CameraType.MAIN или CameraType.OPT', undefined, 'Неверный тип камеры'],
    ['py.runtime.recordingConfig', 'ValueError: Режим записи не поддерживается камерой: (1920, 1080, 60)', undefined, 'Режим записи не подходит'],
    ['py.runtime.alreadyRecording', 'RuntimeError: Запись уже идёт', undefined, 'Запись уже идёт'],
    ['py.runtime.photoName', 'ValueError: file_name: непустое имя с расширением .jpg, .jpeg или .png', undefined, 'Неверное имя файла'],
    ['py.runtime.servoAngle', 'ValueError: Угол сервопривода камеры должен быть в диапазоне от -80 до 30 градусов', undefined, 'Угол камеры вне диапазона'],
    ['py.runtime.servoPriority', 'ValueError: priority - ServoPriority.HIGH, MEDIUM или LOW', undefined, 'Неверный приоритет'],
    ['py.runtime.parameterValue', 'ValueError: Parameter must be finite', undefined, 'Параметр не принят'],
    ['py.runtime.ledColors', 'ValueError: color1 и color2 должны быть кортежами из трёх чисел (r, g, b).', undefined, 'Цвет — три числа'],
    ['py.runtime.asciiOnly', 'ValueError: ssid: допустимы только ASCII-символы (латиница, цифры, знаки)', undefined, 'Нужна латиница'],
    ['py.runtime.luaControlState', "ValueError: Argument 'state' must be one of the following values: 'Stop', 'Start'. But your value is 'run'.", undefined, 'Неверное состояние'],
    ['py.runtime.modelNameMissing', 'ValueError: Укажите model_name (имя из регистра) или model_path (файл .rknn)', undefined, 'Не указана модель'],
    ['py.runtime.modelFileMissing', 'FileNotFoundError: Файл модели не найден: best.rknn. В симуляторе нет файловой системы дрона.', undefined, 'Файла модели нет'],
    ['py.runtime.modelNotInRegistry', 'FileNotFoundError: Модели «best» нет в регистре дрона. Доступны: yolov8n.', undefined, 'Такой модели нет'],
    ['py.runtime.modelArchMismatch', 'ValueError: Модель «a» (архитектура custom) не подходит для Yolo: нужна архитектура yolov8.', undefined, 'Модель другого типа'],
    ['py.runtime.modelInputShape', 'ValueError: Вход Yolo: список из одного массива формы (1, 320, 320, 3). Получено: (2, 320, 320, 3)', undefined, 'Неверная форма входа'],
    ['py.runtime.onnxRknnOnly', 'ValueError: Поддерживаются файлы .onnx и .rknn', undefined, 'Неверный формат модели'],
    ['py.runtime.nameError', "NameError: name 'speed' is not defined", undefined, 'Имя speed не найдено'],
    ['py.runtime.moduleNotFound', "ModuleNotFoundError: No module named 'numpyy'", undefined, 'Модуль numpyy недоступен'],
    ['py.runtime.importName', "ImportError: cannot import name 'Pioner' from 'pioneer_sdk'", undefined, 'Не найдено Pioner'],
    ['py.runtime.attributeError', "AttributeError: 'Pioneer' object has no attribute 'takof'", undefined, 'Нет метода takof'],
    ['py.runtime.attributeErrorModule', "AttributeError: module 'cv2' has no attribute 'VideoCapture'", undefined, 'В cv2 нет VideoCapture'],
    ['py.runtime.noneType', "TypeError: 'NoneType' object is not subscriptable", undefined, 'Вместо значения — None'],
    ['py.runtime.keywordArgument', "TypeError: f() got an unexpected keyword argument 'c'", undefined, 'Нет такого аргумента'],
    ['py.runtime.argumentTwice', "TypeError: f() got multiple values for argument 'a'", undefined, 'Аргумент задан дважды'],
    ['py.runtime.argCount', "TypeError: Pioneer.go_to_local_point() missing 1 required positional argument: 'yaw'", undefined, 'Неверные аргументы у Pioneer.go_to_local_point'],
    ['py.runtime.notCallable', "TypeError: 'str' object is not callable", undefined, 'Это не функция'],
    ['py.runtime.unsupportedOperand', "TypeError: unsupported operand type(s) for +: 'int' and 'NoneType'", undefined, 'В расчёте нет значения'],
    ['py.runtime.concatenate', 'TypeError: can only concatenate str (not "NoneType") to str', undefined, 'В текст нечего добавить'],
    ['py.runtime.notSupportedBetween', "TypeError: '>=' not supported between instances of 'NoneType' and 'int'", undefined, 'Сравнение с пустым значением'],
    ['py.runtime.notANumber', "TypeError: float() argument must be a string or a real number, not 'tuple'", undefined, 'В число превращают несколько значений'],
    ['py.runtime.cannotUnpack', 'TypeError: cannot unpack non-iterable bool object', undefined, 'Ждали несколько значений, а получили одно'],
    ['py.runtime.unpackCount', 'ValueError: not enough values to unpack (expected 3, got 2)', undefined, 'Число значений не совпало'],
    ['py.runtime.notInteger', "TypeError: 'float' object cannot be interpreted as an integer", undefined, 'Нужно целое число'],
    ['py.runtime.indicesMustBe', 'TypeError: list indices must be integers or slices, not str', undefined, 'В квадратных скобках не тот тип'],
    ['py.runtime.notSubscriptable', "TypeError: 'int' object is not subscriptable", undefined, 'По этому значению нельзя взять элемент'],
    ['py.runtime.notIterable', "TypeError: 'int' object is not iterable", undefined, 'По этому значению нельзя пройтись циклом'],
    ['py.runtime.unboundLocal', "UnboundLocalError: cannot access local variable 'x' where it is not associated with a value", undefined, 'Переменная используется слишком рано'],
    ['py.runtime.mathDomain', 'ValueError: math domain error', undefined, 'Недопустимая математическая операция'],
    ['py.runtime.memoryError', 'MemoryError', undefined, 'Закончилась память'],
    ['py.runtime.jsException', 'pyodide.ffi.JsException: Error: Cannot read properties of undefined', undefined, 'Библиотека получила неожиданное значение'],
    ['py.runtime.stoppedWithMessage', 'RuntimeError: Метка не видна', undefined, 'Программа остановлена сообщением'],
    ['py.runtime.zeroDivision', 'ZeroDivisionError: division by zero', undefined, 'Деление на ноль'],
    ['py.runtime.indexError', 'IndexError: list index out of range', undefined, 'Элемента с таким номером нет'],
    ['py.runtime.keyError', "KeyError: 'x'", undefined, 'Нет такого ключа'],
    ['py.runtime.popEmpty', 'IndexError: pop from empty list', undefined, 'Список пуст'],
    ['py.runtime.itemAssignment', "TypeError: 'int' object does not support item assignment", undefined, 'Элемент нельзя записать'],
    ['py.runtime.valueError', "ValueError: could not convert string to float: 'abc'", undefined, 'Это не число'],
    ['py.runtime.recursion', 'RecursionError: maximum recursion depth exceeded', undefined, 'Функция зовёт сама себя'],
    ['py.runtime.indentation', 'IndentationError: unexpected indent', undefined, 'Проблема с отступами'],
    ['py.bridge.unavailable', 'Не удалось получить события внешнего Python bridge', undefined, 'Нет связи с Python на ПК'],
    ['py.runtime.moduleAsValue', "TypeError: type module doesn't define __round__ method", undefined, 'Вместо значения — модуль'],
    ['py.runtime.typeError', "TypeError: can't multiply sequence by non-int of type 'float'", undefined, 'Значение неподходящего типа']
];

/** Сырой жаргон интерпретатора и упрёки ученику не должны попадать в объяснения. */
const FORBIDDEN = [/Traceback/, /\bfatal\b/i, /критическая ошибка/i, /вы ошиблись/i, /вы неправильно/i];
const wordCount = (text: string): number => text.trim().split(/\s+/).length;

describe.each([['syntax', SYNTAX], ['runtime', RUNTIME]] as const)('словарь ошибок Python: %s', (kind, cases) => {
    // Строка программы известна не для каждого сообщения, поэтому аргументы читаются из массива.
    test.each(cases)('%s → %s', (...args) => {
        const [id, raw, source] = args as Case;
        const result = explainPythonError(kind, raw, { source, line: 3 });
        expect([id, result?.id]).toEqual([id, id]);
    });

    test('у каждой записи короткий заголовок и понятный текст без жаргона', () => {
        for (const [id, raw, source, title] of cases) {
            const result = explainPythonError(kind, raw, { source, line: 3 })!;
            if (title) expect([id, result.title]).toEqual([id, title]);
            expect(wordCount(result.title)).toBeLessThanOrEqual(6);
            expect(result.message.split(/(?<=[.!?])\s+/).filter(Boolean).length).toBeLessThanOrEqual(4);
            for (const pattern of FORBIDDEN) {
                expect(`${result.title} ${result.message} ${result.hint ?? ''}`).not.toMatch(pattern);
            }
        }
    });

    test('таблица покрывает каждую запись словаря', () => {
        expect(cases.map(([id]) => id).sort()).toEqual([...pythonDictionaryIds[kind]].sort());
    });
});

describe('объяснение учитывает строку программы и содержание ошибки', () => {
    const syntax = (raw: string, source?: string) => explainPythonError('syntax', raw, { source })!;
    const runtime = (raw: string) => explainPythonError('runtime', raw)!;

    test('не заполненный пропуск после точки: названы объект и место', () => {
        for (const [line, owner] of [['pioneer. 1, 0, 1()', 'pioneer'], ['pioneer.()', 'pioneer'], ['mask=cv2.(hsv,LOW,HIGH)', 'cv2'], ['x = math.', 'math']]) {
            const result = syntax('invalid syntax', line);
            expect([result.id, result.message]).toEqual(['py.syntax.missingMethodName', expect.stringContaining(`после \`${owner}.\``)]);
        }
    });

    test('имя после точки не написано и в середине цепочки, и в конце строки', () => {
        expect(syntax('invalid syntax', 'dictionary=cv2.aruco.getPredefinedDictionary(cv2.aruco.)').message).toContain('после `aruco.`');
        expect(syntax('invalid syntax', 'pioneer.arm().').message).toContain('после `pioneer.arm().`');
        // Число с двумя точками — не имя после точки.
        expect(syntax('invalid syntax', 'x = 1_000.5.2').id).toBe('py.syntax.twoDots');
    });

    test('нет значения: после import, перед запятой и после имени аргумента', () => {
        expect(syntax('invalid syntax', 'from pioneer_sdk import').message).toContain('`from pioneer_sdk import Pioneer`');
        expect(syntax('invalid syntax', 'square = [(1, 0), (1, 1), , (0, 0)]').id).toBe('py.syntax.missingArgument');
        expect(syntax('expected argument value expression', 'fly_to(1, 0, 1, yaw=)').message).toContain('после `yaw =` нет значения. Допишите его: `yaw = 90`');
    });

    test('русский текст в кавычках не считается русской буквой в коде', () => {
        expect(syntax('invalid syntax', 'print("привет") = 1').id).toBe('py.syntax.invalid');
        expect(syntax('invalid syntax', 'x = 10а').message).toContain('`10а`');
    });

    test('опечатка в известном имени подсказывается', () => {
        expect(runtime("NameError: name 'prnt' is not defined").message).toContain('имелось в виду `print`');
        expect(runtime("NameError: name 'Print' is not defined").message).toContain('имелось в виду `print`');
        expect(runtime("NameError: name '___' is not defined").title).toBe('Остался пропуск в коде');
        expect(runtime("NameError: name 'arm' is not defined").title).toBe('Метод вызван без объекта');
        expect(runtime("AttributeError: 'Pioneer' object has no attribute '____'").title).toBe('Остался пропуск в коде');
    });

    test('аргументы метода называются по имени метода, а не __init__', () => {
        const result = runtime("TypeError: D.__init__() missing 1 required positional argument: 'a'");
        expect(result.title).toBe('Неверные аргументы у D');
        expect(result.message).toContain("'a'");
        expect(runtime('TypeError: D() takes no arguments').message).toContain('аргументов быть не должно');
        expect(runtime('TypeError: f() takes 2 positional arguments but 3 were given').message).toContain('передано лишних аргументов');
    });

    test('None в расчёте объясняется как отсутствующее значение', () => {
        expect(runtime("TypeError: unsupported operand type(s) for +: 'float' and 'NoneType'").message).toContain('Одна из величин — None');
        expect(runtime('TypeError: can only concatenate str (not "NoneType") to str').title).toBe('В текст нечего добавить');
        expect(runtime("TypeError: object of type 'NoneType' has no len()").title).toBe('Вместо значения — None');
        expect(runtime('TypeError: argument of type \'NoneType\' is not iterable').title).toBe('Вместо значения — None');
    });

    test('строка берётся из стека вызовов', () => {
        const traceback = (line: number, last: string) => `Traceback (most recent call last):\n  File "<user-script>", line ${line}, in <module>\n${last}`;
        expect(explainPythonError('runtime', traceback(17, "NameError: name 'a' is not defined"))?.line).toBe(17);
        expect(runtime("TypeError: f() got an unexpected keyword argument 'c'").message).toContain('`f(...)`');
    });
});
