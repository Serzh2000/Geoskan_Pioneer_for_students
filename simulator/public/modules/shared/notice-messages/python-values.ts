/*
 * Python runtime errors about values and types ("TypeError: unsupported operand type(s) for +", "cannot unpack")
 * in plain Russian. The line is taken from the traceback or from the caller. The first matching entry wins.
 * No DOM here: covered by tests/notice-messages.test.ts and tests/python-errors-extra.test.ts.
 */
import { atLine, code, simpleEntry as simple, type DictionaryEntry } from './types.js';

/** `int`, `str`, `NoneType`: the Python name of a type as students meet it in messages. */
const isNone = (type: string | undefined): boolean => type === 'NoneType';

export const PY_VALUE_ENTRIES: DictionaryEntry[] = [
    {
        id: 'py.runtime.unsupportedOperand',
        test: /TypeError: unsupported operand type\(s\) for ([^:]+): '([^']+)' and '([^']+)'/,
        build: (m, { line }) => ({
            title: isNone(m[2]) || isNone(m[3]) ? 'В расчёте нет значения' : 'Эти значения не сложить',
            message: `${atLine(line)} операция ${code(m[1].trim())} применена к значениям разных типов: ${m[2]} и ${m[3]}. ${isNone(m[2]) || isNone(m[3]) ? 'Одна из величин — None: функция ничего не вернула или переменная не заполнена.' : `Приведите их к одному типу, например через ${code('int(...)')} или ${code('str(...)')}.`}`,
            example: 'print("Высота: " + str(height))'
        })
    },
    {
        id: 'py.runtime.concatenate',
        test: /TypeError: can only concatenate str \(not "([^"]+)"\) to str/,
        build: (m, { line }) => ({
            title: m[1] === 'NoneType' ? 'В текст нечего добавить' : 'Текст нельзя сложить с числом',
            message: `${atLine(line)} к тексту добавляется ${m[1] === 'NoneType' ? 'пустое значение (None): функция ничего не вернула' : m[1]}. ${m[1] === 'NoneType' ? 'Проверьте, что функция вернула значение, прежде чем печатать его.' : `Преобразуйте значение в текст через ${code('str(...)')}.`}`,
            example: 'print("Высота: " + str(height))'
        })
    },
    {
        id: 'py.runtime.notSupportedBetween',
        test: /TypeError: '[^']+' not supported between instances of '([^']+)' and '([^']+)'/,
        build: (m, { line }) => ({
            title: isNone(m[1]) || isNone(m[2]) ? 'Сравнение с пустым значением' : 'Сравниваются разные типы',
            message: `${atLine(line)} сравниваются ${m[1]} и ${m[2]}. ${isNone(m[1]) || isNone(m[2]) ? 'Одна из величин — None: функция ничего не вернула или переменная не заполнена.' : `Числа с текстом так не сравнить: приведите их к одному типу, например через ${code('float(...)')}.`}`
        })
    },
    {
        id: 'py.runtime.notANumber',
        test: /TypeError: (int|float)\(\) argument must be[^,]*, not '([^']+)'/,
        build: (m, { line }) => ({
            title: m[2] === 'tuple' ? 'В число превращают несколько значений' : 'Это не число',
            message: `${atLine(line)} в ${code(`${m[1]}()`)} передано значение типа ${m[2]}. ${m[2] === 'tuple' ? `Функция вернула несколько значений: разложите их по переменным (${code('x, y, z = get_local_position_lps()')}) и превратите в число одно из них.` : `Проверьте, что там число или текст из цифр, а не ${m[2] === 'NoneType' ? 'пустое значение (None)' : 'список или объект'}.`}`
        })
    },
    {
        id: 'py.runtime.cannotUnpack',
        test: /TypeError: cannot unpack non-iterable (\w+) object/,
        build: (m, { line }) => ({
            title: 'Ждали несколько значений, а получили одно',
            message: `${atLine(line)} слева несколько переменных, а справа одно значение (${m[1]}). Так бывает, когда функция возвращает одно значение: проверьте, что именно она возвращает, или уберите лишние переменные.`
        })
    },
    {
        id: 'py.runtime.unpackCount',
        test: /ValueError: not enough values to unpack \(expected (\d+), got (\d+)\)|ValueError: too many values to unpack \(expected (\d+)\)/,
        build: (m, { line }) => ({
            title: 'Число значений не совпало',
            message: `${atLine(line)} слева переменных ${m[1] ?? m[3]}, а справа значений ${m[2] ?? 'больше'}. Проверьте, что возвращает функция, и сравняйте количество.`
        })
    },
    simple('py.runtime.notInteger', /TypeError: '(\w+)' object cannot be interpreted as an integer/, 'Нужно целое число',
        (m) => `там, где ждут целое число (например, сколько раз повторять в ${code('range(...)')}), передано ${code(m[1])}. Округлите через ${code('int(...)')} или ${code('round(...)')}.`,
        { example: 'for i in range(int(seconds * 10)):' }),
    simple('py.runtime.indicesMustBe', /TypeError: (\w+) indices must be integers or slices, not (\w+)/, 'В квадратных скобках не тот тип',
        (m) => `в ${code('список[...]')} номер элемента должен быть целым числом, а передан ${m[2]}. Номера идут с нуля.`),
    simple('py.runtime.notSubscriptable', /TypeError: '([^']+)' object is not subscriptable/, 'По этому значению нельзя взять элемент',
        (m) => `у значения типа ${code(m[1])} запрашивают элемент по номеру, а оно не список. Проверьте, что лежит в переменной.`),
    simple('py.runtime.notIterable', /TypeError: (?:argument of type '([^']+)' is not iterable|'([^']+)' object is not iterable)/, 'По этому значению нельзя пройтись циклом',
        (m) => `цикл или проверка ${code('in')} работают со списком, текстом или словарём, а тут значение типа ${m[1] ?? m[2]}. Проверьте, что лежит в переменной.`),
    simple('py.runtime.unboundLocal', /UnboundLocalError/, 'Переменная используется слишком рано',
        'переменная ещё не получила значение. Проверьте, что ей присвоили значение до этой строки и на том же уровне отступа (например, до цикла).',
        { example: 'count = 0\nfor i in range(3):\n    count = count + 1' }),
    simple('py.runtime.mathDomain', /math domain error/, 'Недопустимая математическая операция',
        'математическая функция получила недопустимое значение (например, корень из отрицательного числа или логарифм нуля). Проверьте аргумент перед вычислением.'),
    simple('py.runtime.memoryError', /MemoryError|out of memory|Cannot enlarge memory arrays/i, 'Закончилась память',
        'программе не хватило памяти. Часто это список, который копит всё подряд в цикле (например, кадры камеры): сохраняйте только нужное.'),
    {
        id: 'py.runtime.jsException',
        test: /pyodide\.ffi\.(?:JsException|ConversionError)|^JsException/m,
        build: (_m, { line }) => ({
            title: 'Библиотека получила неожиданное значение',
            message: `${atLine(line)} библиотека дрона не смогла принять то, что в неё передали. Проверьте аргументы: нужны числа, кортежи из чисел и имена из справочника.`
        })
    },
    {
        // A library of the simulator or the program itself (raise RuntimeError("...")) stopped the run with a Russian text.
        id: 'py.runtime.stoppedWithMessage',
        test: /RuntimeError: ([А-ЯЁа-яё][^\n"]{2,160})/,
        build: (m, { line }) => ({
            title: 'Программа остановлена сообщением',
            message: `${atLine(line)} программа остановлена с сообщением: «${m[1].trim()}». Его дала библиотека дрона или сама программа: прочитайте его и проверьте условие, при котором оно появилось.`
        })
    }
];
