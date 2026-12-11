import { isKudrovoSnapshot } from '../../environment/kudrovo/loader.js';
import type { BuildingConfig, MarkerMapOptions, ScenePathPoint, VehicleConfig } from '../../environment/obstacles.js';
import { TRAINING_PROFILES, TRAINING_PROFILE_LABELS, type TrainingLayout } from '../../environment/training/layout.js';

export type SceneExportComponent = {
    id?: string;
    /** Legacy v1/v2 file index. */
    slot?: number;
    position: SceneExportEntry['position'];
    rotation: SceneExportEntry['rotation'];
    scale: SceneExportEntry['scale'];
    value?: string;
    markerDictionary?: string;
    floors?: number;
    fpvCubeHeight?: number;
    pointsText?: string;
    points?: ScenePathPoint[];
    closed?: boolean;
    markerMap?: MarkerMapOptions;
    building?: BuildingConfig;
    children?: SceneExportComponent[];
    removedComponents?: string[];
};

export type SceneExportEntry = {
    mapVersion?: string;
    trainingSeed?: number;
    /** Base plan, including the seed, size, density and generator version. */
    trainingPlan?: TrainingLayout;
    sceneType: string;
    position: { x: number; y: number; z: number };
    rotation: { x: number; y: number; z: number };
    scale: { x: number; y: number; z: number };
    value?: string;
    markerDictionary?: string;
    floors?: number;
    fpvCubeHeight?: number;
    pointsText?: string;
    points?: ScenePathPoint[];
    closed?: boolean;
    /** Marker maps: their exact grid (rows, columns, IDs, spacing...). */
    markerMap?: MarkerMapOptions;
    /**
     * Cars/trains: their settings, with the route they drive on stored as
     * the index of the road/railway or its enclosing preset. For a route
     * inside a preset, routePath identifies the editable component.
     */
    vehicle?: Omit<VehicleConfig, 'routeId'> & { routeIndex: number | null; routePath?: string[] };
    /** Apartment buildings: facade colour and roof marker (floors/incidents are above). */
    building?: BuildingConfig;
    /** Direct editable children of a preset. */
    components?: SceneExportComponent[];
    removedComponents?: string[];
};

export type SceneExportFile = {
    format: 'pioneer-scene';
    version: 1 | 2 | 3;
    objects: SceneExportEntry[];
};

// listSceneObjects() reports each object's Russian display label as its
// sceneType (that's what `Object3D.userData.type` holds - see
// shared/object-types.ts), but addObject()/createSceneObjectByType() key off
// the catalog's slug (the <option value="..."> in the add-object dropdown).
// This is the only place that translates between the two, so a saved scene
// file stores the slug directly and re-adding it on import is a direct call.
export const SCENE_TYPE_TO_CATALOG_SLUG: Record<string, string> = {
    'Кудрово': 'map-kudrovo',
    'Санкт-Петербург': 'map-petersburg',
    'Учебный пешеход': 'example-person',
    ...Object.fromEntries(TRAINING_PROFILES.map(profile => [`Учебный полигон: ${TRAINING_PROFILE_LABELS[profile]}`, `training-${profile}`])),
    'Ворота': 'gate',
    'FPV-куб': 'fpv-cube',
    'Пилон': 'pylon',
    'Флаг': 'flag',
    'Многоэтажка': 'building',
    'ArUco маркер': 'aruco',
    'ArUco карта': 'aruco-map',
    'AprilTag маркер': 'apriltag',
    'AprilTag карта': 'apriltag-map',
    'Дорога': 'road',
    'Железнодорожные пути': 'rail',
    'Холм': 'hill',
    'Группа холмов': 'arena-hills',
    'Ель': 'tree',
    'Лесной массив': 'forest-patch',
    'Макет поселения': 'settlement',
    'Транспорт': 'transport',
    'Учебный ровер': 'transport',
    'Автомобиль': 'car',
    'Поезд': 'train',
    'Грузик': 'cargo',
    'Стартовая позиция': 'start-position',
    'Хелипорт': 'heliport',
    'Станция заряда': 'charge-station',
    'Локус-маяк': 'locus-beacon',
    'Световая мачта': 'light-tower',
    'Видеомачта': 'video-tower',
    'Пульт полигона': 'control-station',
    'Арена с сеткой': 'arena-space',
    'Площадка H': 'pad-h',
    'Площадка ⚡': 'pad-charge',
    'Пресет: гоночная трасса': 'preset-race-track',
    'Пресет: спальный район': 'preset-residential',
    'Пресет: Геоскан Арена': 'preset-geoskan-arena'
};

