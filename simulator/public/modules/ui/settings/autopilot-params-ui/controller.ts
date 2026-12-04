import { log } from '../../../shared/logging/logger.js';
import { normalizeSearchText } from '../../../shared/search-text.js';
import {
    exportAutopilotPropertiesText,
    getAutopilotParameterDefinitions,
    getAutopilotSettingsState,
    getAutopilotValidationSummary,
    importAutopilotProperties,
    loadAutopilotTemplateFromText,
    validateAutopilotDraftValue
} from '../autopilot-params-model.js';
import { parsePropertiesText } from '../autopilot-params-model/properties-parser.js';
import { inspectAutopilotProperties } from '../autopilot-params-model/state.js';
import { createDroneSync } from './drone-sync.js';
import { captureFocus, restoreFocus } from './focus.js';
import { filterDefinitions } from './filter.js';
import { installAutopilotKeyboard } from './keyboard.js';
import { attachAutopilotParamsEvents } from './events.js';
import { isParameterChanged } from './helpers.js';
import { renderParameterAdjustment } from './param-markup.js';
import { buildPreview } from './preview.js';
import { type PreviewSource } from './preview-markup.js';
import { renderParamsShell } from './shell-markup.js';
import { buildWizardProfile, WIZARD_GROUPS, type WizardGroupId, type WizardSelection } from './station2-presets.js';
import { findAutopilotPreset } from './presets.js';
import { fetchAutopilotSourceFile, saveAutopilotSourceFile } from './source-api.js';
import { BACK_LABEL, BACK_TARGET } from './views.js';
import { renderViewBody } from './view-body.js';
import { findCatalogDefinition, resolveParameterCatalog, type ParameterCatalog } from './catalog.js';
import type { DraftState, FilterMode, FlashMessage, ParamsView, PickMode } from './types.js';

let showAutopilotParameter: ((parameter: string) => void) | undefined;

export function openAutopilotParameter(parameter: string): void {
    showAutopilotParameter?.(parameter);
}

