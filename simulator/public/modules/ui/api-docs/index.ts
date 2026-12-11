/**
 * Модуль рендеринга справочника API.
 * Формирует структурированный каталог методов, поддерживает поиск по API
 * и подключает раскрывающиеся 3D-визуализации для методов автопилота.
 */
import { apiDocs, pythonApiDocs } from '../../docs/api-docs.js';
import type { ApiDoc } from '../../docs/api-docs-types.js';
import { pythonSdk2ApiDocs } from '../../docs/python-sdk2-api-docs.js';
import { pythonRos2ApiDocs } from '../../docs/python-ros2-api-docs.js';
import { pythonSwarmApiDocs } from '../../docs/python-swarm-api-docs.js';
import { pythonRknnApiDocs } from '../../docs/python-rknn-api-docs.js';
import { bricksBlocksApiDocs } from '../../docs/bricks-blocks-docs.js';
import { currentDroneId, currentScriptLanguage, drones } from '../../core/state.js';
import { droneSdk, type PythonSdkId } from '../../core/drone-models.js';
import { ApiMethodPreview } from './preview/index.js';
import {
    buildSections,
    getPreviewScenario,
    type ApiCategoryId,
    type ApiEntryView,
    type ApiSection,
    type ScriptLanguage
} from './sections.js';

const uiState: {
    language: ScriptLanguage;
    sdk: PythonSdkId | null;
    query: string;
    category: ApiCategoryId | 'all';
    listAll: boolean;
    expanded: Set<string>;
    docs: Record<string, ApiDoc>;
    preview: { entry: HTMLDetailsElement; component: ApiMethodPreview | null } | null;
} = {
    language: 'lua',
    sdk: null,
    query: '',
    category: 'all',
    listAll: false,
    expanded: new Set(),
    docs: apiDocs,
    preview: null
};

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function highlightApiCode(value: string): string {
    const escapedValue = escapeHtml(value);
    const accentTokens = [
        'nil',
        'vector2',
        'vector3',
        'string',
        'number',
        'boolean',
        'bool',
        'table',
        'function',
        'true',
        'false',
        'None'
    ];
    const accentPattern = new RegExp(`\\b(${accentTokens.join('|')})\\b`, 'g');

    return escapedValue.replace(accentPattern, '<span class="api-code-token api-code-token--accent">$1</span>');
}