export function parseSceneImport(raw: string): SceneExportFile {
    const data = JSON.parse(raw);
    if (!data || data.format !== 'pioneer-scene' || ![1, 2, 3].includes(data.version) || !Array.isArray(data.objects)) {
        throw new Error('Файл не похож на экспорт сцены Pioneer');
    }
    const knownTypes = new Set(Object.values(SCENE_TYPE_TO_CATALOG_SLUG));
    const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
    const vector = (value: unknown) => record(value) && ['x', 'y', 'z'].every(axis => Number.isFinite(value[axis]));
    const optional = (entry: Record<string, unknown>, keys: string[], check: (value: unknown) => boolean) =>
        keys.every(key => entry[key] === undefined || check(entry[key]));
    const string = (value: unknown) => typeof value === 'string';
    const boolean = (value: unknown) => typeof value === 'boolean';
    const listOf = (value: unknown, check: (item: unknown) => boolean): boolean => Array.isArray(value) && value.every(check);
    const id = (value: unknown) => typeof value === 'string' && value.length > 0;
    const ids = (value: unknown) => Array.isArray(value) && value.every(id) && new Set(value).size === value.length;
    const marker = (value: unknown) => record(value) &&
        optional(value, ['kind', 'dictionary', 'id'], string) &&
        optional(value, ['size'], Number.isFinite) && optional(value, ['enabled'], boolean);
    const markerMap = (value: unknown) => record(value) &&
        optional(value, ['rows', 'columns', 'startId', 'idStep', 'markerSize', 'gapX', 'gapY', 'rotationDeg'], Number.isFinite) &&
        optional(value, ['traversal', 'startCorner', 'anchor'], string) && optional(value, ['snake'], boolean);
    const building = (value: unknown) => record(value) &&
        optional(value, ['bodyColor'], Number.isFinite) && optional(value, ['roofMarker'], marker);
    const fields = (entry: Record<string, unknown>, requireTransform: boolean) =>
        ['position', 'rotation', 'scale'].every(key => (!requireTransform && entry[key] === undefined) || vector(entry[key])) &&
        optional(entry, ['value', 'markerDictionary', 'pointsText'], string) &&
        optional(entry, ['floors', 'trainingSeed', 'fpvCubeHeight'], Number.isFinite) &&
        optional(entry, ['points'], value => listOf(value, vector)) &&
        optional(entry, ['markerMap'], markerMap) && optional(entry, ['building'], building);
    const components = (value: unknown): boolean => {
        if (!Array.isArray(value)) return false;
        const keys = new Set<string | number>();
        return value.every(component => {
            if (!record(component) || !fields(component, true) || !optional(component, ['removedComponents'], ids) ||
                !optional(component, ['closed'], boolean)) return false;
            const key = data.version === 3 ? component.id : component.slot;
            if (data.version === 3 ? !id(key) : typeof key !== 'number' || !Number.isInteger(key) || key < 0) return false;
            if (keys.has(key as string | number)) return false;
            keys.add(key as string | number);
            return component.children === undefined || components(component.children);
        });
    };
    const point = (value: unknown): boolean => record(value) && Number.isFinite(value.x) && Number.isFinite(value.y);
    const points = (value: unknown) => Array.isArray(value) && value.length >= 2 && value.every(point);
    const prop = (value: unknown) => record(value) && point(value) && id(value.type) && Number.isFinite(value.scale) &&
        Number.isFinite(value.radius) && optional(value, ['rotation', 'value', 'floors', 'color', 'variant', 'sections', 'plotDepth'], Number.isFinite);
    const parcel = (value: unknown) => record(value) && id(value.kind) && points(value.points) && optional(value, ['owner'], prop);
    const town = (value: unknown) => record(value) && listOf(value.parcels, parcel) &&
        listOf(value.fields, field => record(field) && parcel(field.parcel) && point(field.centre) && Number.isFinite(field.angle)) &&
        listOf(value.parking, entry => record(entry) && parcel(entry.parcel) && point(entry.centre) && Number.isFinite(entry.angle) &&
            id(entry.roadId) && listOf(entry.bays, points) && points(entry.apron) &&
            listOf(entry.curbs, curb => record(curb) && point(curb) && points(curb.points) && Number.isFinite(curb.width) && Number.isFinite(curb.depth)) &&
            listOf(entry.cars, car => record(car) && point(car) && id(car.kind) && points(car.contour) && Number.isFinite(car.heading) && Number.isFinite(car.id)));
    const plan = (value: unknown, profile: string): boolean => record(value) && value.version === 2 && value.profile === profile &&
        typeof value.seed === 'number' && value.seed === (value.seed >>> 0) && typeof value.size === 'number' &&
        value.size >= 40 && value.size <= 600 && typeof value.density === 'number' && value.density >= 0 && value.density <= 1 &&
        typeof value.generatorVersion === 'number' && Number.isSafeInteger(value.generatorVersion) && value.generatorVersion > 0 &&
        vector(value.start) && Number.isFinite(value.corridorHalfWidth) && listOf(value.objects, prop) &&
        listOf(value.checkpoints, p => record(p) && vector(p) && Number.isFinite(p.markerId)) &&
        listOf(value.paths, p => record(p) && id(p.id) && string(p.label) && id(p.kind) && points(p.points) && Number.isFinite(p.width)) &&
        listOf(value.water, p => record(p) && id(p.id) && id(p.kind) && points(p.points) && Number.isFinite(p.width)) &&
        listOf(value.districts, d => record(d) && point(d) && id(d.id) && id(d.kind) && id(d.roadId) && Number.isFinite(d.width) && Number.isFinite(d.depth)) &&
        listOf(value.landforms, p => record(p) && point(p) && Number.isFinite(p.radius) && Number.isFinite(p.height)) &&
        listOf(value.bridges, b => record(b) && point(b) && id(b.pathId) && Number.isFinite(b.width) && Number.isFinite(b.length) && Number.isFinite(b.rotation)) &&
        (value.turnarounds === undefined || listOf(value.turnarounds, t => record(t) && point(t) && id(t.roadId) && Number.isFinite(t.r))) &&
        optional(value, ['town'], town);
    let hasMap = false;
    for (const [index, entry] of data.objects.entries()) {
        const fail = () => { throw new Error(`Некорректный объект сцены №${index + 1}`); };
        if (!record(entry) || typeof entry.sceneType !== 'string' || !knownTypes.has(entry.sceneType) ||
            !fields(entry, false) || (entry.closed !== undefined && typeof entry.closed !== 'boolean') ||
            !optional(entry, ['removedComponents'], ids) || (entry.components !== undefined && !components(entry.components))) return fail();
        if (entry.sceneType === 'map-kudrovo') {
            if (hasMap || !isKudrovoSnapshot(entry.mapVersion) || entry.trainingPlan !== undefined) return fail();
            hasMap = true;
        } else if (entry.sceneType === 'map-petersburg') {
            if (hasMap || entry.mapVersion !== undefined || entry.trainingPlan !== undefined) return fail();
            hasMap = true;
        } else if (entry.sceneType.startsWith('training-')) {
            if (hasMap) throw new Error('В файле сцены должен быть один учебный полигон');
            hasMap = true;
            if (entry.trainingPlan !== undefined && !plan(entry.trainingPlan, entry.sceneType.slice(9))) return fail();
        } else if (entry.trainingPlan !== undefined) {
            return fail();
        }
        if (entry.vehicle !== undefined) {
            if (!record(entry.vehicle) || (entry.sceneType !== 'car' && entry.sceneType !== 'train') ||
                !optional(entry.vehicle, ['kind', 'name', 'mode'], string) ||
                !optional(entry.vehicle, ['speed', 'accel', 'direction', 'startOffset', 'wagons'], Number.isFinite) ||
                !optional(entry.vehicle, ['autoStart'], boolean) || !optional(entry.vehicle, ['marker'], marker)) return fail();
            const route = entry.vehicle.routeIndex, path = entry.vehicle.routePath;
            if (route !== null && route !== undefined && (typeof route !== 'number' || !Number.isInteger(route) ||
                route < 0 || route >= index)) return fail();
            if (path !== undefined) {
                if (typeof route !== 'number' || !Array.isArray(path) || !path.length || !path.every(id)) return fail();
                let children: SceneExportComponent[] | undefined = data.objects[route].components;
                for (const componentId of path) {
                    const component: SceneExportComponent | undefined = children?.find(item => item.id === componentId);
                    if (!component) return fail();
                    children = component.children;
                }
            } else if (typeof route === 'number' && data.objects[route].sceneType !== (entry.sceneType === 'train' ? 'rail' : 'road')) return fail();
        }
    }
    return data;
}
