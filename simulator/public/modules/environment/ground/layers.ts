import * as THREE from 'three';

/**
 * Порядок плоских слоёв земли. Раньше слои различались только высотой по Z (от 4 мм до 2 см), а глубина буфера на
 * расстоянии 100 м при near = 0.025 (режим «Дрон»/FPV) грубее сантиметра: слои мерцали бы друг сквозь друга (проверено:
 * при 16-битной глубине дороги промышленной зоны пропадали под заливкой). Теперь у каждого слоя есть ранг: он задаёт
 * polygonOffset, а смещение polygonOffset измеряется в шагах буфера глубины и потому работает одинаково на 1 м и на 300 м.
 * Выше ранг - ближе к камере. Ранги СЖАТЫ намеренно: шаг глубины на 300 м при near = 0.025 около 20 см, и каждый ранг
 * сверх нужного тянул бы плоскую заплатку на столько же перед стеной дома. Одинаковый ранг у слоёв, которые не перекрываются.
 *
 * Цепочки слоёв, которые перекрываются на карте (Z и ранг растут вдоль цепочки, это проверяет tests/map-generation-audit):
 *   дорога: рельеф < обочина < асфальт < пятно перекрёстка < разметка < пешеходная дорожка < зебра
 *   вода: рельеф < берег < вода; район: заливка < дорожка, парковка или площадка; участок: заливка < участок < грядки
 *
 * Физика (ножки дрона, колёса машин) считает от тех же Z: менять их нельзя без правки vehicles/engine.ts.
 */
export const GROUND_LAYER = {
    terrain: -1, shore: 0, fill: 0, field: 0, yard: 1, garden: 2, water: 1, strip: 2, parking: 1, court: 2,
    shoulder: 1, patchShoulder: 2, asphalt: 3, patchAsphalt: 4, marking: 5, path: 6, crossing: 7
} as const;
export type GroundLayer = keyof typeof GROUND_LAYER;

/** Цепочки перекрывающихся слоёв снизу вверх. */
export const GROUND_CHAINS: GroundLayer[][] = [
    ['terrain', 'fill', 'shoulder', 'patchShoulder', 'asphalt', 'patchAsphalt', 'marking', 'path', 'crossing'],
    ['terrain', 'shore', 'water'],
    ['terrain', 'fill', 'strip'],
    ['terrain', 'fill', 'parking'],
    ['terrain', 'fill', 'court'],
    ['terrain', 'fill', 'yard', 'garden'],
    ['terrain', 'field', 'yard']
];

/** Высота слоя над рельефом, м. Монотонна по рангу; дорожные значения совпадают с obstacles/linear.ts. */
export const GROUND_LAYER_Z: Record<GroundLayer, number> = {
    terrain: .006, shore: .012, fill: .014, field: .016, yard: .018, garden: .021, water: .020, strip: .0215, parking: .0225, court: .0235,
    shoulder: .025, asphalt: .035, marking: .039, path: .045, crossing: .048, patchShoulder: .0305, patchAsphalt: .0375
};

/** polygonOffset слоя: factor учитывает наклон поверхности, units - шаги буфера глубины; растут с рангом. */
export function layerOffset(rank: number): { polygonOffset: boolean; polygonOffsetFactor: number; polygonOffsetUnits: number } {
    return { polygonOffset: rank !== 0, polygonOffsetFactor: -rank * .25, polygonOffsetUnits: -rank };
}

export function applyGroundLayer<T extends THREE.Material>(material: T, layer: GroundLayer): T {
    Object.assign(material, layerOffset(GROUND_LAYER[layer]));
    material.userData.groundLayer = layer;
    return material;
}

const cache = new Map<string, THREE.MeshStandardMaterial>();
/**
 * Общий материал плоского слоя: одинаковый цвет и слой - один материал на всю карту. Раньше каждая заплатка создавала свой
 * материал (сотни материалов, ни один не освобождался при перегенерации карты).
 */
export function layerMaterial(color: number, layer: GroundLayer, roughness = .9, extra: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
    const key = `${color}|${layer}|${roughness}|${JSON.stringify(extra)}`;
    let material = cache.get(key);
    if (!material) {
        material = applyGroundLayer(new THREE.MeshStandardMaterial({ color, roughness, ...extra }), layer);
        cache.set(key, material);
    }
    return material;
}