function formatDescription(value: string): string {
    return escapeHtml(value).replace(/`([^`]+)`/gu, '<code>$1</code>');
}

function renderToolbar(): string {
    return `
        <div class="api-toolbar">
            <div class="api-search">
                <svg class="api-search__icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
                    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <circle cx="10" cy="10" r="7" />
                    <path d="M21 21l-6 -6" />
                </svg>
                <input
                    id="api-docs-search"
                    class="api-search__input"
                    type="text"
                    placeholder="Функция, команда или задача"
                    autocomplete="off"
                    spellcheck="false"
                    aria-label="Поиск по API"
                />
                <button type="button" class="api-search-clear" data-clear-search aria-label="Очистить поиск" title="Очистить поиск" hidden>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
                </button>
            </div>
            <div class="api-filter-row">
                <div class="api-context" data-api-context></div>
                <select id="api-category-select" aria-label="Раздел справочника API" hidden></select>
            </div>
            <div class="api-announcement" role="status" data-api-results-status></div>
        </div>
        <div class="api-results" role="region" aria-label="Результаты справочника" tabindex="0"></div>
        <div class="api-announcement" role="status" data-api-copy-status></div>
    `;
}

function renderFact(label: string, value: string): string {
    return `
        <div class="api-fact">
            <dt class="api-fact__label">${label}</dt>
            <dd class="api-fact__value">${value}</dd>
        </div>
    `;
}

function renderEntryBody(entry: Pick<ApiEntryView, 'name' | 'doc' | 'previewScenario'>): string {
    const facts = [
        entry.doc.params ? renderFact('Аргументы', highlightApiCode(entry.doc.params)) : '',
        entry.doc.returns ? renderFact('Возвращает', highlightApiCode(entry.doc.returns)) : ''
    ].join('');

    return `
        ${entry.doc.syntax
            ? `<div class="api-code">
                   <div class="api-code__label">Синтаксис</div>
                   <code class="api-code__text">${highlightApiCode(entry.doc.syntax)}</code>
               </div>`
            : ''}
        ${facts ? `<dl class="api-facts">${facts}</dl>` : ''}
        ${entry.doc.example
            ? `<div class="api-code">
                   <div class="api-code__label">
                       Пример
                       <button type="button" class="api-copy btn-secondary btn--sm" data-copy="${escapeHtml(entry.doc.example)}" aria-label="Копировать пример">Копировать</button>
                   </div>
                   <code class="api-code__text">${highlightApiCode(entry.doc.example)}</code>
               </div>`
            : ''}
        ${entry.previewScenario
            ? `<button type="button" class="api-preview-toggle btn-secondary btn--sm"
                   data-preview-toggle aria-expanded="false" aria-controls="api-preview-${encodeURIComponent(entry.name)}">Показать 3D-анимацию</button>
               <div id="api-preview-${encodeURIComponent(entry.name)}" data-preview-slot hidden></div>`
            : ''}
    `;
}

// Visible without expanding the entry: is this something the script sends
// to the autopilot (a command), or something the autopilot sends back into
// callback(event)? The two look alike (both are Ev.*) and are easy to mix up.
function renderDirectionTag(direction: ApiEntryView['doc']['direction']): string {
    if (direction === 'to-autopilot') {
        return '<span class="api-tag" title="Скрипт отправляет команду автопилоту">Команда</span>';
    }
    if (direction === 'from-autopilot') {
        return '<span class="api-tag" title="Автопилот присылает событие в callback(event)">Событие</span>';
    }
    return '';
}

function renderEntry(entry: ApiEntryView): string {
    const isExpanded = uiState.expanded.has(entry.name);
    const direction = renderDirectionTag(entry.doc.direction);
    const id = encodeURIComponent(entry.name);

    return `
        <details class="api-entry ${isExpanded ? 'is-expanded' : ''}" data-api-entry="${escapeHtml(entry.name)}" ${isExpanded ? 'open' : ''}>
            <summary class="api-entry__head" aria-labelledby="api-name-${id}" aria-describedby="api-description-${id}">
                <span id="api-name-${id}" class="api-name">${escapeHtml(entry.name)}</span>
                ${direction}
                <span id="api-description-${id}" class="api-entry__desc">${formatDescription(entry.doc.desc || 'Описание пока не добавлено.')}</span>
                <svg class="api-entry__chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                    stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M6 9l6 6l6 -6" />
                </svg>
            </summary>
            <div class="api-entry__body">${isExpanded ? renderEntryBody(entry) : ''}</div>
        </details>
    `;
}

function renderPreviewShell(): string {
    return `
        <div class="api-preview" data-api-preview-root>
            <div class="api-preview__stage" data-api-preview-stage>
                <div class="api-preview__legend">
                    <span class="api-preview__legend-item"><span class="api-preview__swatch api-preview__swatch--start"></span>Старт</span>
                    <span class="api-preview__legend-item"><span class="api-preview__swatch api-preview__swatch--route"></span>Траектория</span>
                    <span class="api-preview__legend-item"><span class="api-preview__swatch api-preview__swatch--target"></span>Цель</span>
                </div>
                <div class="api-preview__phase" data-api-preview-phase>Подготовка...</div>
            </div>
            <div class="api-preview__meta">
                <div class="api-preview__status" data-api-preview-status>Подготовка сцены...</div>
                <div class="api-preview__hint" data-api-preview-hint></div>
            </div>
        </div>
    `;
}

const forwardIcon = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';

function renderSectionIndex(sections: ApiSection[]): string {
    return `
        <div class="api-results-heading">
            <h3 class="api-results-title" tabindex="-1">Разделы</h3>
            <button type="button" class="api-text-button" data-browse-all>Все записи</button>
        </div>
        <ul class="api-section-index">
            ${sections.map(section => `
                <li>
                    <button type="button" class="api-section-link" data-browse-section="${section.id}">
                        <span class="api-section-link__title">${section.title}</span>
                        <span class="api-section-link__description">${formatDescription(section.description)}</span>
                        ${forwardIcon}
                    </button>
                </li>
            `).join('')}
        </ul>
    `;
}

function renderSections(sections: ApiSection[], count: number): string {
    if (sections.length === 0) {
        const filtered = uiState.category !== 'all';
        return `
            <div class="api-empty-state">
                <strong>Ничего не найдено</strong>
                <p>${filtered ? 'Попробуйте поискать во всех разделах.' : 'Проверьте написание или попробуйте более короткий запрос.'}</p>
                ${filtered ? '<button type="button" class="btn-secondary" data-search-all>Искать во всех разделах</button>' : ''}
            </div>
        `;
    }

    const heading = uiState.query.trim()
        ? `<p class="api-result-summary">Найдено: ${count}</p>`
        : `<div class="api-results-heading">
                <button type="button" class="api-text-button api-back-button" data-browse-index>${forwardIcon}К разделам</button>
            </div>`;
    return heading + sections.map((section) => `
        <section class="api-category">
            <h3 class="api-category-title${uiState.category === section.id ? ' api-category-title--selected' : ''}" tabindex="-1">${section.title}</h3>
            ${uiState.category === section.id ? `<p class="api-category-description">${formatDescription(section.description)}</p>` : ''}
            ${section.entries.map(renderEntry).join('')}
        </section>
    `).join('');
}

function closeApiDocsPreview(): void {
    const preview = uiState.preview;
    if (!preview) return;
    preview.component?.destroy();
    const slot = preview.entry.querySelector<HTMLElement>('[data-preview-slot]')!;
    const button = preview.entry.querySelector<HTMLButtonElement>('[data-preview-toggle]')!;
    slot.replaceChildren();
    slot.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    button.textContent = 'Показать 3D-анимацию';
    uiState.preview = null;
}

function togglePreview(button: HTMLButtonElement): void {
    const entry = button.closest<HTMLDetailsElement>('.api-entry')!;
    const wasOpen = uiState.preview?.entry === entry;
    closeApiDocsPreview();
    if (wasOpen) return;
    const scenario = getPreviewScenario(entry.dataset.apiEntry!);
    if (!scenario) return;

    const slot = entry.querySelector<HTMLElement>('[data-preview-slot]')!;
    slot.innerHTML = renderPreviewShell();
    slot.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    button.textContent = 'Скрыть 3D-анимацию';
    try {
        uiState.preview = { entry, component: new ApiMethodPreview(slot.firstElementChild as HTMLElement, scenario) };
    } catch {
        slot.innerHTML = '<p class="api-preview-error" role="status">Не удалось запустить 3D-анимацию. Синтаксис и пример доступны выше.</p>';
        uiState.preview = { entry, component: null };
    }
}

async function copyExample(button: HTMLButtonElement, status: HTMLElement): Promise<void> {
    try {
        await navigator.clipboard.writeText(button.dataset.copy!);
        button.textContent = 'Скопировано';
        status.textContent = 'Пример скопирован';
    } catch {
        button.textContent = 'Не удалось';
        status.textContent = 'Не удалось скопировать пример. Выделите и скопируйте код вручную.';
    }
    window.setTimeout(() => {
        button.textContent = 'Копировать';
    }, 1600);
}

function renderResults(container: HTMLElement): void {
    const results = container.querySelector<HTMLElement>('.api-results')!;
    const status = container.querySelector<HTMLElement>('[data-api-results-status]')!;
    const category = container.querySelector<HTMLSelectElement>('#api-category-select')!;
    const clear = container.querySelector<HTMLButtonElement>('[data-clear-search]')!;
    const sections = buildSections(uiState.docs, uiState.language, uiState.query);
    const visibleSections = uiState.category === 'all'
        ? sections
        : sections.filter(section => section.id === uiState.category);
    const count = visibleSections.reduce((total, section) => total + section.entries.length, 0);
    const searching = Boolean(uiState.query.trim());
    const showIndex = !searching && uiState.category === 'all' && !uiState.listAll;
    category.hidden = showIndex;
    clear.hidden = !uiState.query;
    status.textContent = searching ? `Найдено: ${count}` : '';
    closeApiDocsPreview();
    results.innerHTML = showIndex ? renderSectionIndex(visibleSections) : renderSections(visibleSections, count);
    results.scrollTop = 0;
}

function attachInteractions(container: HTMLElement): void {
    const search = container.querySelector<HTMLInputElement>('#api-docs-search')!;
    const category = container.querySelector<HTMLSelectElement>('#api-category-select')!;
    const copyStatus = container.querySelector<HTMLElement>('[data-api-copy-status]')!;
    search.addEventListener('input', () => {
        uiState.query = search.value;
        renderResults(container);
    });
    search.addEventListener('keydown', event => {
        if (event.key !== 'Enter' || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || !search.value.trim()) return;
        const first = container.querySelector<HTMLDetailsElement>('.api-entry');
        if (!first) return;
        event.preventDefault();
        first.open = true;
        first.querySelector<HTMLElement>('summary')?.focus();
    });
    category.addEventListener('change', () => {
        uiState.category = category.value as typeof uiState.category;
        uiState.listAll = uiState.category === 'all' && !uiState.query.trim();
        renderResults(container);
    });
    container.addEventListener('toggle', event => {
        const entry = event.target as HTMLDetailsElement;
        const key = entry.dataset.apiEntry;
        if (!key) return;
        const body = entry.querySelector<HTMLElement>('.api-entry__body')!;
        entry.classList.toggle('is-expanded', entry.open);
        if (entry.open) {
            uiState.expanded.add(key);
            if (!body.childElementCount) {
                body.innerHTML = renderEntryBody({
                    name: key,
                    doc: uiState.docs[key],
                    previewScenario: getPreviewScenario(key)
                });
            }
        } else {
            uiState.expanded.delete(key);
            if (uiState.preview?.entry === entry) closeApiDocsPreview();
        }
    }, true);
    container.addEventListener('click', event => {
        const button = (event.target as Element).closest<HTMLButtonElement>('button');
        if (!button) return;
        if (button.hasAttribute('data-clear-search')) {
            search.focus({ preventScroll: true });
            search.value = uiState.query = '';
            renderResults(container);
        } else if (button.hasAttribute('data-search-all')) {
            category.value = uiState.category = 'all';
            category.focus({ preventScroll: true });
            renderResults(container);
        } else if (button.hasAttribute('data-browse-section') || button.hasAttribute('data-browse-all')) {
            uiState.category = (button.dataset.browseSection as ApiCategoryId | undefined) ?? 'all';
            uiState.listAll = button.hasAttribute('data-browse-all');
            category.value = uiState.category;
            renderResults(container);
            container.querySelector<HTMLElement>('.api-category-title')?.focus();
        } else if (button.hasAttribute('data-browse-index')) {
            const previous = uiState.category;
            uiState.listAll = false;
            category.value = uiState.category = 'all';
            renderResults(container);
            const restore = previous === 'all' ? '[data-browse-all]' : `[data-browse-section="${previous}"]`;
            container.querySelector<HTMLElement>(restore)?.focus();
        } else if (button.hasAttribute('data-copy')) {
            void copyExample(button, copyStatus);
        } else if (button.hasAttribute('data-preview-toggle')) {
            togglePreview(button);
        }
    });
}

export function renderApiDocs(
    language: ScriptLanguage = 'lua',
    options: { entry?: string; sdk?: PythonSdkId } = {}
) {
    const container = document.getElementById('api-docs');
    if (!container) return;

    const sdk = language === 'python' ? options.sdk ?? droneSdk(drones[currentDroneId]) : null;
    const contextChanged = uiState.language !== language || uiState.sdk !== sdk;
    const needsMount = !container.querySelector('.api-toolbar');
    if (needsMount) {
        container.innerHTML = renderToolbar();
        attachInteractions(container);
        const panel = document.getElementById('editor-docs');
        panel?.addEventListener('editor-docs:closed', closeApiDocsPreview);
        panel?.addEventListener('editor-docs:opened', () => renderApiDocs(currentScriptLanguage));
    }
    if (!contextChanged && !needsMount && !options.entry) return;

    if (contextChanged) {
        uiState.language = language;
        uiState.sdk = sdk;
        uiState.docs = sdk === 'pioneer_sdk2'
            ? { ...pythonSdk2ApiDocs, ...pythonRos2ApiDocs, ...pythonSwarmApiDocs, ...pythonRknnApiDocs, ...bricksBlocksApiDocs }
            : sdk ? pythonApiDocs : apiDocs;
        uiState.query = '';
        uiState.category = 'all';
        uiState.listAll = false;
        uiState.expanded.clear();
    }
    if (options.entry) {
        uiState.query = options.entry;
        uiState.category = 'all';
        uiState.listAll = false;
        uiState.expanded = new Set([options.entry]);
    }

    const context = container.querySelector<HTMLElement>('[data-api-context]')!;
    const category = container.querySelector<HTMLSelectElement>('#api-category-select')!;
    const search = container.querySelector<HTMLInputElement>('#api-docs-search')!;
    if (contextChanged || needsMount) {
        context.innerHTML = sdk ? `Python · ${sdk === 'pioneer_sdk2' ? 'SDK2' : 'SDK1'} <code>${sdk}</code>` : 'Lua';
        const sections = buildSections(uiState.docs, language, '');
        category.innerHTML = '<option value="all">Все разделы</option>' + sections
            .map(section => `<option value="${section.id}">${escapeHtml(section.title)}</option>`).join('');
    }
    category.value = uiState.category;
    search.value = uiState.query;
    renderResults(container);
}
