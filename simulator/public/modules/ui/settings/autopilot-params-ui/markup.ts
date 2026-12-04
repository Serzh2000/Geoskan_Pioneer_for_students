import type { AutopilotParameterDefinition, AutopilotSettingsState } from '../autopilot-params-model.js';
import { FALLBACK_SECTION, GROUP_LABELS, getKnownGroups, SECTION_META, SECTION_ORDER } from './config.js';
import { escapeHtml } from './helpers.js';
import { parameterRules } from '../../../autopilot/parameter-schema.js';
import { flightParameters, FLIGHT_GROUP } from './flight-parameters.js';
import { renderParam } from './param-markup.js';
import { flashBlock } from './home-markup.js';
import { PARAMETER_CATALOGS, type ParameterCatalog } from './catalog.js';
import type { DraftState, FilterMode, FlashMessage } from './types.js';

export type NavSection = { title: string; groups: string[] };

/** Разделы с их группами в порядке интерфейса. Группы, которых нет в SECTION_META (профиль новее интерфейса), идут в служебный раздел. */
export function listNavSections(definitions: AutopilotParameterDefinition[]): NavSection[] {
    const known = getKnownGroups();
    const present = new Set(definitions.map((definition) => definition.group));
    const unknown = [...present].filter((group) => !known.has(group)).sort();
    return SECTION_ORDER.map((key) => ({
        title: SECTION_META[key].title,
        groups: [...SECTION_META[key].groups, ...(key === FALLBACK_SECTION ? unknown : [])].filter((group) => present.has(group))
    })).filter((section) => section.groups.length > 0);
}

function renderNav(params: { all: AutopilotParameterDefinition[]; shown: AutopilotParameterDefinition[]; selected: string | null; searching: boolean }) {
    const countIn = (list: AutopilotParameterDefinition[], group: string) => list.filter((definition) => definition.group === group).length;
    const sections = listNavSections(params.all).map((section) => `
        <div class="autopilot-nav__section">
            <div class="autopilot-nav__section-title">${escapeHtml(section.title)}</div>
            ${section.groups.map((group) => {
                const shown = countIn(params.shown, group);
                const active = !params.searching && params.selected === group;
                return `<button type="button" id="ap-group-${escapeHtml(group)}" class="autopilot-nav__item${active ? ' is-active' : ''}${shown === 0 ? ' is-empty' : ''}" data-nav="${escapeHtml(group)}"${active ? ' aria-current="true"' : ''}>
                    <span class="autopilot-nav__name">${escapeHtml(GROUP_LABELS[group] ?? group)}</span><span class="autopilot-nav__count">${shown}</span>
                </button>`;
            }).join('')}
        </div>`).join('');
    const allActive = !params.searching && params.selected === null;
    const flightActive = !params.searching && params.selected === FLIGHT_GROUP;
    const flightCount = params.shown.filter(({ key }) => flightParameters.has(key)).length;
    const select = `
        <label class="autopilot-navselect">
            <span>Группа</span>
            <select id="autopilot-nav-select">
                <option value=""${allActive ? ' selected' : ''}>Все параметры (${params.shown.length})</option>
                <option value="${FLIGHT_GROUP}"${flightActive ? ' selected' : ''}>Основные параметры (${flightCount})</option>
                ${listNavSections(params.all).map((section) => `<optgroup label="${escapeHtml(section.title)}">${section.groups.map((group) => `<option value="${escapeHtml(group)}"${!params.searching && params.selected === group ? ' selected' : ''}>${escapeHtml(GROUP_LABELS[group] ?? group)} (${countIn(params.shown, group)})</option>`).join('')}</optgroup>`).join('')}
            </select>
        </label>`;
    return `
        ${select}
        <nav class="autopilot-nav" aria-label="Группы параметров">
            <button type="button" id="ap-group-all" class="autopilot-nav__item autopilot-nav__item--all${allActive ? ' is-active' : ''}" data-nav=""${allActive ? ' aria-current="true"' : ''}>
                <span class="autopilot-nav__name">Все параметры</span><span class="autopilot-nav__count">${params.shown.length}</span>
            </button>
            <button type="button" id="ap-group-featured" class="autopilot-nav__item${flightActive ? ' is-active' : ''}" data-nav="${FLIGHT_GROUP}"${flightActive ? ' aria-current="true"' : ''}>
                <span class="autopilot-nav__name">Основные параметры</span><span class="autopilot-nav__count">${flightCount}</span>
            </button>
            ${sections}
        </nav>`;
}

function renderList(params: {
    shown: AutopilotParameterDefinition[];
    selected: string | null;
    searching: boolean;
    drafts: Map<string, DraftState>;
    state: AutopilotSettingsState;
    absentSources: ReadonlyMap<string, string>;
}) {
    const inGroup = selectDefinitions(params.shown, params.searching ? null : params.selected);
    const card = (definition: AutopilotParameterDefinition) => renderParam(definition, params);
    if (!inGroup.length) {
        return `<div class="autopilot-empty-state">Здесь нет параметров по текущему поиску и фильтру.${params.selected !== null && !params.searching ? ' <button type="button" class="autopilot-action-btn autopilot-action-btn--ghost" data-nav="">Показать во всех группах</button>' : ''}</div>`;
    }
    if (params.searching || params.selected === null) {
        // Несколько групп подряд: заголовок группы перед её параметрами.
        const groups = listNavSections(inGroup).flatMap(section => section.groups);
        return groups.map((group) => `
            <section class="autopilot-list-group">
                <h4 class="autopilot-list-group__title">${escapeHtml(GROUP_LABELS[group] ?? group)}${GROUP_LABELS[group] ? ` <span>${escapeHtml(group)}</span>` : ''}</h4>
                ${inGroup.filter((definition) => definition.group === group).map(card).join('')}
            </section>`).join('');
    }
    return inGroup.map(card).join('');
}

