import { currentDroneId, currentScriptLanguage, drones, type ScriptLanguage } from '../../core/state.js';
import { blocksExamplesSetFor, examplesSetFor, type ExamplesSet } from '../../core/drone-models.js';
import { exportMainBricksProject, getEditorValue, isBlocklyEditorEnabled } from '../../editor/index.js';
import type { UICallbacks } from '../index.js';
import { scriptFileName } from '../../shared/funny-names.js';

// Human-readable labels for the lesson example folders served alongside this
// project's own `examples/`. An unrecognised top-level folder still gets a
// group of its own, just labelled with its raw name, so a new lesson folder
// shows up without needing a matching code change here. Lua and Python each
// have their own folder names, so one shared map covers both languages.
const LESSON_GROUP_LABELS: Record<string, string> = {
    'ros2': 'ROS 2',
    'swarm': 'Рой (Swarm Kit)',
    '02_sensors': '02 — Датчики',
    '03_rc_control': '03 — Пульт управления',
    '04_language': '04 — Язык программирования',
    '05_leds': '05 — Светодиоды',
    '06_missions': '06 — Миссии',
    '01_python_basics': '01 — Основы Python',
    '02_pioneer_sdk': '02 — Pioneer SDK',
    '03_flight_control': '03 — Управление полётом',
    '01_start': '01 — Первые шаги',
    '02_flight': '02 — Фигуры и маршруты',
    '03_leds': '03 — Светодиоды',
    '04_logic': '04 — Переменные, условия, циклы',
    '05_sensors': '05 — Датчики и время',
    '06_events': '06 — Таймеры и события',
    '07_projects': '07 — Мини-проекты',
    bricks: 'Pioneer Bricks (проекты из блоков)'
};

/** Набор примеров редактора: в режиме блоков — готовые наборы блоков, иначе программы выбранного языка. */
export function currentExamplesSet(): ExamplesSet {
    // Мини 2 - проекты Bricks (.xml), остальные модели - блоки pioneer_* (.json).
    if (isBlocklyEditorEnabled()) return blocksExamplesSetFor(drones[currentDroneId]?.model);
    return examplesSetFor(drones[currentDroneId], currentScriptLanguage);
}

function populateFileOptions(fileSelector: HTMLSelectElement, files: string[]): void {
    const topLevel: string[] = [];
    const groups = new Map<string, string[]>();

    for (const file of files) {
        const slashIndex = file.indexOf('/');
        if (slashIndex === -1) {
            topLevel.push(file);
            continue;
        }
        const groupKey = file.slice(0, slashIndex);
        const list = groups.get(groupKey) ?? [];
        list.push(file);
        groups.set(groupKey, list);
    }

    for (const file of topLevel) {
        const opt = document.createElement('option');
        opt.value = file;
        opt.textContent = file;
        fileSelector.appendChild(opt);
    }

    for (const [groupKey, groupFiles] of groups) {
        const optgroup = document.createElement('optgroup');
        optgroup.label = LESSON_GROUP_LABELS[groupKey] ?? groupKey;
        for (const file of groupFiles) {
            const opt = document.createElement('option');
            opt.value = file;
            opt.textContent = file.slice(groupKey.length + 1).replace(/\.(json|xml)$/, '');
            optgroup.appendChild(opt);
        }
        fileSelector.appendChild(optgroup);
    }
}

// Guards against a stale response winning a race if the language is switched
// again before the previous fetch has returned.
let pendingListLanguage: ScriptLanguage | null = null;

// Reloads the file-selector's options for the given language. Exported so
// the language switcher can call it every time the editor's language
// changes — Lua's list must never linger (or vice versa) once the user
// switches, since a script from the wrong language can't run there.
export function refreshFileList(language: ScriptLanguage): void {
    const fileSelector = document.getElementById('file-selector') as HTMLSelectElement | null;
    if (!fileSelector) return;
    const status = document.getElementById('editor-examples-status');

    pendingListLanguage = language;
    fileSelector.disabled = true;
    fileSelector.innerHTML = '<option value="">Загрузка…</option>';
    if (status) status.textContent = 'Загружаю примеры…';
    delete fileSelector.dataset.state;
    fileSelector.title = 'Выберите пример программы или откройте свой файл';
    // Мини 2 получает свои примеры: программы на pioneer_sdk2.
    fetch(`/api/files?lang=${isBlocklyEditorEnabled() ? blocksExamplesSetFor(drones[currentDroneId]?.model) : examplesSetFor(drones[currentDroneId], language)}`)
        .then((res) => {
            if (!res.ok) throw new Error(`HTTP error! status: ${res.status}`);
            return res.json();
        })
        .then((files) => {
            if (pendingListLanguage !== language) return;
            fileSelector.innerHTML = '<option value="">Примеры</option>';
            fileSelector.disabled = false;
            fileSelector.title = 'Выберите пример программы';
            if (status) status.textContent = '';
            if (Array.isArray(files)) {
                populateFileOptions(fileSelector, files);
            }
        })
        .catch((err) => {
            if (pendingListLanguage !== language) return;
            console.error('Failed to load file list:', err);
            // Keep the picker label short; the nearby live status carries the recovery path.
            fileSelector.innerHTML = '<option value="">Нет связи</option>';
            fileSelector.disabled = true;
            fileSelector.dataset.state = 'offline';
            fileSelector.title = 'Не удалось загрузить примеры. Можно открыть файл с компьютера.';
            if (status) status.textContent = 'Примеры недоступны — откройте свой файл.';
        });
}

export function initFileControls(callbacks: UICallbacks, language: ScriptLanguage) {
    refreshFileList(language);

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

    const fileSelector = document.getElementById('file-selector') as HTMLSelectElement | null;
    if (fileSelector) {
        fileSelector.addEventListener('change', async (e: Event) => {
            const target = e.target as HTMLSelectElement;
            const path = target.value;
            if (!path || path.includes('Загрузка')) return;
            callbacks.onFileSelect(path);
        });
    }

    const fileInput = document.getElementById('file-input') as HTMLInputElement | null;
    if (fileInput) {
        fileInput.addEventListener('change', (e: Event) => {
            const target = e.target as HTMLInputElement;
            const file = target.files?.[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = (evt) => {
                if (evt.target?.result) {
                    callbacks.onLocalFileLoad(file.name, evt.target.result as string);
                }
            };
            reader.readAsText(file);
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
