import { currentDroneId, currentScriptLanguage, drones } from '../../core/state.js';
import { blocksExamplesSetFor, examplesSetFor, type ExamplesSet } from '../../core/drone-models.js';
import { exportMainBricksProject, getEditorValue, isBlocklyEditorEnabled } from '../../editor/index.js';
import type { UICallbacks } from '../index.js';
import { openExampleWizard } from './example-wizard.js';
import { scriptFileName } from '../../shared/funny-names.js';

/** Набор примеров редактора: в режиме блоков — готовые наборы блоков, иначе программы выбранного языка. */
export function currentExamplesSet(): ExamplesSet {
    // Мини 2 - проекты Bricks (.xml), остальные модели - блоки pioneer_* (.json).
    if (isBlocklyEditorEnabled()) return blocksExamplesSetFor(drones[currentDroneId]?.model);
    return examplesSetFor(drones[currentDroneId], currentScriptLanguage);
}

export function initFileControls(callbacks: UICallbacks) {
    document.getElementById('open-example-wizard')?.addEventListener('click', () => {
        openExampleWizard(drones[currentDroneId]?.model ?? 'pioneer-basic', currentExamplesSet(), callbacks.onFileSelect);
    });

    const menu = document.querySelector<HTMLDetailsElement>('#editor-panel .editor-file-menu');
    const summary = menu?.querySelector('summary');
    const closeMenu = () => {
        if (!menu?.open) return;
        menu.open = false;
        summary?.focus();
    };
    menu?.addEventListener('click', (event) => {
        if ((event.target as Element).closest('button')) closeMenu();
    });
    menu?.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape' || !menu.open) return;
        event.stopPropagation();
        closeMenu();
    });
    document.addEventListener('click', (event) => {
        if (menu?.open && !menu.contains(event.target as Node)) menu.open = false;
    });

    const fileInput = document.getElementById('file-input') as HTMLInputElement | null;
    if (fileInput) {
        const error = document.getElementById('editor-file-error');
        let pending: AbortController | null = null;
        fileInput.addEventListener('change', async () => {
            const file = fileInput.files?.[0];
            if (!file) return;
            fileInput.value = '';
            pending?.abort();
            pending = new AbortController();
            const { signal } = pending;
            const id = currentDroneId;
            if (error) error.textContent = '';
            try {
                const content = await file.text();
                if (!signal.aborted && currentDroneId === id) await callbacks.onLocalFileLoad(file.name, content, signal);
            } catch (reason) {
                if (!signal.aborted && error) error.textContent = reason instanceof Error ? reason.message : 'Не удалось открыть файл.';
            }
        });
    }

    // Проект Pioneer Bricks (.xml) сохраняется только из редактора блоков Мини 2.
    const bricksBtn = document.getElementById('download-bricks-btn') as HTMLButtonElement | null;
    const syncBricksButton = () => {
        if (!bricksBtn) return;
        const show = isBlocklyEditorEnabled() && blocksExamplesSetFor(drones[currentDroneId]?.model) === 'blocks-bricks';
        bricksBtn.style.display = show ? '' : 'none';
    };
    syncBricksButton();
    window.addEventListener('drone-selection-changed', syncBricksButton);
    window.addEventListener('drone-model-changed', syncBricksButton);
    // Режим Blockly переключается тем же списком языка; его обработчик отрабатывает раньше этой проверки.
    document.getElementById('script-language-select')?.addEventListener('change', () => window.setTimeout(syncBricksButton, 0));
    bricksBtn?.addEventListener('click', () => {
        const project = exportMainBricksProject(scriptFileName('xml').replace(/\.xml$/, ''));
        if (!project) return;
        const blob = new Blob([project.xml], { type: 'application/xml' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = project.fileName;
        link.click();
        URL.revokeObjectURL(url);
    });

    const downloadBtn = document.getElementById('download-code-btn') as HTMLButtonElement | null;
    downloadBtn?.addEventListener('click', () => {
        const extension = currentScriptLanguage === 'python' ? 'py' : 'lua';
        const blob = new Blob([getEditorValue()], { type: 'text/plain' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = scriptFileName(extension);
        link.click();
        URL.revokeObjectURL(url);
    });
}
