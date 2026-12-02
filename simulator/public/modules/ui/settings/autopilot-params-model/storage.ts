import type { AutopilotSettingsState } from './types.js';

export const MAX_ALTITUDE_PARAMETER = 'Flight_com_maxAltitude';
const TRAINING_PROFILE_NAMES = new Set(['Встроенный шаблон', 'Встроенный учебный профиль']);

export function legacyTeachingCeiling(state: AutopilotSettingsState) {
    if (!state.sourceFileName || !TRAINING_PROFILE_NAMES.has(state.sourceFileName)
        || state.importedAt !== null || state.values[MAX_ALTITUDE_PARAMETER] !== 50) return null;

    // У старого профиля нет признака ручной правки. Пустая история может быть очищенной.
    const lastChange = state.auditLog.find((entry) => entry?.parameterKey === MAX_ALTITUDE_PARAMETER && entry.status === 'applied');
    if (!lastChange) return 'ambiguous';
    return lastChange.source === 'reset' && lastChange.nextValue === 50 ? 'default' : null;
}

export function cloneAutopilotState(state: AutopilotSettingsState): AutopilotSettingsState {
    return {
        values: { ...state.values },
        author: state.author,
        sourceFileName: state.sourceFileName,
        importedAt: state.importedAt,
        updatedAt: state.updatedAt,
        auditLog: [...state.auditLog],
        rawExtras: { ...(state.rawExtras || {}) }
    };
}

export function createInitialAutopilotState(templateDefaultValues: Record<string, number>, templateSourceFileName: string): AutopilotSettingsState {
    return {
        values: { ...templateDefaultValues },
        author: 'Локальный пользователь',
        sourceFileName: templateSourceFileName,
        importedAt: null,
        updatedAt: new Date().toISOString(),
        auditLog: []
    };
}

export function loadAutopilotState(params: {
    maxAuditEntries: number;
    safeAuthor: (author: string | null | undefined) => string;
    storageKey: string;
    templateDefaultValues: Record<string, number>;
    templateSourceFileName: string;
}): AutopilotSettingsState {
    if (typeof localStorage === 'undefined') {
        return createInitialAutopilotState(params.templateDefaultValues, params.templateSourceFileName);
    }
    try {
        const raw = localStorage.getItem(params.storageKey);
        if (!raw) {
            return createInitialAutopilotState(params.templateDefaultValues, params.templateSourceFileName);
        }
        const parsed = JSON.parse(raw) as Partial<AutopilotSettingsState>;
        return {
            values: { ...params.templateDefaultValues, ...(parsed.values || {}) },
            author: params.safeAuthor(parsed.author),
            sourceFileName: parsed.sourceFileName || 'Локальное хранилище',
            importedAt: parsed.importedAt || null,
            updatedAt: parsed.updatedAt || new Date().toISOString(),
            auditLog: Array.isArray(parsed.auditLog) ? parsed.auditLog.slice(0, params.maxAuditEntries) : [],
            rawExtras: parsed.rawExtras && typeof parsed.rawExtras === 'object' ? { ...parsed.rawExtras } : {}
        };
    } catch (error) {
        console.warn('[Autopilot Params] Failed to load state:', error);
        return createInitialAutopilotState(params.templateDefaultValues, params.templateSourceFileName);
    }
}

export function persistAutopilotState(params: {
    storageKey: string;
    state: AutopilotSettingsState;
    syncRuntimeValues: (values: Record<string, number>) => void;
}) {
    params.syncRuntimeValues(params.state.values);
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(params.storageKey, JSON.stringify(params.state));
}
