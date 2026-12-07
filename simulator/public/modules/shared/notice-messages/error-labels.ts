/*
 * Русские подписи категорий ошибок программ — то, что видят учитель и администратор в метрике, журнале посещения
 * и истории проверок. Категория — id записи словаря (lua.syntax.missingEnd) либо «other» с классом исключения.
 * Для каждой записи словаря должна быть подпись: это проверяет tests/script-error-signature.test.ts.
 * No DOM here.
 */
import { EXCEPTION_CLASSES } from './error-template.js';

/** Подпись по категории без префикса языка и вида: lua.syntax.missingEnd → «Не хватает end». */
const LABELS: Record<string, string> = {
    // Lua — опечатки
    'syntax.callLaterCall': 'Лишний end в Timer.callLater', 'syntax.brokenName': 'Имя разорвано пробелом',
    'syntax.strangeSymbol': 'Необычный символ в коде', 'syntax.missingName': 'Не хватает имени',
    'syntax.parameterName': 'В скобках функции нужны имена', 'syntax.missingEnd': 'Не хватает end',
    'syntax.extraEnd': 'Лишний end', 'syntax.missingThen': 'После условия нужно then', 'syntax.missingDo': 'После цикла нужно do',
    'syntax.missingUntil': 'Цикл repeat не закрыт', 'syntax.missingEquals': 'Не хватает знака =',
    'syntax.missingComma': 'Не хватает запятой', 'syntax.missingParen': 'Не закрыта скобка',
    'syntax.missingBracket': 'Не закрыта квадратная скобка', 'syntax.missingBrace': 'Не закрыта таблица { }',
    'syntax.missingCallParen': 'Не хватает скобок', 'syntax.missingArgument': 'Перед запятой нет значения',
    'syntax.earlyCloseParen': 'Скобка закрыта слишком рано', 'syntax.missingValue': 'Не записано значение',
    'syntax.functionArgs': 'У функции нет скобок', 'syntax.unexpectedSymbolEquals': 'Лишний знак =', 'syntax.compareInsteadOfAssign': 'Сравнение вместо присваивания',
    'syntax.numberStartsWithDot': 'Число должно начинаться с цифры', 'syntax.malformedNumber': 'Число или имя после точки записаны неверно',
    'syntax.invalidEscape': 'Странный обратный слэш в тексте', 'syntax.hexEscape': 'Странный обратный слэш в тексте',
    'syntax.otherLanguageOperators': 'Знак из другого языка', 'syntax.notAStatement': 'Это не команда',
    'syntax.commaExpected': 'Не хватает запятой', 'syntax.unfinishedString': 'Не закрыты кавычки',
    'syntax.unfinishedComment': 'Не закрыт комментарий', 'syntax.breakOutside': 'break вне цикла',
    'syntax.unexpectedEof': 'Программа оборвалась', 'syntax.unexpectedSymbol': 'Непонятный символ в строке',
    'syntax.eofExpected': 'Лишний текст в конце',
    // Lua — остановка во время выполнения
    'runtime.fsmTransition': 'Команда автопилота не в свой черёд', 'runtime.fsmGeneric': 'Команда не в свой черёд',
    'runtime.evMissingPrefix': 'Событие без префикса Ev.', 'runtime.evUnknown': 'Такого события нет',
    'runtime.simultaneous': 'Команды запущены одновременно', 'runtime.simultaneousEnglish': 'Команды запущены одновременно',
    'runtime.infiniteLoop': 'Цикл не даёт дрону лететь', 'runtime.stackOverflow': 'Функция зовёт сама себя',
    'runtime.callNil': 'Нет такой функции или метода', 'runtime.callNonFunction': 'Это не функция',
    'runtime.indexNil': 'Обращение к пустому значению (nil)', 'runtime.indexType': 'У значения нет полей',
    'runtime.tableIndexNil': 'Пустой ключ в таблице', 'runtime.arithmetic': 'В расчёте пустое значение или не число',
    'runtime.compare': 'Нельзя сравнить эти значения', 'runtime.concatenate': 'Склеить не получилось',
    'runtime.length': 'У значения нет длины', 'runtime.argumentNumber': 'Неверный аргумент',
    'runtime.argumentFunction': 'Вместо функции — другое значение', 'runtime.badArgument': 'Неверный аргумент',
    'runtime.forLoop': 'В цикле for нужно число', 'runtime.divideByZero': 'Деление на ноль',
    'runtime.noIntegerRepresentation': 'Нужно целое число',
    // Python — опечатки
    'py.expectedColon': 'Не хватает двоеточия', 'py.expectedIndentedBlock': 'Нужен отступ внутри блока',
    'py.unexpectedIndent': 'Лишний отступ', 'py.unindentMismatch': 'Отступы не совпали', 'py.tabsSpaces': 'Табы и пробелы перемешаны',
    'py.unterminatedString': 'Не закрыты кавычки', 'py.curlyBlock': 'Фигурные скобки не нужны', 'py.neverClosed': 'Не закрыта скобка',
    'py.unmatchedBracket': 'Лишняя закрывающая скобка', 'py.missingComma': 'Возможно, пропущена запятая',
    'py.printParens': 'У print нужны скобки', 'py.cannotAssign': 'Сюда нельзя записать значение',
    'py.parameterDefault': 'Параметры идут не в том порядке', 'py.importNameMissing': 'После import нет имени',
    'py.keywordArgumentOrder': 'Перепутан порядок аргументов', 'py.keywordNotName': 'Неверное имя аргумента',
    'py.keywordValueMissing': 'Аргументу не задано значение', 'py.missingArgument': 'Перед запятой нет значения',
    'py.expectedExcept': 'Блок try не закончен', 'py.fstring': 'Ошибка внутри f-строки', 'py.eof': 'Программа оборвалась',
    'py.invalidDecimal': 'Странный символ в числе', 'py.russianLetter': 'В слове русская буква',
    'py.missingMethodName': 'Не написано имя после точки', 'py.missingDot': 'Не хватает точки',
    'py.importParens': 'После import скобки не нужны', 'py.elseIf': 'В Python пишут elif', 'py.endKeyword': 'В Python нет слова end',
    'py.thenKeyword': 'Слово then не нужно', 'py.wordOperators': '&&, || или ! в Python не используют',
    'py.otherOperators': 'Знак из другого языка', 'py.forHeader': 'Заголовок цикла записан неверно',
    'py.twoDots': 'В числе две точки', 'py.unfinishedLine': 'Строка не закончена', 'py.invalid': 'Python не понял запись',
    // Python — остановка во время выполнения
    'py.sdkForMini2': 'Мини 2 программируется через pioneer_sdk2', 'py.sdk2ForBasic': 'pioneer_sdk2 — только для Мини 2',
    'py.rknnForBasic': 'pioneer_rknn — только для Мини 2', 'py.sdk2WrongDrone': 'Язык дрона не тот',
    'py.commandForbidden': 'Команда не по порядку', 'py.noFrontCamera': 'Нет передней камеры', 'py.frameTimeout': 'Камера не дала кадр',
    'py.grabSpeed': 'Скорость захвата вне диапазона', 'py.cameraType': 'Неверный тип камеры', 'py.recordingConfig': 'Режим записи не подходит',
    'py.alreadyRecording': 'Запись уже идёт', 'py.photoName': 'Неверное имя файла', 'py.servoAngle': 'Угол камеры вне диапазона',
    'py.servoPriority': 'Неверный приоритет', 'py.parameterValue': 'Параметр не принят', 'py.ledColors': 'Цвет — три числа',
    'py.asciiOnly': 'Нужна латиница', 'py.luaControlState': 'Неверное состояние', 'py.modelNameMissing': 'Не указана модель',
    'py.modelFileMissing': 'Файла модели нет', 'py.modelNotInRegistry': 'Такой модели нет', 'py.modelArchMismatch': 'Модель другого типа',
    'py.modelInputShape': 'Неверная форма входа', 'py.onnxRknnOnly': 'Неверный формат модели',
    'py.unsupportedOperand': 'В расчёте значения разных типов', 'py.concatenate': 'Текст нельзя сложить с числом',
    'py.notSupportedBetween': 'Сравниваются разные типы', 'py.notANumber': 'Это не число',
    'py.cannotUnpack': 'Ждали несколько значений, а получили одно', 'py.unpackCount': 'Число значений не совпало',
    'py.notInteger': 'Нужно целое число', 'py.indicesMustBe': 'В квадратных скобках не тот тип',
    'py.notSubscriptable': 'По этому значению нельзя взять элемент', 'py.notIterable': 'По этому значению нельзя пройтись циклом',
    'py.unboundLocal': 'Переменная используется слишком рано', 'py.mathDomain': 'Недопустимая математическая операция',
    'py.memoryError': 'Закончилась память', 'py.jsException': 'Библиотека получила неожиданное значение',
    'py.stoppedWithMessage': 'Программа остановлена сообщением', 'py.nameError': 'Имя не найдено', 'py.moduleNotFound': 'Модуль недоступен',
    'py.importName': 'Не найдено имя при импорте', 'py.attributeError': 'Нет метода или атрибута',
    'py.attributeErrorModule': 'В модуле нет такого имени', 'py.noneType': 'Вместо значения — None', 'py.keywordArgument': 'Нет такого аргумента',
    'py.argumentTwice': 'Аргумент задан дважды', 'py.argCount': 'Неверное число аргументов', 'py.notCallable': 'Это не функция',
    'py.zeroDivision': 'Деление на ноль', 'py.indexError': 'Элемента с таким номером нет', 'py.keyError': 'Нет такого ключа',
    'py.popEmpty': 'Список пуст', 'py.itemAssignment': 'Элемент нельзя записать', 'py.valueError': 'Это не число',
    'py.recursion': 'Функция зовёт сама себя', 'py.indentation': 'Проблема с отступами',
    'py.bridge.unavailable': 'Нет связи с Python на ПК', 'py.typeError': 'Значение неподходящего типа', 'py.moduleAsValue': 'Вместо значения — модуль'
};

