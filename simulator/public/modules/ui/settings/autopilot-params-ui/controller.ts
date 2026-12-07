import { log } from '../../../shared/logging/logger.js';
import {
    getAutopilotParameterDefinitions,
    getAutopilotSettingsState,
    importAutopilotProperties
} from '../autopilot-params-model.js';
import { inspectAutopilotProperties } from '../autopilot-params-model/state.js';
import type { Common } from './card.js';
import { commonContext, editorContext } from './editor-context.js';
import { createDroneSync } from './drone-sync.js';
import { attachAutopilotParamsEvents } from './events.js';
import { captureFocus, restoreFocus } from './focus.js';
import { downloadTextFile } from './helpers.js';
import { installAutopilotKeyboard } from './keyboard.js';
import { createParameterEditor } from './parameter-editor.js';
import { buildPreview } from './preview.js';
import type { PreviewSource } from './preview-markup.js';
import { createQuickSetup } from './quick-setup.js';
import { findAutopilotPreset } from './presets.js';
import { renderParamsShell } from './shell-markup.js';
import { createSourceSync } from './source-sync.js';
import type { DraftState, FilterMode, FlashMessage, ParamsView, PreviewAim } from './types.js';
import { backLabel, backTarget, sectionOf, type Navigation } from './views.js';
import { renderViewBody } from './view-body.js';

let showAutopilotParameter: ((parameter: string) => void) | undefined;

export function openAutopilotParameter(parameter: string): void {
    showAutopilotParameter?.(parameter);
}

