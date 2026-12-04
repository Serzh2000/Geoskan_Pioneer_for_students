import { parameterRules } from '../../../autopilot/parameter-schema.js';
import { MINI2_AUTOPILOT_PARAMS } from '../../../python/autopilot-params-mini2.js';
import { DEFAULT_TEMPLATE_PROPERTIES } from '../autopilot-params-model/default-template.js';
import { buildDefinition, buildDefinitions } from '../autopilot-params-model/template.js';
import type { AutopilotParameterDefinition } from '../autopilot-params-model.js';
import { AUTOPILOT_PRESETS } from './presets.js';

export type ParameterCatalog = 'current' | 'basic' | 'mini2' | 'all';
type CatalogEntry = { definition: AutopilotParameterDefinition; source: string };

function catalogEntry(definition: AutopilotParameterDefinition, source: string): CatalogEntry {
    const rule = parameterRules.get(definition.key);
    return rule
        ? { definition: { ...definition, defaultValue: rule.initial }, source: 'Значение модели симулятора' }
        : { definition, source };
}

const basic = new Map<string, CatalogEntry>();
for (const { text, title } of [{ text: DEFAULT_TEMPLATE_PROPERTIES, title: 'Учебный профиль Базового' }, ...AUTOPILOT_PRESETS]) {
    for (const definition of buildDefinitions(text)) {
        if (!basic.has(definition.key)) basic.set(definition.key, catalogEntry(definition, title));
    }
}

const mini2 = new Map(Object.entries(MINI2_AUTOPILOT_PARAMS).map(([key, value]) =>
    [key, catalogEntry(buildDefinition(key, value), 'Словарь параметров Мини 2')] as const));
const all = new Map([...mini2, ...basic]);

export const PARAMETER_CATALOGS: ReadonlyArray<{ id: ParameterCatalog; title: string }> = [
    { id: 'current', title: 'Текущий профиль' },
    { id: 'basic', title: 'Пионер Базовый и архивные наборы' },
    { id: 'mini2', title: 'Пионер Мини 2' },
    { id: 'all', title: `Все параметры (${all.size})` }
];

export const findCatalogDefinition = (key: string, catalog: ParameterCatalog = 'all') =>
    (catalog === 'mini2' ? mini2 : catalog === 'basic' ? basic : all).get(key)?.definition ?? all.get(key)?.definition;

export function resolveParameterCatalog(catalog: ParameterCatalog, current: AutopilotParameterDefinition[]) {
    const entries = catalog === 'basic' ? basic : catalog === 'mini2' ? mini2 : all;
    const currentByKey = new Map(current.map(definition => [definition.key, definition]));
    return {
        definitions: catalog === 'current' ? current : [...entries].map(([key, entry]) => currentByKey.get(key) ?? entry.definition),
        sources: catalog === 'current' ? new Map<string, string>() : new Map([...entries].map(([key, entry]) => [key, entry.source]))
    };
}
