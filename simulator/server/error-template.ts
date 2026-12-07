/**
 * Категории и шаблоны ошибок программ для анонимной метрики и журнала посещений.
 *
 * Текст ошибки интерпретатора может содержать имена переменных, строки и куски кода ученика, поэтому на сервер он не
 * приходит. Вместо него страница присылает категорию — id записи словаря объяснений или класс исключения — и для ошибок
 * без объяснения обезличенный шаблон сообщения: только слова из закрытого списка TEMPLATE_WORDS_TEXT. Сервер принимает
 * лишь то, что проходит проверку: списки здесь — копии клиентских (public/modules/shared/notice-messages/), их совпадение
 * проверяет tests/script-error-signature.test.ts.
 */

/** Максимальная длина шаблона. */
export const TEMPLATE_MAX = 120;

/**
 * Слова, которые могут остаться в шаблоне: классы исключений, типы, встроенные имена и слова сообщений интерпретаторов.
 * Строка один в один повторяется в public/modules/shared/notice-messages/error-template.ts.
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

const TEMPLATE_WORDS: ReadonlySet<string> = new Set(TEMPLATE_WORDS_TEXT.split(/\s+/));

/** Записи словарей объяснений: по id видно, какие ошибки как объясняются. */
export const SCRIPT_ERROR_IDS: readonly string[] = [
    'lua.syntax.callLaterCall', 'lua.syntax.brokenName', 'lua.syntax.strangeSymbol', 'lua.syntax.missingName',
    'lua.syntax.parameterName', 'lua.syntax.missingEnd', 'lua.syntax.extraEnd', 'lua.syntax.missingThen',
    'lua.syntax.missingDo', 'lua.syntax.missingUntil', 'lua.syntax.missingEquals', 'lua.syntax.missingComma',
    'lua.syntax.missingParen', 'lua.syntax.missingBracket', 'lua.syntax.missingBrace', 'lua.syntax.missingCallParen',
    'lua.syntax.missingArgument', 'lua.syntax.earlyCloseParen', 'lua.syntax.missingValue', 'lua.syntax.functionArgs',
    'lua.syntax.unexpectedSymbolEquals', 'lua.syntax.compareInsteadOfAssign', 'lua.syntax.numberStartsWithDot', 'lua.syntax.malformedNumber', 'lua.syntax.invalidEscape',
    'lua.syntax.hexEscape', 'lua.syntax.otherLanguageOperators', 'lua.syntax.notAStatement', 'lua.syntax.commaExpected', 'lua.syntax.unfinishedString', 'lua.syntax.unfinishedComment',
    'lua.syntax.breakOutside', 'lua.syntax.unexpectedEof', 'lua.syntax.unexpectedSymbol', 'lua.syntax.eofExpected',
    'lua.runtime.fsmTransition', 'lua.runtime.fsmGeneric', 'lua.runtime.evMissingPrefix', 'lua.runtime.evUnknown',
    'lua.runtime.simultaneous', 'lua.runtime.simultaneousEnglish', 'lua.runtime.infiniteLoop', 'lua.runtime.stackOverflow',
    'lua.runtime.callNil', 'lua.runtime.callNonFunction', 'lua.runtime.indexNil', 'lua.runtime.indexType',
    'lua.runtime.tableIndexNil', 'lua.runtime.arithmetic', 'lua.runtime.compare', 'lua.runtime.concatenate',
    'lua.runtime.length', 'lua.runtime.argumentNumber', 'lua.runtime.argumentFunction', 'lua.runtime.badArgument',
    'lua.runtime.forLoop', 'lua.runtime.divideByZero', 'lua.runtime.noIntegerRepresentation', 'py.syntax.expectedColon',
    'py.syntax.expectedIndentedBlock', 'py.syntax.unexpectedIndent', 'py.syntax.unindentMismatch', 'py.syntax.tabsSpaces',
    'py.syntax.unterminatedString', 'py.syntax.curlyBlock', 'py.syntax.neverClosed', 'py.syntax.unmatchedBracket',
    'py.syntax.missingComma', 'py.syntax.printParens', 'py.syntax.cannotAssign', 'py.syntax.parameterDefault',
    'py.syntax.importNameMissing', 'py.syntax.keywordArgumentOrder', 'py.syntax.keywordNotName', 'py.syntax.keywordValueMissing',
    'py.syntax.missingArgument', 'py.syntax.expectedExcept',
    'py.syntax.fstring', 'py.syntax.eof', 'py.syntax.invalidDecimal', 'py.syntax.russianLetter',
    'py.syntax.missingMethodName', 'py.syntax.missingDot', 'py.syntax.importParens', 'py.syntax.elseIf',
    'py.syntax.endKeyword', 'py.syntax.thenKeyword', 'py.syntax.wordOperators', 'py.syntax.otherOperators',
    'py.syntax.forHeader', 'py.syntax.twoDots', 'py.syntax.unfinishedLine', 'py.syntax.invalid',
    'py.runtime.sdkForMini2', 'py.runtime.sdk2ForBasic', 'py.runtime.rknnForBasic', 'py.runtime.sdk2WrongDrone',
    'py.runtime.commandForbidden', 'py.runtime.noFrontCamera', 'py.runtime.frameTimeout', 'py.runtime.grabSpeed',
    'py.runtime.cameraType', 'py.runtime.recordingConfig', 'py.runtime.alreadyRecording', 'py.runtime.photoName',
    'py.runtime.servoAngle', 'py.runtime.servoPriority', 'py.runtime.parameterValue', 'py.runtime.ledColors',
    'py.runtime.asciiOnly', 'py.runtime.luaControlState', 'py.runtime.modelNameMissing', 'py.runtime.modelFileMissing',
    'py.runtime.modelNotInRegistry', 'py.runtime.modelArchMismatch', 'py.runtime.modelInputShape', 'py.runtime.onnxRknnOnly',
    'py.runtime.nameError', 'py.runtime.moduleNotFound', 'py.runtime.importName', 'py.runtime.attributeError',
    'py.runtime.attributeErrorModule', 'py.runtime.noneType', 'py.runtime.keywordArgument', 'py.runtime.argumentTwice',
    'py.runtime.argCount', 'py.runtime.notCallable', 'py.runtime.unsupportedOperand', 'py.runtime.concatenate',
    'py.runtime.notSupportedBetween', 'py.runtime.notANumber', 'py.runtime.cannotUnpack', 'py.runtime.unpackCount',
    'py.runtime.notInteger', 'py.runtime.indicesMustBe', 'py.runtime.notSubscriptable', 'py.runtime.notIterable',
    'py.runtime.unboundLocal', 'py.runtime.mathDomain', 'py.runtime.memoryError', 'py.runtime.jsException',
    'py.runtime.stoppedWithMessage', 'py.runtime.zeroDivision', 'py.runtime.indexError', 'py.runtime.keyError',
    'py.runtime.popEmpty', 'py.runtime.itemAssignment', 'py.runtime.valueError', 'py.runtime.recursion',
    'py.runtime.indentation', 'py.bridge.unavailable', 'py.runtime.moduleAsValue', 'py.runtime.typeError'
];

