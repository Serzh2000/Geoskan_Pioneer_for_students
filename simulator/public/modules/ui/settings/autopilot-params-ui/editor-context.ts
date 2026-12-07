import { normalizeSearchText } from '../../../shared/search-text.js';
import {
    getAutopilotParameterDefinitions,
    getAutopilotSettingsState,
    getAutopilotValidationSummary
} from '../autopilot-params-model.js';
import type { Common } from './card.js';
import { resolveParameterCatalog, type ParameterCatalog } from './catalog.js';
import { filterDefinitions } from './filter.js';
import { isParameterChanged } from './helpers.js';
import type { renderAutopilotParamsBody } from './markup.js';
import type { DraftState, FilterMode, FlashMessage } from './types.js';

type Editor = Parameters<typeof renderAutopilotParamsBody>[0];

export type EditorQuery = {
    search: string;
    activeFilter: FilterMode;
    catalog: ParameterCatalog;
    selectedGroup: string | null;
    drafts: Map<string, DraftState>;
    flash: FlashMessage | null;
};

/** Данные списка параметров: каталог, поиск, фильтры и отметки «изменён» относительно значений каталога. */
export function editorContext(query: EditorQuery): Editor {
    const state = getAutopilotSettingsState();
    const currentDefinitions = getAutopilotParameterDefinitions();
    const { definitions, sources } = resolveParameterCatalog(query.catalog, currentDefinitions);
    const all = resolveParameterCatalog('all', currentDefinitions);
    const errorSources = query.activeFilter === 'invalid' ? all.sources : sources;
    // Фильтр «с ошибками» показывает поля с ошибкой из любого каталога, даже если его уже закрыли.
    const currentByKey = new Map(currentDefinitions.map((definition) => [definition.key, definition]));
    const listed = query.activeFilter === 'invalid'
        ? [...query.drafts.keys()].flatMap((key) => currentByKey.get(key) ?? all.definitions.find((definition) => definition.key === key) ?? [])
        : definitions;
    const normalizedSearch = normalizeSearchText(query.search);
    return {
        activeFilter: query.activeFilter,
        allDefinitions: definitions,
        changedCount: definitions.filter(({ key, defaultValue }) => isParameterChanged(state.values[key], defaultValue)).length,
        drafts: query.drafts,
        filteredDefinitions: filterDefinitions({
            definitions: listed, state, drafts: query.drafts,
            normalizedSearch: query.activeFilter === 'invalid' ? '' : normalizedSearch, activeFilter: query.activeFilter
        }),
        flash: query.flash,
        invalidDraftCount: query.drafts.size,
        normalizedSearch,
        search: query.search,
        selectedGroup: query.selectedGroup,
        state,
        summary: { total: definitions.length, documented: definitions.filter(({ source }) => source !== 'template').length },
        catalog: query.catalog,
        absentSources: new Map([...errorSources].filter(([key]) => !Object.hasOwn(state.values, key)))
    };
}

/** Сведения о профиле симулятора для экранов разделов: сколько параметров и сколько изменено. */
export function commonContext(extra: Omit<Common, 'changedCount' | 'state' | 'summary'>): Common {
    const state = getAutopilotSettingsState();
    const { definitions } = resolveParameterCatalog('current', getAutopilotParameterDefinitions());
    return {
        ...extra,
        changedCount: definitions.filter(({ key, defaultValue }) => isParameterChanged(state.values[key], defaultValue)).length,
        state,
        summary: getAutopilotValidationSummary()
    };
}
