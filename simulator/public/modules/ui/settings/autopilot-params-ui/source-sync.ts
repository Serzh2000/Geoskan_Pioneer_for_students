import { log } from '../../../shared/logging/logger.js';
import {
    exportAutopilotPropertiesText,
    getAutopilotParameterDefinitions,
    loadAutopilotTemplateFromText
} from '../autopilot-params-model.js';
import { fetchAutopilotSourceFile, saveAutopilotSourceFile } from './source-api.js';
import type { FlashMessage } from './types.js';

type SourceSyncHost = {
    setFlash: (flash: FlashMessage | null) => void;
    render: () => void;
    /** Исходный файл перечитан по просьбе пользователя: настройки симулятора заменены его значениями. */
    onReloaded: () => void;
};

export type SourceSync = {
    /** Читает исходный файл с сервера; по явной просьбе заменяет им настройки симулятора и сообщает об этом. */
    load: (announceSuccess?: boolean) => Promise<void>;
    save: () => Promise<void>;
    /** Профиль симулятора изменился: его можно записать в исходный файл. */
    markDirty: () => void;
    setDirty: (dirty: boolean) => void;
    isLoading: () => boolean;
    isSaving: () => boolean;
    isLoaded: () => boolean;
    isDirty: () => boolean;
    /** Разрешает ли сервер записать исходный файл: на общем сервере нет, локально да. */
    isWritable: () => boolean;
};

/** Исходный файл на сервере: из него профиль берёт значения при первом открытии окна; локально его же можно перезаписать. */
export function createSourceSync(host: SourceSyncHost): SourceSync {
    let loading = false;
    let saving = false;
    let loaded = false;
    let dirty = false;
    let writable = false;

    const load = async (announceSuccess = false) => {
        if (loading) return;
        loading = true;
        host.render();
        try {
            const payload = await fetchAutopilotSourceFile();
            const state = loadAutopilotTemplateFromText(payload.content, payload.fileName, !announceSuccess);
            writable = payload.writable !== false;
            loaded = true;
            dirty = state.sourceFileName !== payload.fileName
                || Object.keys(state.rawExtras ?? {}).length > 0
                || getAutopilotParameterDefinitions().some(({ key, defaultValue }) => state.values[key] !== defaultValue);
            if (announceSuccess) {
                host.onReloaded();
                host.setFlash({ kind: 'success', text: `Исходный файл ${payload.fileName} перечитан, доступно параметров: ${getAutopilotParameterDefinitions().length}.` });
            }
            log(`[AUTOPILOT] Загружен исходный файл параметров: ${payload.fileName}`, 'success');
        } catch {
            if (announceSuccess) {
                host.setFlash({ kind: 'error', text: 'Не удалось прочитать исходный файл параметров автопилота через API.' });
            }
            log('[AUTOPILOT] Не удалось загрузить исходный файл параметров.', announceSuccess ? 'error' : 'warn');
        } finally {
            loading = false;
            host.render();
        }
    };

    const save = async () => {
        if (saving) return;
        saving = true;
        host.render();
        try {
            const content = exportAutopilotPropertiesText();
            const payload = await saveAutopilotSourceFile(content);
            loadAutopilotTemplateFromText(content, payload.fileName);
            loaded = true;
            dirty = false;
            host.setFlash({ kind: 'success', text: `Изменения сохранены в исходный файл ${payload.fileName}.` });
            log(`[AUTOPILOT] Изменения сохранены в исходный файл: ${payload.fileName}`, 'success');
        } catch {
            host.setFlash({ kind: 'error', text: 'Не удалось сохранить изменения в исходный файл параметров.' });
            log('[AUTOPILOT] Ошибка сохранения исходного файла параметров.', 'error');
        } finally {
            saving = false;
            host.render();
        }
    };

    return {
        load,
        save,
        markDirty: () => { dirty = true; },
        setDirty: (next) => { dirty = next; },
        isLoading: () => loading,
        isSaving: () => saving,
        isLoaded: () => loaded,
        isDirty: () => dirty,
        isWritable: () => writable
    };
}