/** Классы исключений (в нижнем регистре) для ошибок Python без записи в словаре. */
export const SCRIPT_ERROR_CLASSES: readonly string[] = [
    'assertionerror', 'attributeerror', 'baseexception', 'blockingioerror', 'brokenpipeerror', 'buffererror', 'byteswarning', 'childprocesserror', 'connectionabortederror', 'connectionerror',
    'connectionrefusederror', 'connectionreseterror', 'conversionerror', 'deprecationwarning', 'environmenterror', 'eoferror', 'exception', 'fileexistserror', 'filenotfounderror', 'floatingpointerror',
    'futurewarning', 'generatorexit', 'importerror', 'importwarning', 'indentationerror', 'indexerror', 'internals', 'interruptederror', 'ioerror', 'isadirectoryerror',
    'jsexception', 'keyerror', 'lookuperror', 'memoryerror', 'modulenotfounderror', 'nameerror', 'notadirectoryerror', 'notimplementederror', 'oserror', 'overflowerror',
    'pendingdeprecationwarning', 'permissionerror', 'processlookuperror', 'pythonerror', 'recursionerror', 'referenceerror', 'resourcewarning', 'runtimeerror', 'runtimewarning', 'stopasynciteration',
    'stopiteration', 'syntaxerror', 'syntaxwarning', 'systemerror', 'systemexit', 'taberror', 'timeouterror', 'typeerror', 'unboundlocalerror', 'unicodedecodeerror',
    'unicodeencodeerror', 'unicodeerror', 'unicodetranslateerror', 'unicodewarning', 'userwarning', 'valueerror', 'vehicleerror', 'warning', 'zerodivisionerror'
];

/** Категория ошибки: запись словаря либо «other» с классом исключения. Иное не записывается. */
export function safeScriptErrorCategory(detail: unknown): string | undefined {
    if (typeof detail !== 'string' || detail.length > 60) return undefined;
    if (SCRIPT_ERROR_IDS.includes(detail)) return detail;
    const match = /^(py|lua)\.(syntax|runtime)\.other(?:\.([a-z]+))?$/.exec(detail);
    if (!match) return undefined;
    if (match[1] === 'lua') return match[3] ? undefined : detail;
    return match[3] === undefined || SCRIPT_ERROR_CLASSES.includes(match[3]) ? detail : undefined;
}

/** Шаблон сообщения: только слова закрытого списка и знаки. Что-то ещё — шаблон отбрасывается, событие остаётся. */
export function safeErrorTemplate(value: unknown): string | undefined {
    if (typeof value !== 'string' || !value.trim() || value.length > TEMPLATE_MAX) return undefined;
    if (!/^[A-Za-z0-9_#*~ .,:;'"()[\]{}<>=+*/!?%&|^@\\`$-]+$/.test(value)) return undefined;
    // После удаления известных слов остаются только знаки-заменители: чужого имени или числа в шаблоне быть не может.
    const rest = value.replace(/[A-Za-z_][A-Za-z0-9_]*/g, (word) => (TEMPLATE_WORDS.has(word) ? '' : word));
    return /[A-Za-z0-9]/.test(rest) ? undefined : value;
}
