import { readFileSync } from 'node:fs';
import { buildAutopilotProfile, parameterRules } from '../public/modules/autopilot/parameter-schema.js';
import { describeParameterSupport } from '../public/modules/autopilot/parameter-support.js';
import { canSetDroneAutopilotParameter, getAutopilotRuntimeConfig, getDroneAutopilotParameter } from '../public/modules/autopilot/params-runtime.js';
import { MINI2_AUTOPILOT_PARAMS } from '../public/modules/python/autopilot-params-mini2.js';
import {
    exportAutopilotPropertiesText, getAutopilotSettingsState, importAutopilotProperties
} from '../public/modules/ui/settings/autopilot-params-model.js';
import { DEFAULT_TEMPLATE_PROPERTIES } from '../public/modules/ui/settings/autopilot-params-model/default-template.js';
import { parsePropertiesText } from '../public/modules/ui/settings/autopilot-params-model/properties-parser.js';
import { buildDefinition } from '../public/modules/ui/settings/autopilot-params-model/template.js';
import { AUTOPILOT_PRESETS } from '../public/modules/ui/settings/autopilot-params-ui/presets.js';

const classic = readFileSync(new URL('../pio-classic-newopt-stable-1.6.7178-1.properties', import.meta.url), 'utf8');
const mini2 = Object.entries(MINI2_AUTOPILOT_PARAMS).map(([key, value]) => `${key}=${value}`).join('\n');
const sources = [
    { tag: 'К', text: classic },
    ...AUTOPILOT_PRESETS.map(({ text }) => ({ tag: 'П', text })),
    { tag: 'М', text: mini2 }
].map(({ tag, text }) => ({ tag, entries: parsePropertiesText(text).entries }));
const builtinKeys = parsePropertiesText(DEFAULT_TEMPLATE_PROPERTIES).entries.map(({ key }) => key).sort();
const profileGroups = new Map<string, Set<string>>();
const sampleValues = new Map<string, number>();
for (const { tag, entries } of sources) {
    for (const { key, value } of entries) {
        const groups = profileGroups.get(key) ?? new Set<string>();
        groups.add(tag);
        profileGroups.set(key, groups);
        if (value !== null) sampleValues.set(key, value);
    }
}

const matrix = readFileSync(new URL('../docs/autopilot-params-coverage-matrix.md', import.meta.url), 'utf8');
const tableRows = [...matrix.matchAll(/^\| `([^\x60]+)` \| ([^|]+) \| ([^|]+) \| ([^|]+) \|\r?$/gm)]
    .map(([, key, groups, help, effect]) => ({ key, groups, help, effect }));
const helpLabels = { documentation: 'Geoscan', station: 'Station', template: 'Группа' } as const;
const flightKey = (key: string) => parameterRules.has(key);
const keys = [...profileGroups.keys()].sort();
const coverage = (groupKeys: string[]) => [
    groupKeys.length,
    groupKeys.filter((key) => buildDefinition(key, sampleValues.get(key) ?? 0).source !== 'template').length,
    groupKeys.filter(flightKey).length
];

test('the matrix lists all shipped profile keys, their sources, help, and simulator coverage', () => {
    const sourceKeys = sources.map(({ entries }) => entries.map(({ key }) => key).sort());
    expect(builtinKeys).toEqual(sourceKeys[0]);
    expect(sourceKeys.slice(1, -1)).toEqual(AUTOPILOT_PRESETS.map(() => sourceKeys[1]));
    expect(tableRows.map(({ key }) => key).sort()).toEqual(keys);
    expect([...parameterRules.keys()].filter((key) => !profileGroups.has(key))).toEqual([]);
    for (const { key, effect } of tableRows) {
        const support = describeParameterSupport(key);
        expect({ key, modeled: support.modeled, profileOnly: support.label === 'Только профиль' })
            .toEqual({ key, modeled: flightKey(key), profileOnly: /только профиль/i.test(effect) });
        expect(support.detail.trim()).not.toBe('');
    }
    expect(describeParameterSupport('Unknown_future_setting')).toMatchObject({ modeled: false, label: 'Только профиль' });
    // Keep a navigable link from every supported setting to a named behavioral check.
    for (const { key, effect } of tableRows.filter(row => flightKey(row.key))) {
        const links = [...effect.matchAll(/\]\((\.\.\/tests\/[\w-]+\.test\.ts)\)/g)];
        const checks = links.map(([, path]) => readFileSync(new URL(path, import.meta.url), 'utf8'));
        expect({ key, linked: checks.some(source => source.includes(key)) }).toEqual({ key, linked: true });
    }
    expect(tableRows.map(({ key, groups, help, effect }) => ({
        key, groups, help, affectsSimulator: !/только профиль/i.test(effect)
    }))).toEqual(tableRows.map(({ key }) => ({
        key,
        groups: [...profileGroups.get(key)!].join(', '),
        help: helpLabels[buildDefinition(key, sampleValues.get(key) ?? 0).source],
        affectsSimulator: flightKey(key)
    })));

    const totals = [...matrix.matchAll(/^\| [^|`]+ \| (\d+) \| (\d+) \| (\d+) \|\r?$/gm)]
        .map(([, total, described, effective]) => [Number(total), Number(described), Number(effective)]);
    expect(totals).toEqual([coverage(sourceKeys[0]), coverage(sourceKeys[1]), coverage(sourceKeys.at(-1)!), coverage(keys)]);
});

function configDelta(before: ReturnType<typeof getAutopilotRuntimeConfig>, after: typeof before) {
    return Object.entries(after).flatMap(([group, fields]) => Object.entries(fields)
        .filter(([field, value]) => value !== (before[group as keyof typeof before] as Record<string, number>)[field])
        .map(([field, value]) => [group, field, value]));
}

const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
let savedProfile: string;
beforeAll(() => {
    Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: { setItem: (_key: string, value: string) => { savedProfile = value; } }
    });
});
afterAll(() => {
    if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
});

test.each(keys)('%s follows the matrix when imported through the settings model', (key) => {
    const before = getAutopilotRuntimeConfig();
    const state = getAutopilotSettingsState();
    const rule = parameterRules.get(key);
    const sample = sampleValues.get(key);
    if (sample === undefined) throw new Error(`No numeric sample in any shipped profile for ${key}`);
    const { validation } = buildDefinition(key, sample);
    const choices = validation.allowedValues ?? (rule ? [rule.min, rule.max] : [sample, sample + 1]);
    const testValue = choices.find((value) => value !== state.values[key]
        && (!rule || (value !== getDroneAutopilotParameter('matrix-probe', key) && canSetDroneAutopilotParameter(key, value))));
    if (testValue === undefined) throw new Error(`No distinct valid import value for ${key}`);

    const result = importAutopilotProperties(`${key}=${testValue}`, 'coverage.properties', 'QA');
    expect(result.ok).toBe(true);
    expect(result.state.values[key]).toBe(testValue);
    expect(JSON.parse(savedProfile).values[key]).toBe(testValue);
    const expected = buildAutopilotProfile({ ...state.values, [key]: testValue });
    const changes = configDelta(before, getAutopilotRuntimeConfig());
    expect(changes).toEqual(configDelta(before, expected.config));
    expect(changes).toHaveLength(rule ? 1 : 0);
    expect(getDroneAutopilotParameter('matrix-probe', key)).toBe(rule ? testValue : undefined);
    expect(parsePropertiesText(exportAutopilotPropertiesText()).entries.find((entry) => entry.key === key)?.value).toBe(testValue);
});
