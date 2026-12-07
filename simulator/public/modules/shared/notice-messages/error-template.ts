/*
 * Обезличенный шаблон ошибки программы — то, что можно записать в журнал вместо текста ошибки.
 *
 * Текст ошибки интерпретатора может содержать имена переменных ученика, его строки и куски кода, поэтому в журнал
 * посещений и метрику он не идёт. Для ошибки, у которой нет записи в словаре, вместо текста уходит шаблон: сообщение,
 * в котором остались только слова из закрытого списка TEMPLATE_WORDS (классы исключений, типы и слова сообщений
 * интерпретаторов), а всё остальное заменено: имена — на `*`, числа — на `#`, не-ASCII текст — на `~`.
 * По шаблону видно, каких объяснений не хватает, и нельзя восстановить чужой код.
 *
 * Сервер проверяет шаблон по тому же списку (server/error-template.ts): тест следит, чтобы оба списка совпадали.
 * Без DOM: проверяется tests/script-error-signature.test.ts.
 */

/** Максимальная длина шаблона. */
export const TEMPLATE_MAX = 120;

/**
 * Слова, которые могут остаться в шаблоне: классы исключений, типы, встроенные имена и слова сообщений интерпретаторов.
 * Строка один в один повторяется в server/error-template.ts.
 */
export const TEMPLATE_WORDS_TEXT = `AssertionError AttributeError BaseException BlockingIOError BrokenPipeError BufferError BytesWarning ChildProcessError
ConnectionAbortedError ConnectionError ConnectionRefusedError ConnectionResetError ConversionError DeprecationWarning EOFError
EnvironmentError Exception FileExistsError FileNotFoundError FloatingPointError FutureWarning GeneratorExit IOError ImportError
ImportWarning IndentationError IndexError Internals InterruptedError IsADirectoryError JsBuffer JsException JsProxy KeyError
KeyboardInterrupt LookupError MemoryError ModuleNotFoundError NameError NotADirectoryError NotImplementedError OSError OverflowError
PendingDeprecationWarning PermissionError ProcessLookupError PythonError RecursionError ReferenceError ResourceWarning RuntimeError
RuntimeWarning StopAsyncIteration StopIteration SyntaxError SyntaxWarning SystemError SystemExit TabError TimeoutError TypeError
UnboundLocalError UnicodeDecodeError UnicodeEncodeError UnicodeError UnicodeTranslateError UnicodeWarning UserWarning ValueError
VehicleError Warning ZeroDivisionError
NoneType None bool int float complex str bytes bytearray list tuple dict set frozenset memoryview range function
builtin_function_or_method method method-wrapper type module object ndarray array scalar generator coroutine mappingproxy slice
traceback frame code integer number real string Seq Mapping MutableMapping Set Iterator Iterable Callable buffer
print len round abs min max sum sorted reversed isinstance hasattr getattr setattr delattr id hash repr format vars dir
exec eval compile map filter zip enumerate any all pow bin oct hex callable property classmethod staticmethod super next iter
input open time math random cv2 np numpy sleep join split strip replace append extend insert remove count reverse sort lower
upper read write close start stop
attempt to index call perform arithmetic on concatenate compare two get length of bad argument wrong number arguments
for initial value limit step must be table nil NaN invalid key next integer representation stack overflow C not enough
memory loop in gettable settable handling yield across boundary from outside coroutine use closed resume dead suspended
running unfinished long string starting at line comment malformed near escape sequence end expected close then do until
function name or syntax error eof break inside a control structure too chunk has more than local variables main
constant one the is are with and an no any got global field method upvalue userdata thread boolean
defined free variable referenced before assignment enclosing scope cannot access where it associated object has attribute
Did you mean partially initialized most likely due circular import unsupported operand types can only non iterable
returned iterator len interpreted as positional but were missing required got unexpected keyword multiple values
from was exactly indices slices integers unhashable between instances supported unorderable first second unpack
bytes like real expected character found complex sequence passed format if else elif while try except finally
raise del global nonlocal pass assert class def return lambda yield import package order base literal with could
convert enough too many few empty domain division by zero raised negative power No such file directory timed out
maximum recursion depth exceeded dictionary changed size during iteration generator reuse already awaited reentrant
unterminated triple quoted detected while scanning parentheses call assign expression Non default parameter did
forget around comprehension target annotated allowed level last statement on zeros decimal integers permitted here
unexpected indent block an unindent does match any outer indentation level unmatched was never closed EOF EOL U s t
symbol takes given accepts exactly Errno arg`;