export function initAutopilotParamsUI() {
    const openButton = document.getElementById('open-autopilot-params-btn') as HTMLButtonElement | null;
    let view: ParamsView = 'sim';
    let renderedView: ParamsView | null = null;
    let search = '';
    let activeFilter: FilterMode = 'all';
    let catalog: 'current' | 'basic' | 'mini2' | 'all' = 'current';
    let selectedGroup: string | null = null;
    /** Набор, файл, результат быстрой настройки или профиль с дрона, который просматривают перед применением. */
    let previewSource: PreviewSource | null = null;
    let previewAim: PreviewAim = 'to-sim';
    /** Значения в полях, которые нельзя сохранить, с причиной. */
    const invalidDrafts = new Map<string, DraftState>();
    let flash: FlashMessage | null = null;
    let returnFocusTo: HTMLElement | null = null;
    const fileInputId = 'autopilot-params-file-input';

    document.getElementById('autopilot-params-overlay')?.remove();
    openButton?.classList.remove('is-active');
    openButton?.setAttribute('aria-expanded', 'false');

    const overlay = document.createElement('div');
    overlay.id = 'autopilot-params-overlay';
    overlay.className = 'modal-overlay autopilot-params-overlay';
    overlay.style.display = 'none';
    overlay.innerHTML = renderParamsShell();
    document.body.appendChild(overlay);

    const body = overlay.querySelector('#autopilot-params-body') as HTMLDivElement | null;
    if (!body) return;

    const navigation = (): Navigation => ({ view, wizardStep: quickSetup.step(), preview: previewSource, previewAim });
    /** Ошибки в полях и выбор в быстрой настройке не переживают применение профиля и закрытие окна. */
    const discardDraft = () => {
        quickSetup.reset();
        invalidDrafts.clear();
        if (activeFilter === 'invalid') activeFilter = 'all';
    };

    const sourceSync = createSourceSync({ setFlash: (next) => { flash = next; }, render: () => render(), onReloaded: discardDraft });
    const parameterEditor = createParameterEditor({
        body, drafts: invalidDrafts, getCatalog: () => catalog, getFilter: () => activeFilter,
        render: () => render(), onApplied: () => sourceSync.markDirty()
    });
    const droneSync = createDroneSync({
        getDialogHost: () => overlay.querySelector('.autopilot-params-modal') as HTMLElement | null,
        setFlash: (next) => { flash = next; },
        render: () => render()
    });
    const quickSetup = createQuickSetup({
        render: () => render(),
        review: (source) => startPreview(source, 'to-sim'),
        finish: (message) => {
            goTo('sim');
            flash = { kind: 'info', text: message };
            render();
        }
    });

    const hide = () => {
        parameterEditor.flush();
        discardDraft();
        overlay.style.display = 'none';
        openButton?.classList.remove('is-active');
        openButton?.setAttribute('aria-expanded', 'false');
        // Фокус возвращается туда, откуда окно открыли (иначе клавиатурный пользователь теряет место).
        (returnFocusTo?.isConnected && returnFocusTo !== document.body ? returnFocusTo : openButton)?.focus({ preventScroll: true });
    };

    /** Смена экрана: напечатанное верное значение сохраняется, а сообщение от прошлого действия там уже не к месту. */
    const goTo = (next: ParamsView) => {
        parameterEditor.flush();
        const fromPreview = view === 'preview';
        view = next;
        flash = null;
        if (next !== 'preview') previewSource = null;
        // Быстрая настройка начинается с первого шага; возврат к ней из просмотра изменений сохраняет шаг и выбор.
        if (next === 'wizard' && !fromPreview) quickSetup.toStep(0, false);
        if ((next === 'sim' || next === 'drone') && !sourceSync.isLoaded()) void sourceSync.load();
    };

    const startPreview = (source: PreviewSource, aim: PreviewAim) => {
        previewSource = source;
        previewAim = aim;
        view = 'preview';
        flash = null;
        render();
    };

    /** Готовые профили и файлы предлагают и для симулятора, и для записи на дрон: цель берётся с экрана, где их выбрали. */
    const aimHere = (): PreviewAim => (view === 'pick' ? 'to-drone' : 'to-sim');

    const openPreset = (presetId: string) => {
        const preset = findAutopilotPreset(presetId);
        if (preset) startPreview({ kind: 'preset', title: preset.title, fileName: preset.fileName, text: preset.text }, aimHere());
    };

    const onFileChosen = (fileName: string, text: string) => {
        const { summary, warnings } = buildPreview(text, getAutopilotSettingsState().values);
        if (summary.total === 0 && warnings.length === 0) {
            flash = { kind: 'error', text: `В файле ${fileName} не нашлось ни одного параметра в формате «имя=значение». Выберите профиль .properties.` };
            render();
            return;
        }
        startPreview({ kind: 'file', title: fileName, fileName, text }, aimHere());
    };

    const applyToSimulator = () => {
        if (!previewSource) return;
        const source = previewSource;
        const result = importAutopilotProperties(source.text, source.fileName);
        if (!result.ok) {
            flash = { kind: 'error', text: `«${source.title}» не применился: ${result.errors.slice(0, 2).join(' ')}` };
            render();
            return;
        }
        discardDraft();
        sourceSync.markDirty();
        previewSource = null;
        view = 'done';
        log(`[AUTOPILOT] Применён профиль параметров: ${source.title}`, 'success');
        flash = { kind: 'success', text: `Изменено параметров: ${result.changedKeys.length}.` };
        render();
    };

    /** Запись на дрон идёт на экране раздела: подключение, подтверждение и результат видны в одном месте. */
    const writeToDrone = async (values?: Readonly<Record<string, number>>) => {
        goTo('drone');
        render();
        await droneSync.writeToDrone(values);
    };

    const applyPreview = async (target: 'sim' | 'drone') => {
        const source = previewSource;
        if (!source) return;
        if (target === 'sim') {
            applyToSimulator();
        } else if (source.kind === 'preset' || source.kind === 'file') {
            // На дрон пишут набор или файл. Быструю настройку и профиль с борта сначала применяют в симулятор.
            const { accepted } = inspectAutopilotProperties(source.text);
            if (accepted.size) await writeToDrone(Object.fromEntries(accepted));
        }
    };

    /** Чтение с дрона ничего не меняет: прочитанное показывают рядом с профилем симулятора и предлагают применить или скачать. */
    const readFromDrone = async () => {
        const read = await droneSync.readFromDrone();
        if (read) startPreview(read, 'to-sim');
        else render();
    };

    const downloadPreview = () => {
        if (!previewSource) return;
        const name = previewSource.downloadName ?? previewSource.fileName;
        downloadTextFile(name, previewSource.text);
        flash = { kind: 'success', text: `Профиль дрона сохранён в файл ${name}.` };
        render();
    };

    const render = () => {
        const nav = navigation();
        const target = backTarget(nav);
        const backButton = overlay.querySelector('#autopilot-params-back') as HTMLButtonElement | null;
        if (backButton) {
            // Внутри быстрой настройки назад ведёт к предыдущему шагу, для этого есть кнопка внизу экрана.
            backButton.hidden = target === null || (view === 'wizard' && quickSetup.step() > 0);
            backButton.textContent = backLabel(nav);
        }
        const subtitle = overlay.querySelector('#autopilot-params-subtitle') as HTMLElement | null;
        if (subtitle) subtitle.textContent = getAutopilotSettingsState().sourceFileName || 'Учебный профиль';
        const section = sectionOf(nav);
        overlay.querySelector('#autopilot-tab-sim')?.setAttribute('aria-pressed', String(section === 'sim'));
        overlay.querySelector('#autopilot-tab-drone')?.setAttribute('aria-pressed', String(section === 'drone'));

        if (view === 'preview' && !previewSource) view = 'sim';
        const keepFocus = captureFocus(body);
        const expandedKeys = new Set(Array.from(body.querySelectorAll<HTMLDetailsElement>('details[data-param-details][open]'), item => item.dataset.paramDetails));
        const mainScroll = (body.querySelector('.autopilot-editor__main') as HTMLElement | null)?.scrollTop ?? 0;
        const navScroll = (body.querySelector('.autopilot-editor__nav') as HTMLElement | null)?.scrollTop ?? 0;
        const common: Common = commonContext({
            fileInputId, flash, isDroneBusy: droneSync.isBusy(), isLoadingSource: sourceSync.isLoading(),
            isSavingSource: sourceSync.isSaving(), isSourceDirty: sourceSync.isDirty(), sourceWritable: sourceSync.isWritable()
        });
        const editor = editorContext({ search, activeFilter, catalog, selectedGroup, drafts: invalidDrafts, flash });
        body.innerHTML = renderViewBody({
            view, wizardStep: quickSetup.step(), common, editor, previewSource, previewAim,
            wizardSelection: quickSetup.selection(), flash
        });

        if (expandedKeys.size && renderedView === view) {
            body.querySelectorAll<HTMLDetailsElement>('details[data-param-details]').forEach(item => {
                if (expandedKeys.has(item.dataset.paramDetails)) item.open = true;
            });
        }
        const mainSection = body.querySelector('.autopilot-editor__main') as HTMLElement | null;
        const navSection = body.querySelector('.autopilot-editor__nav') as HTMLElement | null;
        if (mainSection) mainSection.scrollTop = mainScroll;
        if (navSection) navSection.scrollTop = navScroll;
        if (!restoreFocus(body, keepFocus) && (renderedView !== view || !overlay.contains(document.activeElement))) {
            // Новый экран или фокус потерян при перерисовке: ставим его на заголовок, иначе клавиатура теряет место.
            (body.querySelector('[data-view-heading]') as HTMLElement | null)?.focus({ preventScroll: true });
        }
        renderedView = view;

        attachAutopilotParamsEvents({
            body,
            discardDraft,
            fileInputId,
            render,
            setActiveFilter: (next) => {
                activeFilter = next;
                if (next === 'invalid') { search = ''; selectedGroup = null; }
            },
            setCatalog: (next) => { catalog = next; selectedGroup = null; activeFilter = 'all'; },
            setFlash: (next) => { flash = next; },
            setSearch: (next) => { search = next; },
            setSourceDirty: sourceSync.setDirty,
            setView: goTo,
            setGroup: (next) => {
                selectedGroup = next;
                if (activeFilter === 'invalid') activeFilter = 'all';
            },
            edit: parameterEditor.edit,
            openPreset,
            pickWizardOption: quickSetup.pick,
            wizard: quickSetup,
            onFileChosen,
            applyPreview,
            cancelPreview: () => { goTo(backTarget(navigation()) ?? 'sim'); render(); },
            downloadPreview,
            loadSource: sourceSync.load,
            persistSource: sourceSync.save,
            readFromDrone,
            writeToDrone
        });
    };

    const isOpen = () => overlay.style.display !== 'none';

    const show = async (parameter?: string) => {
        returnFocusTo = document.activeElement as HTMLElement | null;
        discardDraft();
        [flash, previewSource, previewAim, selectedGroup, renderedView, view] = [null, null, 'to-sim', null, null, 'sim'];
        // Поиск и фильтр прошлого открытия не переносим: иначе в списке пусто «по старому запросу».
        search = '';
        activeFilter = 'all';
        catalog = 'current';
        if (parameter !== undefined) {
            const definition = getAutopilotParameterDefinitions().find(({ key }) => key === parameter);
            view = 'editor';
            selectedGroup = definition?.group ?? null;
            search = definition?.key ?? '';
        }
        overlay.style.display = 'flex';
        openButton?.classList.add('is-active');
        openButton?.setAttribute('aria-expanded', 'true');
        render();
        if (parameter !== undefined) {
            const field = document.getElementById(`autopilot-param-${parameter}`);
            if (field && overlay.contains(field)) field.focus();
        } else if (!sourceSync.isLoaded()) {
            await sourceSync.load();
        }
        log('[AUTOPILOT] Открыто окно параметров автопилота.', 'info');
    };

    const goBack = () => {
        if (view === 'wizard' && quickSetup.back()) return true;
        const target = backTarget(navigation());
        if (target === null) return false;
        goTo(target);
        render();
        return true;
    };

    overlay.querySelector('#autopilot-params-close')?.addEventListener('click', hide);
    overlay.querySelector('#autopilot-tab-sim')?.addEventListener('click', () => { goTo('sim'); render(); });
    overlay.querySelector('#autopilot-tab-drone')?.addEventListener('click', () => { goTo('drone'); render(); });
    overlay.querySelector('#autopilot-params-back')?.addEventListener('click', goBack);
    showAutopilotParameter = (parameter) => { void show(parameter); };
    installAutopilotKeyboard(overlay, { isOpen, goBack, close: hide, inEditor: () => view === 'editor' });
    openButton?.addEventListener('click', () => {
        if (isOpen()) {
            hide();
            return;
        }
        void show();
    });
}
