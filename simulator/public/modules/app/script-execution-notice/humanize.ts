/**
 * Преобразует сырые ошибки Lua/Python в понятные для ученика объяснения.
 * Модуль изолирован от UI и возвращает только структурированное описание;
 * сами формулировки лежат в shared/notice-messages/.
 */
import type { ScriptLanguage } from '../../core/state.js';
import { genericFailureMessage, genericFailureTitle } from '../../shared/notice-messages/catalog.js';
import {
    humanizeLuaRuntimeMessage,
    humanizeLuaSyntaxMessage
} from './humanize-lua.js';
import {
    humanizePythonRuntimeMessage,
    humanizePythonSyntaxMessage
} from './humanize-python.js';
import type { HumanizedScriptFailure, ScriptFailureKind } from './types.js';

/**
 * `source` — строка программы ученика, на которую указывает ошибка: по ней словарь различает,
 * что именно не так, когда интерпретатор пишет общее «invalid syntax».
 */
export function humanizeScriptFailure(
    language: ScriptLanguage,
    kind: ScriptFailureKind,
    message: string,
    facts: { line?: number | null; source?: string | null } = {}
): HumanizedScriptFailure {
    const normalizedMessage = String(message || '').trim();
    const humanized = language === 'python'
        ? (kind === 'syntax' ? humanizePythonSyntaxMessage(normalizedMessage, facts) : humanizePythonRuntimeMessage(normalizedMessage, facts))
        : (kind === 'syntax' ? humanizeLuaSyntaxMessage(normalizedMessage, facts) : humanizeLuaRuntimeMessage(normalizedMessage, facts));

    if (humanized) {
        return humanized;
    }

    return {
        title: genericFailureTitle(kind),
        summary: genericFailureMessage(kind, normalizedMessage),
        rawDetails: normalizedMessage
    };
}