const KINDS: Record<string, string> = { syntax: 'опечатка', runtime: 'остановка' };

/** «Lua — Не хватает end»; для ошибки без объяснения — класс исключения, если он известен. Без языка — когда он назван рядом. */
export function scriptErrorLabel(category: string, withLanguage = true): string {
    const match = /^(lua|py)\.([a-z]+)\.(.+)$/.exec(category);
    if (!match) return category;
    const language = match[1] === 'lua' ? 'Lua' : 'Python';
    // У Lua вид (syntax, runtime) входит в ключ; у Python имена записей уникальны без него (кроме py.bridge.unavailable).
    const inKey = match[1] === 'py' && match[2] !== 'syntax' && match[2] !== 'runtime' ? `${match[2]}.` : '';
    const label = LABELS[match[1] === 'py' ? `py.${inKey}${match[3]}` : `${match[2]}.${match[3]}`];
    if (label) return withLanguage ? `${language} — ${label}` : label;
    const other = /^other(?:\.([a-z]+))?$/.exec(match[3]);
    if (!other) return category;
    // Класс исключения в метрике записан маленькими буквами: восстанавливается написание интерпретатора.
    const exception = other[1] ? [...EXCEPTION_CLASSES].find((item) => item.toLowerCase() === other[1]) ?? other[1] : '';
    return `${withLanguage ? `${language} — ` : ''}${KINDS[match[2]] ?? match[2]} без объяснения${exception ? ` (${exception})` : ''}`;
}
