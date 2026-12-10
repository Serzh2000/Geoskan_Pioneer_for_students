import { errorTemplate, primaryErrorLine, scriptErrorCategory } from '../shared/notice-messages/error-template.js';

/**
 * Ошибка программы Lua/Python — то, что о ней уходит в журналы.
 *
 * Сырой текст интерпретатора остаётся в браузере и в истории проверок вошедшего ученика (туда же идёт его код).
 * В анонимную метрику и журнал посещения уходят только категория — запись словаря объяснений (lua.syntax.missingEnd)
 * либо класс исключения (py.runtime.other.typeerror) — и для ошибок без объяснения обезличенный шаблон сообщения:
 * по нему видно, каких объяснений не хватает. Остальное — как в guest-errors.ts: страницы назначают получателя.
 * No DOM here: covered by tests/script-error-signature.test.ts.
 */

export type ScriptFailureKind = 'syntax' | 'runtime';
/** Ошибка одной проверки: уйдёт в историю проверок вместе с кодом. `template` — только для ошибок без записи в словаре. */
export type ScriptFailureRecord = {
    language: 'lua' | 'python'; kind: ScriptFailureKind; id: string | null; line: number | null; message: string; template: string | null;
};
export type ScriptErrorSignal = { language: 'lua' | 'python'; category: string; template: string | null; line: number | null };

/** Строка сообщения обрезается до той же длины, что и пояснение замечания проверки. */
const MAX_MESSAGE = 400;

let recorder: ((signal: ScriptErrorSignal) => void) | null = null;
/** Журнал посещения и метрика назначают получателя категорий. */
export function setScriptErrorRecorder(next: (signal: ScriptErrorSignal) => void): void {
    recorder = next;
}

/** Ошибка, случившаяся во время текущей проверки (null — программа пока без ошибок). */
let checkFailure: ScriptFailureRecord | null = null;
let checking = false;

/** Началась проверка: ошибка прошлой проверки больше не относится к этой. */
export function forgetScriptFailure(): void {
    checkFailure = null;
    checking = true;
}

/** Первая ошибка программы с начала проверки. Завершает ожидание: позже ошибки относятся уже к свободному запуску. */
export function lastScriptFailure(): ScriptFailureRecord | null {
    checking = false;
    return checkFailure;
}

/**
 * Ошибка программы: `id` — запись словаря, которой она объяснена (null — объяснения нет), `message` — сырой текст
 * интерпретатора. Для истории проверок берётся строка, где интерпретатор называет ошибку.
 */
export function recordScriptFailure(language: 'lua' | 'python', kind: ScriptFailureKind, id: string | null, line: number | null, message: string): void {
    const record: ScriptFailureRecord = {
        language, kind, id, line, message: primaryErrorLine(language, message).slice(0, MAX_MESSAGE),
        template: id ? null : errorTemplate(language, message)
    };
    if (checking) checkFailure ??= record;
    recorder?.({ language, category: scriptErrorCategory(language, kind, id, message), template: record.template, line });
}