/** Слова, которые могут остаться в шаблоне. */
export const TEMPLATE_WORDS: ReadonlySet<string> = new Set(TEMPLATE_WORDS_TEXT.split(/\s+/));

/** Классы исключений: ошибка без записи в словаре всё равно получает свою категорию по классу. */
export const EXCEPTION_CLASSES: ReadonlySet<string> = new Set([...TEMPLATE_WORDS].filter((word) => /(?:Error|Exception|Exit|Iteration|Warning|Internals)$/.test(word)));

/**
 * Строка, где интерпретатор называет ошибку: у Python — последняя строка сообщения (выше — трассировка),
 * у Lua — первая (ниже может быть стек).
 */
export function primaryErrorLine(language: 'lua' | 'python', raw: string): string {
    const lines = String(raw || '').replace(/\r/g, '').split('\n').map((line) => line.trim()).filter(Boolean);
    if (language === 'lua') return lines.find((line) => !/^stack traceback:/i.test(line)) ?? '';
    return lines[lines.length - 1] ?? '';
}

/**
 * Шаблон строки с ошибкой: слова из закрытого списка остаются, имена заменяются на `*`, числа — на `#`,
 * не-латинский текст — на `~`. Текст в кавычках остаётся, только если это слово из списка (тип вроде 'int');
 * апостроф внутри слова кавычкой не считается.
 */
export function errorTemplate(language: 'lua' | 'python', raw: string): string {
    const text = primaryErrorLine(language, raw)
        .replace(/^\[string "[^"]*"\]:\d+:\s*/, '')
        .replace(/<\\\d+>/g, '*')
        .replace(/[^\x20-\x7e]+/g, '~')
        .replace(/(?<![A-Za-z])'[^'\n]*'(?![A-Za-z])|"(?:[^"\\\n]|\\.)*"|`[^`\n]*`/g,
            (quoted) => (TEMPLATE_WORDS.has(quoted.slice(1, -1)) ? quoted.slice(1, -1) : '*'))
        .replace(/[A-Za-z_][A-Za-z0-9_]*/g, (word) => (TEMPLATE_WORDS.has(word) ? word : '*'))
        .replace(/\d[\d.eE+-]*/g, '#')
        .replace(/\s+/g, ' ')
        .trim();
    // Длинный шаблон режется по границе слова: иначе сервер не узнаёт оборванное последнее слово и отбросит шаблон.
    if (text.length <= TEMPLATE_MAX) return text;
    const cut = text.lastIndexOf(' ', TEMPLATE_MAX);
    return cut > 0 ? text.slice(0, cut).trimEnd() : '';
}

/** Категория ошибки для метрики и журнала: запись словаря, если ошибка объясана, иначе класс исключения. */
export function scriptErrorCategory(language: 'lua' | 'python', kind: 'syntax' | 'runtime', id: string | null | undefined, raw: string): string {
    if (id) return id;
    if (language === 'lua') return `lua.${kind}.other`;
    const name = primaryErrorLine(language, raw).match(/^\s*([A-Za-z_][\w.]*)(?=\s|:|$)/)?.[1].split('.').pop() ?? '';
    return EXCEPTION_CLASSES.has(name) ? `py.${kind}.other.${name.toLowerCase()}` : `py.${kind}.other`;
}
