import { isFixedCityMap } from '../../../environment/city-maps.js';
import { prepareCityMap, beginMapSelection } from '../../../environment/kudrovo/loader.js';
import { log } from '../../../shared/logging/logger.js';
import { sceneFileName } from '../../../shared/funny-names.js';
import { sceneEmptyNotice, sceneLoadFailedNotice, sceneLoadedNotice, sceneSavedNotice } from '../../../shared/notice-messages/catalog.js';
import type { NoticeText } from '../../../shared/notice-messages/types.js';
import { applySceneImport, buildSceneExport, replaceSceneObjects, parseSceneImport } from '../scene-io.js';
import type { BindingOptions } from './shared.js';

function notify(notice: NoticeText) {
    (window as unknown as { showSimulationNotice?: (payload: NoticeText) => void }).showSimulationNotice?.(notice);
}

export function registerSceneIoBindings({ callbacks, render }: BindingOptions) {
    const exportBtn = document.getElementById('scene-export-btn') as HTMLButtonElement | null;
    const importBtn = document.getElementById('scene-import-btn') as HTMLButtonElement | null;
    const appendBtn = document.getElementById('scene-append-btn') as HTMLButtonElement | null;
    const importInput = document.getElementById('scene-import-input') as HTMLInputElement | null;
    let replace = true;

    exportBtn?.addEventListener('click', () => {
        const data = buildSceneExport(callbacks);
        if (data.objects.length === 0) {
            log('На сцене нет объектов для сохранения - добавьте что-нибудь сначала', 'warn');
            notify(sceneEmptyNotice());
            return;
        }

        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = sceneFileName();
        link.click();
        URL.revokeObjectURL(url);
        log(`Сцена сохранена: ${data.objects.length} объект(ов)`, 'success');
        notify(sceneSavedNotice(data.objects.length));
    });

    importBtn?.addEventListener('click', () => { replace = true; importInput?.click(); });
    appendBtn?.addEventListener('click', () => { replace = false; importInput?.click(); });

    importInput?.addEventListener('change', (event) => {
        const file = (event.target as HTMLInputElement).files?.[0];
        if (!file) return;

        const open = replace;
        const selection = beginMapSelection();
        const reader = new FileReader();
        reader.onerror = () => { if (!selection.aborted) notify(sceneLoadFailedNotice()); };
        reader.onload = async (loadEvent) => {
            if (selection.aborted) return;
            try {
                const raw = String(loadEvent.target?.result || '');
                const data = parseSceneImport(raw);
                const map = data.objects.find(o => isFixedCityMap(o.sceneType));
                if (map && isFixedCityMap(map.sceneType)) await prepareCityMap(map.sceneType, map.mapVersion);
                if (selection.aborted) return;
                const { added, failed } = open ? replaceSceneObjects(callbacks, data) : applySceneImport(callbacks, data);
                render();
                if (open || added > 0) {
                    log(`Сцена загружена: добавлено ${added} объект(ов)${failed ? `, ${failed} пропущено` : ''}`, 'success');
                    notify(sceneLoadedNotice(added, failed));
                } else {
                    log('Не удалось добавить ни одного объекта из файла сцены', 'warn');
                    notify(sceneLoadFailedNotice());
                }
            } catch (error) {
                if (selection.aborted) return;
                log(`Не удалось прочитать файл сцены: ${(error as Error).message}`, 'error');
                notify(sceneLoadFailedNotice((error as Error).message));
            }
        };
        reader.readAsText(file);
        importInput.value = '';
    });
}
