import { emitScriptFailure } from './mission-notices.js';
import type { DroneState, ScriptLanguage } from './state-types.js';
import { finishScriptRun } from './script-runs.js';
import { scriptSourceLine } from '../app/script-execution-notice/error.js';

/**
 * Shared "a script run just died" wrapper used by every Lua/Python runtime
 * failure path: marks the drone as stopped with the error status, then
 * emits the script-failure notice. Callers are still responsible for
 * building the language-specific error object (createLuaRuntimeFailureError,
 * createScriptFailureError, etc.) and passing it in here.
 */
export function failScriptRun(drone: DroneState, language: ScriptLanguage, error: unknown): void {
    finishScriptRun(drone, language, 'ОШИБКА');
    // The line the error points to travels with the error: the explanation may need it, and the drone may change since.
    if (error && typeof error === 'object') (error as { scriptFailureSource?: string | null }).scriptFailureSource = scriptSourceLine(drone, language, error);
    emitScriptFailure(language, error);
}
