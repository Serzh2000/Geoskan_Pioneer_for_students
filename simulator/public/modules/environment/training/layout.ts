/** Pure, seeded layout generation: independent of rendering and the editor. */
import { populateWorld, type WorldFeatures } from './world-plan.js';
import { populateCity } from './city-plan.js';
import { MODEL_FOOTPRINTS } from './settlement-policy.js';
import { inLessonReserve } from './lesson-reserve.js';
import type { TownPlan } from './town-parcels.js';
import { TRAINING_TREE_BOUNDS } from '../obstacles/trees-ru.js';
export const TRAINING_PROFILES = ['field', 'forest', 'hills', 'urban', 'industrial', 'markers', 'mixed', 'city'] as const;
export type TrainingProfile = typeof TRAINING_PROFILES[number];
export const HISTORICAL_TRAINING_SEED = 20261009;
export const TRAINING_GENERATOR_VERSION = 2;
export const DEFAULT_TRAINING_DENSITY = .55;
export type TrainingMapOptions = { profile: TrainingProfile; seed: number; size: number; density: number; generatorVersion: number };

export function randomTrainingSeed(except?: number): number {
    const seed = crypto.getRandomValues(new Uint32Array(1))[0];
    return seed === except ? (seed + 1) >>> 0 : seed;
}
export type TrainingProp = {
    type: 'tree' | 'hill' | 'building' | 'house' | 'warehouse' | 'station' | 'water-tower' | 'pylon' | 'aruco' | 'pad'
        | 'barn' | 'silo' | 'wind-turbine' | 'radio-mast' | 'containers' | 'solar' | 'greenhouse' | 'bus-stop' | 'hay' | 'rocks'
        | 'church' | 'gas-station' | 'gantry-crane' | 'hangar' | 'windsock' | 'power-pylon' | 'fire-station'
        | 'police-station' | 'school' | 'hospital' | 'restaurant' | 'mall' | 'office' | 'bench' | 'cafe-table' | 'garages';
    x: number; y: number; scale: number; radius: number; value?: number;
    rotation?: number; floors?: number; districtId?: string; color?: number; variant?: number;
    /** Многоэтажка: число подъездов (секций), дом во столько раз длиннее вдоль фасада (city-specs.ts blockSize). */
    sections?: number;
    /** Утверждённая глубина участка за центром дома, в метрах. */
    plotDepth?: number;
    schoolWithoutField?: true;
};
export type TrainingLayout = WorldFeatures & TrainingMapOptions & {
    version: 2;
    start: { x: number; y: number; z: number };
    corridorHalfWidth: number; objects: TrainingProp[];
    town?: TownPlan;
    /** The city pattern actually adopted, including fallback attempts. */
    cityScheme?: 'span' | 'side' | 'radial' | 'compact';
    /** -1: мир отражён по Y (железная дорога на юге, озеро на севере); полоса урока и маркеры на месте. */
    flip?: 1 | -1;
    checkpoints: Array<{ x: number; y: number; z: number; markerId: number }>;
};

/** Stable identity of a prop in a saved plan, including copies embedded in town parcels. */
export function trainingPropId(prop: TrainingProp): string {
    if (prop.type === 'aruco') return `marker:${prop.value}`;
    if (prop.type === 'pad') return 'lesson-start';
    return `prop:${prop.type}:${prop.x}:${prop.y}`;
}

export const TRAINING_PROFILE_LABELS: Record<TrainingProfile, string> = {
    field: 'Открытый полигон', forest: 'Лес и поселки', hills: 'Холмистая местность', urban: 'Микрорайоны',
    industrial: 'Промышленный район', markers: 'Лаборатория ArUco', mixed: 'Экспедиция', city: 'Большой город'
};

function randomFromSeed(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
        state += 0x6d2b79f5;
        let t = Math.imul(state ^ state >>> 15, state | 1);
        t ^= t + Math.imul(t ^ t >>> 7, t | 61);
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
}

