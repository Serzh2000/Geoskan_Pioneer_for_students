import type { CivilianSex } from './person-appearance.js';
import type { BodyProfile } from './person-model.js';
import { cityPedestrianAssetUrl } from './city-pedestrian-url.js';

export type CityAgeGroup = 'child' | 'teen' | 'adult' | 'elder';
export interface CityPedestrianItem {
    id: string;
    sex: CivilianSex;
    ageGroup: CityAgeGroup;
    age: number;
    height: number;
    build: string;
    wardrobe: string;
    wardrobeStyle?: string;
    season?: string | string[];
    seasons?: string[];
    profession?: string | string[];
    professions?: string[];
    label?: string;
}

export interface CityPeopleCatalog { items: CityPedestrianItem[] }

export interface CityPedestrianSelection {
    sex: CivilianSex;
    profile: BodyProfile;
    identity: string | number;
    season?: string;
    profession?: string;
}

const profiles: Record<BodyProfile, CityAgeGroup> = {
    Child: 'child', Schoolkid: 'child', Teen: 'teen', Adult: 'adult', Elder: 'elder'
};

const ageGroups: readonly CityAgeGroup[] = ['child', 'teen', 'adult', 'elder'];
const grouped = new WeakMap<CityPeopleCatalog, Map<string, CityPedestrianItem[][]>>();

function hash(value: string, seed = 2166136261) {
    let result = seed;
    for (let i = 0; i < value.length; i++) result = Math.imul(result ^ value.charCodeAt(i), 16777619);
    result ^= result >>> 16;
    result = Math.imul(result, 0x7feb352d);
    result ^= result >>> 15;
    return result >>> 0;
}

function groups(catalog: CityPeopleCatalog) {
    let lookup = grouped.get(catalog);
    if (lookup) return lookup;
    const byBuild = new Map<string, Map<string, CityPedestrianItem[]>>();
    for (const item of [...catalog.items].sort((a, b) => a.id.localeCompare(b.id))) {
        const key = item.sex + '/' + item.ageGroup;
        const builds = byBuild.get(key) ?? new Map<string, CityPedestrianItem[]>();
        const people = builds.get(item.build) ?? [];
        people.push(item);
        builds.set(item.build, people);
        byBuild.set(key, builds);
    }
    lookup = new Map(Array.from(byBuild, ([key, builds]) =>
        [key, Array.from(builds.entries()).sort(([a], [b]) => a.localeCompare(b)).map(([, items]) => items)]));
    grouped.set(catalog, lookup);
    return lookup;
}

function matches(value: string | string[] | undefined, target?: string) {
    return !!target && (typeof value === 'string' ? [value] : value ?? [])
        .some(candidate => candidate.toLowerCase() === target.toLowerCase());
}

const professionStyles: Record<string, string[]> = {
    student: ['school'], athlete: ['sports'], courier: ['courier'], worker: ['work', 'construction'],
    security: ['security'], business: ['business']
};

function outfitForProfession(item: CityPedestrianItem, profession?: string) {
    return matches(item.professions ?? item.profession, profession) ||
        (!!profession && !!item.wardrobeStyle && (professionStyles[profession] ?? [profession]).includes(item.wardrobeStyle));
}

/** Keep the body build stable by identity. Season and profession select a compatible outfit within that build. */
export function resolveCityPedestrian(catalog: CityPeopleCatalog, look: CityPedestrianSelection): CityPedestrianItem | undefined {
    const ageGroup = profiles[look.profile], key = look.sex + '/' + ageGroup;
    const builds = groups(catalog).get(key);
    if (!builds?.length) return undefined;
    const seed = hash(key + '/' + look.identity);
    const body = builds[seed % builds.length];
    const profession = body.filter(item => outfitForProfession(item, look.profession));
    const appropriate = profession.length ? profession : body;
    const seasonal = appropriate.filter(item => matches(item.seasons ?? item.season, look.season) ||
        ((look.season === 'spring' || look.season === 'autumn') && matches(item.seasons ?? item.season, 'shoulder')));
    const options = seasonal.length ? seasonal : appropriate;
    return options[hash('wardrobe', seed) % options.length];
}

export const streetPedestrianIdentity = (residentSeed: number, index: number) => 'street/' + residentSeed + '/' + index;
export const trainingPedestrianIdentity = (personSeed: number, index: number) => 'training/' + personSeed + '/' + index;
export function cityPedestrianProfession(activity?: string) {
    if (activity === 'school') return 'student';
    if (activity === 'runner' || activity === 'jog') return 'athlete';
    if (activity === 'parcel') return 'courier';
    if (activity === 'work' || activity === 'tools') return 'worker';
    if (activity === 'security' || activity === 'business') return activity;
    return undefined;
}

export function hasCityPedestrianProfile(catalog: CityPeopleCatalog, look: Pick<CityPedestrianSelection, 'sex' | 'profile'>) {
    return groups(catalog).has(look.sex + '/' + profiles[look.profile]);
}

let catalog: CityPeopleCatalog | undefined, pending: Promise<CityPeopleCatalog> | undefined, retryAfter = 0;
export const currentCityPeopleCatalog = () => catalog;
export const cityPeopleCatalogUnavailable = () => Date.now() < retryAfter;

function validItem(item: CityPedestrianItem) {
    return /^C\d{3}$/.test(item.id) && (item.sex === 'female' || item.sex === 'male') &&
        ageGroups.includes(item.ageGroup) && Number.isFinite(item.age) && Number.isFinite(item.height) &&
        item.height > 0 && typeof item.build === 'string' && typeof item.wardrobe === 'string';
}

export function loadCityPeopleCatalog(): Promise<CityPeopleCatalog> {
    if (catalog) return Promise.resolve(catalog);
    if (pending) return pending;
    if (Date.now() < retryAfter) return Promise.reject(new Error('City pedestrian catalog retry scheduled'));
    pending = fetch(cityPedestrianAssetUrl('catalog.json')).then(async response => {
        if (!response.ok) throw new Error(`City pedestrian catalog HTTP ${response.status}`);
        const data = await response.json() as CityPeopleCatalog;
        if (!Array.isArray(data.items) || !data.items.length || !data.items.every(validItem) ||
                new Set(data.items.map(item => item.id)).size !== data.items.length) {
            throw new Error('Invalid city pedestrian catalog');
        }
        catalog = data;
        return data;
    }).catch(error => {
        retryAfter = Date.now() + 15_000;
        throw error;
    }).finally(() => { pending = undefined; });
    return pending;
}

export function prepareVisibleCityPeople() {
    if (!catalog && !pending && !cityPeopleCatalogUnavailable()) void loadCityPeopleCatalog().catch(() => {});
}