function selectDefinitions(definitions: AutopilotParameterDefinition[], group: string | null) {
    const featured = [...flightParameters.keys()].flatMap(key => definitions.find(item => item.key === key) ?? []);
    if (group === FLIGHT_GROUP) return featured;
    const sorted = [...featured, ...definitions.filter(({ key }) => !flightParameters.has(key))];
    return group === null ? sorted : sorted.filter(definition => definition.group === group);
}

export function renderAutopilotParamsBody(params: {
    activeFilter: FilterMode;
    allDefinitions: AutopilotParameterDefinition[];
    changedCount: number;
    drafts: Map<string, DraftState>;
    filteredDefinitions: AutopilotParameterDefinition[];
    flash: FlashMessage | null;
    invalidDraftCount: number;
    normalizedSearch: string;
    search: string;
    selectedGroup: string | null;
    state: AutopilotSettingsState;
    summary: { total: number; documented: number };
    catalog: ParameterCatalog;
    absentSources: ReadonlyMap<string, string>;
    wizard?: { pendingCount: number; basisTitle?: string } | null;
}) {
    const invalid = params.activeFilter === 'invalid';
    const searching = invalid || Boolean(params.normalizedSearch);
    const heading = searching ? 'Результаты поиска' : params.selectedGroup === null ? 'Все параметры'
        : params.selectedGroup === FLIGHT_GROUP ? 'Основные параметры' : GROUP_LABELS[params.selectedGroup] ?? params.selectedGroup;
    const shownInView = selectDefinitions(params.filteredDefinitions, searching ? null : params.selectedGroup).length;
    const chip = (filter: FilterMode, label: string, count: number, hidden = false) =>
        `<button type="button" id="ap-filter-${filter}" class="autopilot-filter-chip ${params.activeFilter === filter ? 'is-active' : ''}" data-filter="${filter}" aria-pressed="${params.activeFilter === filter}"${hidden ? ' hidden' : ''}>${label} <span>${count}</span></button>`;
    return `
        <div class="autopilot-editor">
            <aside class="autopilot-editor__nav">
                ${renderNav({ all: params.allDefinitions, shown: params.filteredDefinitions, selected: params.selectedGroup, searching })}
            </aside>
            <section class="autopilot-editor__main">
                <header class="autopilot-editor__heading">
                    <h3 tabindex="-1" data-view-heading>${invalid ? 'Исправьте значения' : params.wizard ? 'Мастер настройки автопилота' : escapeHtml(heading)} <span class="autopilot-editor__count">${shownInView}</span></h3>
                    <p>${params.wizard ? 'Профиль симулятора. Выберите основу или задайте значения вручную в любой группе.' : 'Изменения вступят в силу при следующем запуске программы.'}</p>
                </header>
                <div class="autopilot-editor__top">
                    ${params.wizard ? `<label class="autopilot-param-catalog">
                        <span>Каталог параметров</span>
                        <select id="autopilot-param-catalog">${PARAMETER_CATALOGS.map(({ id, title }) =>
                            `<option value="${id}"${id === params.catalog ? ' selected' : ''}>${escapeHtml(title)}</option>`).join('')}</select>
                    </label>` : ''}
                    ${invalid ? '' : `<label class="autopilot-search">
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
                        <input id="autopilot-search-input" type="search" value="${escapeHtml(params.search)}" placeholder="Название, ключ или значение" aria-label="Поиск параметра" autocomplete="off" spellcheck="false">
                        ${params.search ? '<button type="button" class="autopilot-search__clear" data-action="clear-search" aria-label="Очистить поиск">&times;</button>' : ''}
                    </label>`}
                    <div class="autopilot-seg" role="group" aria-label="Какие параметры показывать">
                        ${chip('all', 'Все', params.summary.total)}
                        ${chip('simulated', 'В симуляторе', params.allDefinitions.filter(({ key }) => parameterRules.has(key)).length)}
                        ${chip('documented', 'С описанием', params.summary.documented)}
                        ${chip('changed', 'Изменённые', params.changedCount)}
                        ${chip('invalid', 'С ошибками', params.invalidDraftCount, !params.invalidDraftCount && params.activeFilter !== 'invalid')}
                    </div>
                </div>
                ${flashBlock(params.flash)}
                <div class="autopilot-list-labels" aria-hidden="true"><span>Параметр</span><span>Значение</span></div>
                <div class="autopilot-params-list">${renderList({ shown: params.filteredDefinitions, selected: params.selectedGroup, searching, drafts: params.drafts, state: params.state, absentSources: params.absentSources })}</div>
            </section>
        </div>
        ${params.wizard ? `<div class="autopilot-wizard__toolbar">
            <div><strong>${params.wizard.basisTitle ? escapeHtml(params.wizard.basisTitle.replace('Мастер настройки: ', '')) : 'Текущий профиль'}</strong>
            <p id="autopilot-wizard-status" aria-live="polite">${params.invalidDraftCount ? `Исправьте ошибки: ${params.invalidDraftCount}` : `Изменений в черновике: ${params.wizard.pendingCount}`}</p></div>
            <button type="button" id="autopilot-wizard-basis" class="autopilot-action-btn autopilot-action-btn--ghost" data-action="open-wizard">Выбрать основу</button>
            <button type="button" id="autopilot-wizard-review" class="autopilot-action-btn" data-action="wizard-preview"${params.invalidDraftCount || !params.wizard.pendingCount ? ' disabled' : ''}>Проверить изменения</button>
        </div>` : ''}
    `;
}