export function generateTrainingLayout(options: Partial<TrainingMapOptions> = {}): TrainingLayout {
    if (options.generatorVersion !== undefined && options.generatorVersion !== TRAINING_GENERATOR_VERSION) {
        throw new Error('Для этой версии генератора нужен сохранённый план полигона');
    }
    const seed = Number.isFinite(options.seed) ? Math.trunc(options.seed!) >>> 0 : HISTORICAL_TRAINING_SEED;
    const profile = TRAINING_PROFILES.includes(options.profile!) ? options.profile! : 'field';
    const simple = profile === 'field' || profile === 'markers';
    // Every map fills the whole 600 m ground by default. The lesson part (start, corridor, markers) keeps the spacing the
    // lessons were written for, whatever the size of the world around it.
    const size = Number.isFinite(options.size) ? Math.max(40, Math.min(600, options.size!)) : 600;
    const lessonSize = Math.min(size, simple ? 100 : 180);
    const density = Number.isFinite(options.density) ? Math.max(0, Math.min(1, options.density!)) : DEFAULT_TRAINING_DENSITY;
    const random = randomFromSeed(seed);
    const corridorHalfWidth = 5;
    const checkpoints = [0, 1, 2, 3].map(i => ({ x: 0, y: 8 + i * (lessonSize / 2 - 16) / 3, z: 3, markerId: 10 + i }));
    const objects: TrainingProp[] = [{ type: 'pad', x: 0, y: 0, scale: 1, radius: 0 }];
    for (const point of checkpoints) {
        objects.push({ type: 'aruco', x: point.x, y: point.y, scale: 1.6, radius: 0, value: point.markerId });
    }
    const layout: TrainingLayout = { version: 2, seed, profile, size, density, generatorVersion: TRAINING_GENERATOR_VERSION,
        start: { x: 0, y: 0, z: 0 }, corridorHalfWidth, objects, checkpoints,
        paths: [], water: [], districts: [], landforms: [], bridges: [] };
    if (profile === 'city' && size >= 240) return populateCity(layout, density);
    if (!simple && size >= 100) return populateWorld(layout, density);
    const base = simple ? Math.round(12 + (density - DEFAULT_TRAINING_DENSITY) * 16) : Math.round(36 + density * 72);
    // Same calm character, spread over the whole map.
    const count = Math.round(base * Math.min(9, (size / lessonSize) ** 2 * .35));
    for (let attempt = 0; objects.length < count + 5 && attempt < count * 30; attempt++) {
        const x = (random() - .5) * (size - 16);
        const y = (random() - .5) * (size - 16);
        const region: TrainingProfile = profile !== 'mixed' ? profile : x < 0 ? (y < 0 ? 'forest' : 'hills') : (y < 0 ? 'urban' : 'industrial');
        const calmField = (): TrainingProp['type'] => { const roll = random(); return roll < .35 ? 'rocks' : roll < .6 ? 'hay' : roll < .85 ? 'tree' : 'pylon'; };
        const type: TrainingProp['type'] = region === 'forest' ? 'tree' : region === 'hills' ? 'hill' : region === 'urban' ? 'building'
            : profile === 'field' ? calmField() : 'pylon';
        const scale = type === 'rocks' || type === 'hay' ? .9 + random() * .25 : type === 'tree' ? 1.2 + random() * 1.6 : type === 'hill' ? 1.4 + random() * 1.5 : type === 'building' ? .7 + random() * .4 : .7 + random() * .6;
        const radius = Math.max(MODEL_FOOTPRINTS[type] ?? 0, type === 'tree' ? .6 : type === 'hill' ? 2.8 : type === 'building' ? 4 : .7) * scale;
        // Leave the origin, full central flight corridor and boundary clear.
        const reach = type === 'tree' ? Math.max(radius, TRAINING_TREE_BOUNDS[0].crown * scale) : radius;
        if (inLessonReserve(x - reach, x + reach) || Math.hypot(x, y) < 10 + radius) continue;
        if (Math.abs(x) + radius > size / 2 - 4 || Math.abs(y) + radius > size / 2 - 4) continue;
        if (objects.some(prop => Math.hypot(prop.x - x, prop.y - y) < prop.radius + radius + 2)) continue;
        objects.push({ type, x, y, scale, radius });
    }
    return layout;
}