export function initAutopilotParamsUI() {
    const openButton = document.getElementById('open-autopilot-params-btn') as HTMLButtonElement | null;
    let view: ParamsView = 'editor';
    let renderedView: ParamsView | null = null;
    let pickMode: PickMode = 'to-sim';
    let selectedGroup: string | null = null;
    /** Набор или файл, который сейчас просматривается перед применением. */
    let previewSource: PreviewSource | null = null;
    /** Выбор в мастере настройки (по одному варианту на шаг; шаг можно пропустить). */
    let wizardSelection: WizardSelection = {};
    const manualValues = new Map<string, number>();
    const wizardErrors = new Map<string, DraftState>();
    const discardDraft = () => {
        wizardSelection = {};
        manualValues.clear();
        wizardErrors.clear();
        if (activeFilter === 'invalid') activeFilter = 'all';
    };
    let search = '';
    let activeFilter: FilterMode = 'all';
    let catalog: ParameterCatalog = 'current';
    let flash: FlashMessage | null = null;
    let isLoadingSource = false;
    let isSavingSource = false;
    let isSourceLoaded = false;
    let isSourceDirty = false;
    /** Разрешает ли сервер записывать исходный файл: на общем сервере нет, локально да. */
    let sourceWritable = false;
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
    const authorValue = () => (overlay.querySelector('#autopilot-author-input') as HTMLInputElement | null)?.value || getAutopilotSettingsState().author;

    const loadSourceIntoModel = async (announceSuccess = false) => {
        if (isLoadingSource) return;
        isLoadingSource = true;
        render();
        try {
            const payload = await fetchAutopilotSourceFile();
            const state = loadAutopilotTemplateFromText(payload.content, payload.fileName, !announceSuccess);
            sourceWritable = payload.writable !== false;
            isSourceLoaded = true;
            isSourceDirty = state.sourceFileName !== payload.fileName
                || Object.keys(state.rawExtras ?? {}).length > 0
                || getAutopilotParameterDefinitions().some(({ key, defaultValue }) => state.values[key] !== defaultValue);
            if (announceSuccess) discardDraft();
            flash = announceSuccess
                ? { kind: 'success', text: `Исходный файл ${payload.fileName} перечитан, доступно параметров: ${getAutopilotParameterDefinitions().length}.` }
                : null;
            log(`[AUTOPILOT] Загружен исходный файл параметров: ${payload.fileName}`, 'success');
        } catch {
            flash = { kind: 'error', text: 'Не удалось прочитать исходный файл параметров автопилота через API.' };
            log('[AUTOPILOT] Не удалось загрузить исходный файл параметров.', 'error');
        } finally {
            isLoadingSource = false;
            render();
        }
    };

    const persistSourceFile = async () => {
        if (isSavingSource) return;
        isSavingSource = true;
        render();
        try {
            const content = exportAutopilotPropertiesText();
            const payload = await saveAutopilotSourceFile(content);
            loadAutopilotTemplateFromText(content, payload.fileName);
            isSourceLoaded = true;
            isSourceDirty = false;
            flash = { kind: 'success', text: `Изменения сохранены в исходный файл ${payload.fileName}.` };
            log(`[AUTOPILOT] Изменения сохранены в исходный файл: ${payload.fileName}`, 'success');
        } catch {
            flash = { kind: 'error', text: 'Не удалось сохранить изменения в исходный файл параметров.' };
            log('[AUTOPILOT] Ошибка сохранения исходного файла параметров.', 'error');
        } finally {
            isSavingSource = false;
            render();
        }
    };

    const hide = () => {
        discardDraft();
        overlay.style.display = 'none';
        openButton?.classList.remove('is-active');
        openButton?.setAttribute('aria-expanded', 'false');
        // Фокус возвращается туда, откуда окно открыли (иначе клавиатурный пользователь теряет место).
        (returnFocusTo?.isConnected && returnFocusTo !== document.body ? returnFocusTo : openButton)?.focus({ preventScroll: true });
    };

    const droneSync = createDroneSync({
        getAuthor: authorValue,
        getDialogHost: () => overlay.querySelector('.autopilot-params-modal') as HTMLElement | null,
        setFlash: (next) => { flash = next; },
        render: () => render(),
        onModelChanged: () => {
            discardDraft();
            isSourceDirty = true;
        }
    });

    /** Переход пользователя на другой экран: сообщение от прошлого действия там уже не к месту. */
    const goTo = (next: ParamsView) => {
        view = next;
        flash = null;
        if (next !== 'preview') previewSource = null;
        if (next === 'home' && !isSourceLoaded) void loadSourceIntoModel();
    };

    const startPreview = (source: PreviewSource) => {
        previewSource = source;
        view = 'preview';
        flash = null;
        render();
    };

    const openPreset = (presetId: string) => {
        const preset = findAutopilotPreset(presetId);
        if (preset) startPreview({ kind: 'preset', ...preset });
    };

    const pickWizardOption = (group: string, option: string) => {
        if (!WIZARD_GROUPS.some((item) => item.id === group)) return;
        const id = group as WizardGroupId;
        wizardSelection = { ...wizardSelection, [id]: wizardSelection[id] === option ? undefined : option };
        render();
    };

    const wizardValues = (current: Record<string, number>) => {
        const built = buildWizardProfile(wizardSelection);
        const values = new Map<string, number>();
        if (built) for (const { key, value } of parsePropertiesText(built.text).entries) {
            if (value !== null && Object.hasOwn(current, key)) values.set(key, value);
        }
        for (const [key, value] of manualValues) values.set(key, value);
        return values;
    };

    const stageParameter = (key: string, value: string, input?: HTMLInputElement) => {
        const current = getAutopilotSettingsState().values;
        const definition = findCatalogDefinition(key, activeFilter === 'invalid' ? 'all' : catalog);
        const error = validateAutopilotDraftValue(key, value, definition);
        if (error) wizardErrors.set(key, { value, error });
        else {
            wizardErrors.delete(key);
            const next = Number(value);
            if (!Object.hasOwn(current, key) && next === definition?.defaultValue) manualValues.delete(key);
            else manualValues.set(key, next);
        }
        if (!input) {
            render();
            return;
        }
        const values = wizardValues(current);
        const pendingCount = [...values].filter(([name, next]) => current[name] !== next).length;
        const changedCount = resolveParameterCatalog(catalog, getAutopilotParameterDefinitions()).definitions.filter(({ key, defaultValue }) =>
            isParameterChanged(values.get(key) ?? current[key], defaultValue)).length;
        const changedFilterCount = body?.querySelector('#ap-filter-changed span');
        if (changedFilterCount) changedFilterCount.textContent = String(changedCount);
        const invalidFilter = body?.querySelector<HTMLElement>('#ap-filter-invalid');
        if (invalidFilter) {
            invalidFilter.hidden = !wizardErrors.size && activeFilter !== 'invalid';
            const count = invalidFilter.querySelector('span');
            if (count) count.textContent = String(wizardErrors.size);
        }
        const review = body?.querySelector<HTMLButtonElement>('#autopilot-wizard-review');
        if (review) review.disabled = !!wizardErrors.size || !pendingCount;
        const status = body?.querySelector('#autopilot-wizard-status');
        if (status) status.textContent = wizardErrors.size
            ? `Исправьте ошибки: ${wizardErrors.size}`
            : `Изменений в черновике: ${pendingCount}`;
        const card = input.closest('.autopilot-param');
        if (card) {
            const reset = card.querySelector<HTMLButtonElement>('.autopilot-param__reset');
            const badge = card.querySelector<HTMLElement>('.autopilot-param__badge--changed');
            const changed = isParameterChanged(values.get(key) ?? current[key], Number(reset?.dataset.setValue));
            card.classList.toggle('is-invalid', !!error);
            card.classList.toggle('is-changed', changed);
            if (reset) reset.hidden = !changed;
            if (badge) badge.hidden = !changed;
        }
        const message = card?.querySelector<HTMLElement>('.autopilot-param__error');
        if (message) {
            message.hidden = !error;
            message.textContent = error ?? '';
        }
        input.setAttribute('aria-invalid', String(!!error));
        const adjustment = card?.querySelector<HTMLElement>('.autopilot-param__adjustment');
        if (adjustment) {
            adjustment.innerHTML = error ? '' : renderParameterAdjustment(key, Number(value));
            adjustment.hidden = !adjustment.textContent;
        }
    };

    const wizardPreview = () => {
        if (wizardErrors.size) return;
        const current = getAutopilotSettingsState().values;
        const changes = [...wizardValues(current)].filter(([key, value]) => current[key] !== value);
        for (const [key, value] of changes) {
            const error = validateAutopilotDraftValue(key, String(value), findCatalogDefinition(key, catalog));
            if (error) {
                flash = { kind: 'error', text: `${key}: ${error} Исправьте значение вручную или смените основу.` };
                render();
                return;
            }
        }
        if (changes.length) startPreview({
            kind: 'wizard', title: 'Проверьте изменения', fileName: 'master-settings.properties',
            text: changes.map(([key, value]) => `${key}=${value}`).join('\n')
        });
    };

    const onFileChosen = (fileName: string, text: string) => {
        const { summary, warnings } = buildPreview(text, getAutopilotSettingsState().values);
        if (summary.total === 0 && warnings.length === 0) {
            flash = { kind: 'error', text: `В файле ${fileName} не нашлось ни одного параметра в формате «имя=значение». Выберите профиль .properties.` };
            render();
            return;
        }
        startPreview({ kind: 'file', title: fileName, fileName, text });
    };

    /** Применить просмотренный набор к выбранной цели. */
    const applyPreview = async (target: 'sim' | 'drone') => {
        if (!previewSource) return;
        const source = previewSource;
        if (source.kind === 'wizard' && target !== 'sim') return;
        if (target === 'drone') {
            const { accepted } = inspectAutopilotProperties(source.text);
            if (!accepted.size) return;
            goTo('home');
            await droneSync.writeToDrone(Object.fromEntries(accepted));
            return;
        }
        const result = importAutopilotProperties(source.text, source.fileName, authorValue());
        if (!result.ok) {
            flash = { kind: 'error', text: `«${source.title}» не применился: ${result.errors.slice(0, 2).join(' ')}` };
            render();
            return;
        }
        discardDraft();
        isSourceDirty = true;
        previewSource = null;
        view = source.kind === 'wizard' ? 'done' : 'editor';
        log(`[AUTOPILOT] Применён профиль параметров: ${source.title}`, 'success');
        flash = { kind: 'success', text: `Изменено параметров: ${result.changedKeys.length}.` };
        render();
    };

    /** Чтение с дрона: при успехе сразу показываем прочитанное в редакторе (там его можно скачать). */
    const readFromDrone = async () => {
        await droneSync.readFromDrone();
        if (flash?.kind === 'success') view = 'editor';
        render();
    };

    const render = () => {
        if (!body) return;
        const wizardReview = view === 'preview' && previewSource?.kind === 'wizard';
        const isWizardView = view === 'wizard' || wizardReview || view === 'done';
        const backButton = overlay.querySelector('#autopilot-params-back') as HTMLButtonElement | null;
        if (backButton) {
            backButton.hidden = isWizardView || BACK_TARGET[view] === null || view === 'home';
            backButton.textContent = BACK_LABEL[view];
        }
        const subtitle = overlay.querySelector('#autopilot-params-subtitle') as HTMLElement | null;
        if (subtitle) subtitle.textContent = getAutopilotSettingsState().sourceFileName || 'Учебный профиль';
        const inSimulator = view === 'editor' || isWizardView;
        overlay.querySelector('#autopilot-tab-editor')?.setAttribute('aria-pressed', String(inSimulator));
        overlay.querySelector('#autopilot-tab-profile')?.setAttribute('aria-pressed', String(!inSimulator));

        const keepFocus = captureFocus(body);
        const expandedKeys = new Set(Array.from(body.querySelectorAll<HTMLDetailsElement>('details[data-param-details][open]'), item => item.dataset.paramDetails));
        const previousMain = body.querySelector('.autopilot-editor__main') as HTMLElement | null;
        const previousNav = body.querySelector('.autopilot-editor__nav') as HTMLElement | null;
        const previousMainScrollTop = previousMain?.scrollTop ?? 0;
        const previousNavScrollTop = previousNav?.scrollTop ?? 0;

        const savedState = getAutopilotSettingsState();
        const staged = view === 'editor';
        const values = staged ? wizardValues(savedState.values) : new Map<string, number>();
        const state = staged ? { ...savedState, values: { ...savedState.values, ...Object.fromEntries(values) } } : savedState;
        const pendingCount = [...values].filter(([key, value]) => savedState.values[key] !== value).length;
        const summary = getAutopilotValidationSummary();
        const currentDefinitions = getAutopilotParameterDefinitions();
        const { definitions, sources } = resolveParameterCatalog(staged ? catalog : 'current', currentDefinitions);
        const errorSources = activeFilter === 'invalid' ? resolveParameterCatalog('all', currentDefinitions).sources : sources;
        const currentByKey = new Map(currentDefinitions.map(definition => [definition.key, definition]));
        const filterInput = activeFilter === 'invalid'
            ? [...wizardErrors.keys()].flatMap(key => currentByKey.get(key) ?? findCatalogDefinition(key) ?? [])
            : definitions;
        const normalizedSearch = normalizeSearchText(search);
        const changedCount = definitions.filter((definition) => isParameterChanged(state.values[definition.key], definition.defaultValue)).length;
        const invalidDraftCount = wizardErrors.size;
        const filteredDefinitions = filterDefinitions({
            definitions: filterInput, state, drafts: wizardErrors,
            normalizedSearch: activeFilter === 'invalid' ? '' : normalizedSearch, activeFilter
        });

        if (view === 'preview' && !previewSource) view = 'pick';
        const common = {
            changedCount,
            fileInputId,
            flash,
            isDroneBusy: droneSync.isBusy(),
            isLoadingSource,
            isSavingSource,
            isSourceDirty,
            sourceWritable,
            state,
            summary
        };
        body.innerHTML = renderViewBody({
            view, pickMode, common, previewSource, wizardSelection, flash,
            editor: {
                activeFilter, allDefinitions: definitions, changedCount, drafts: wizardErrors, filteredDefinitions, flash, invalidDraftCount,
                normalizedSearch, search, selectedGroup, state,
                summary: { total: definitions.length, documented: definitions.filter(({ source }) => source !== 'template').length },
                catalog,
                absentSources: new Map([...errorSources].filter(([key]) => !Object.hasOwn(savedState.values, key))),
                wizard: staged ? { pendingCount, basisTitle: buildWizardProfile(wizardSelection)?.title } : null
            }
        });

        const mainSection = body.querySelector('.autopilot-editor__main') as HTMLElement | null;
        if (expandedKeys.size && renderedView === view) {
            body.querySelectorAll<HTMLDetailsElement>('details[data-param-details]').forEach(item => {
                if (expandedKeys.has(item.dataset.paramDetails)) item.open = true;
            });
        }
        const navSection = body.querySelector('.autopilot-editor__nav') as HTMLElement | null;
        if (mainSection) mainSection.scrollTop = previousMainScrollTop;
        if (navSection) navSection.scrollTop = previousNavScrollTop;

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
            getSettingsState: () => state,
            setActiveFilter: (next) => {
                activeFilter = next;
                if (next === 'invalid') { search = ''; selectedGroup = null; }
            },
            setCatalog: (next) => { catalog = next; selectedGroup = null; activeFilter = 'all'; },
            setFlash: (next) => { flash = next; },
            setSearch: (next) => { search = next; },
            setSourceDirty: (next) => { isSourceDirty = next; },
            setView: goTo,
            setGroup: (next) => {
                selectedGroup = next;
                if (activeFilter === 'invalid') activeFilter = 'all';
            },
            setPickMode: (next) => { pickMode = next; },
            openPreset,
            pickWizardOption,
            wizardPreview,
            stageParameter,
            onFileChosen,
            applyPreview,
            cancelPreview: () => { goTo(previewSource?.kind === 'wizard' ? 'editor' : 'pick'); render(); },
            loadSourceIntoModel,
            persistSourceFile,
            readFromDrone,
            writeToDrone: droneSync.writeToDrone
        });
    };

    const isOpen = () => overlay.style.display !== 'none';

    const show = async (parameter?: string) => {
        returnFocusTo = document.activeElement as HTMLElement | null;
        [flash, view, previewSource, selectedGroup, renderedView] = [null, 'editor', null, null, null];
        // Поиск и фильтр прошлого открытия не переносим: иначе в редакторе пусто «по старому запросу».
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
            if (field && overlay.contains(field)) {
                field.focus();
            }
        } else if (!isSourceLoaded) {
            await loadSourceIntoModel(false);
        }
        log('[AUTOPILOT] Открыто окно параметров автопилота.', 'info');
    };

    const goBack = () => {
        const target = view === 'preview' && previewSource?.kind === 'wizard' ? 'editor' : BACK_TARGET[view];
        if (target === null) return false;
        goTo(target);
        render();
        return true;
    };

    overlay.querySelector('#autopilot-params-close')?.addEventListener('click', hide);
    overlay.querySelector('#autopilot-tab-editor')?.addEventListener('click', () => { goTo('editor'); render(); });
    overlay.querySelector('#autopilot-tab-profile')?.addEventListener('click', () => { goTo('home'); render(); });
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
