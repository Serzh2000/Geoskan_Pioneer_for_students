import type { TrainingLayout, TrainingProp } from './layout.js';
import type { District } from './world-plan.js';
import { BLOCK_SPECS, MIN_BLOCK_RADIUS, blockHalfExtents } from '../obstacles/buildings/city-specs.js';
import type { Point2 } from './geography.js';

type PropType = TrainingProp['type'];
type RepeatRule = { cap: number; separation: number };

/** Conservative XY envelopes measured from the vendored meshes, centred on their actual origin. */
export const MODEL_FOOTPRINTS: Partial<Record<PropType, number>> = {
    building: MIN_BLOCK_RADIUS, house: 4.55, station: 7.66, warehouse: 8.62, 'water-tower': 3.19,
    barn: 7.79, silo: 3.68, 'radio-mast': 2.83, containers: 4.16, solar: 6.25,
    greenhouse: 6.8, 'bus-stop': 2.79, hay: 3.66, rocks: 4.59, 'power-pylon': 5.72,
    hangar: 13.73, windsock: 2.7, church: 7.99, 'gas-station': 10.90,
    'gantry-crane': 11.21, 'fire-station': 14.16, school: 18.77, hospital: 21.64,
    restaurant: 10.64, mall: 31.71, office: 13.0, 'police-station': 14.43,
    bench: .97, 'cafe-table': 2.41, 'wind-turbine': 10.26,
    // Ряд из 8 боксов 3 x 6 м (town-details.ts): описанный круг с кровлей.
    garages: 12.9
};

/** Прямоугольник многоэтажки: центр, полуразмеры вдоль фасада (u) и в глубину (v), cos/sin поворота. Остальные предметы - круги. */
export type Rect = { x: number; y: number; hw: number; hd: number; c: number; s: number };

export function footprintRect(prop: TrainingProp): Rect | null {
    if (prop.type !== 'building' || prop.variant === undefined) return null;
    const { hw, hd } = blockHalfExtents(BLOCK_SPECS[prop.variant % BLOCK_SPECS.length], prop.sections ?? 1), r = prop.rotation ?? 0;
    return { x: prop.x, y: prop.y, hw, hd, c: Math.cos(r), s: Math.sin(r) };
}

/** Расстояние от точки до прямоугольника (0 внутри). */
export function distanceToRect(rect: Rect, q: Point2): number {
    const dx = q.x - rect.x, dy = q.y - rect.y, u = dx * rect.c + dy * rect.s, v = -dx * rect.s + dy * rect.c;
    return Math.hypot(Math.max(0, Math.abs(u) - rect.hw), Math.max(0, Math.abs(v) - rect.hd));
}

/** Точки по контуру прямоугольника не реже чем через `step` м (углы включены): по ним проверяется зазор до дорог. */
export function rectOutline(rect: Rect, step = 2): Point2[] {
    const out: Point2[] = [], corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (let k = 0; k < 4; k++) {
        const [a, b] = [corners[k], corners[(k + 1) % 4]], n = Math.max(1, Math.ceil(2 * (a[0] === b[0] ? rect.hd : rect.hw) / step));
        for (let i = 0; i < n; i++) {
            const u = (a[0] + (b[0] - a[0]) * i / n) * rect.hw, v = (a[1] + (b[1] - a[1]) * i / n) * rect.hd;
            out.push({ x: rect.x + u * rect.c - v * rect.s, y: rect.y + u * rect.s + v * rect.c });
        }
    }
    return out;
}

/** Два прямоугольника ближе `gap` (разделяющая ось с зазором). */
function rectsClash(a: Rect, b: Rect, gap: number): boolean {
    const dx = b.x - a.x, dy = b.y - a.y;
    const overlaps = (ax: number, ay: number) => {
        const ra = a.hw * Math.abs(a.c * ax + a.s * ay) + a.hd * Math.abs(-a.s * ax + a.c * ay);
        const rb = b.hw * Math.abs(b.c * ax + b.s * ay) + b.hd * Math.abs(-b.s * ax + b.c * ay);
        return Math.abs(dx * ax + dy * ay) < ra + rb + gap;
    };
    return overlaps(a.c, a.s) && overlaps(-a.s, a.c) && overlaps(b.c, b.s) && overlaps(-b.s, b.c);
}

/**
 * Пересекаются ли два предмета раскладки с зазором `gap`: многоэтажки - прямоугольниками, всё остальное - кругами `radius`.
 * Радиус многоэтажки - описанная окружность, поэтому дальний круг всегда отсекает быстро.
 */
export function propsClash(a: TrainingProp, b: TrainingProp, gap: number): boolean {
    const dx = b.x - a.x, dy = b.y - a.y;
    const apartments = a.type === 'building' && b.type === 'building';
    const reach = a.radius + b.radius + (apartments ? Math.max(gap, 12) : gap);
    if (dx * dx + dy * dy > reach * reach) return false;
    // Разрыв между многоэтажками по их взаимному положению: торец к торцу вдоль улицы - 6 м, торец к фасаду (угол квартала) -
    // 12 м, фасады через улицу - 4 м сверх самой улицы. Двор между рядами задаёт сам квартал (проезд режет его только с 105 м).
    if (apartments) {
        const ra = a.rotation ?? 0, rb = b.rotation ?? 0;
        if (Math.abs(Math.cos(ra - rb)) < .5) gap = Math.max(gap, 12);
        else {
            // Поперёк фасада меньше 6 м (по любому из двух домов: проверка симметрична) - дома в ряд торец к торцу.
            const across = Math.min(Math.abs(-dx * Math.sin(ra) + dy * Math.cos(ra)), Math.abs(-dx * Math.sin(rb) + dy * Math.cos(rb)));
            gap = Math.max(gap, across < 6 ? 6 : 4);
        }
    }
    if (Math.hypot(a.x - b.x, a.y - b.y) >= a.radius + b.radius + gap) return false;
    const ra = footprintRect(a), rb = footprintRect(b);
    if (ra && rb) return rectsClash(ra, rb, gap);
    if (ra) return distanceToRect(ra, b) < b.radius + gap;
    if (rb) return distanceToRect(rb, a) < a.radius + gap;
    return true;
}

/**
 * Твёрдое тело предмета для пешеходов и бригад (walknet, crews): круг `radius`, а у многоэтажки - цепочка кругов вдоль фасада.
 * Описанный круг длинного дома (до 25 м) накрыл бы тротуар перед ним. Потребители ужимают радиус в 0.85 раза (круг -
 * консервативная оценка модели), поэтому круги цепочки взяты с запасом: после ужатия они покрывают стены вместе с углами.
 */
export function solidDiscs(prop: TrainingProp): Array<{ x: number; y: number; r: number }> {
    const rect = footprintRect(prop);
    if (!rect) return [{ x: prop.x, y: prop.y, r: prop.radius }];
    const d = rect.hd - 1.1, end = Math.max(0, rect.hw - .5 - d * .7), n = Math.max(1, Math.ceil(2 * end / d) + 1), out: Array<{ x: number; y: number; r: number }> = [];
    for (let i = 0; i < n; i++) { const u = n === 1 ? 0 : -end + 2 * end * i / (n - 1); out.push({ x: rect.x + u * rect.c, y: rect.y + u * rect.s, r: d * 1.47 }); }
    return out;
}

/** Расстояние от центра предмета до его фасада и крыльца (по нормали к фасаду): у многоэтажки - половина глубины, иначе radius. */
export function frontReach(prop: TrainingProp): number {
    const rect = footprintRect(prop);
    return rect ? rect.hd - .8 : prop.radius;
}

export function reserveFootprint(prop: TrainingProp): void {
    prop.radius = Math.max(prop.radius, (MODEL_FOOTPRINTS[prop.type] ?? 0) * prop.scale);
}

/** Landmarks serve a settlement; they do not multiply with the area of its surrounding woods. */
export const LANDMARK_RULES: Partial<Record<PropType, RepeatRule>> = {
    church: { cap: 3, separation: 110 }, hospital: { cap: 2, separation: 150 },
    school: { cap: 4, separation: 80 }, mall: { cap: 1, separation: 180 },
    'fire-station': { cap: 1, separation: 150 }, 'police-station': { cap: 1, separation: 150 },
    station: { cap: 1, separation: 180 }, 'water-tower': { cap: 2, separation: 100 },
    'radio-mast': { cap: 2, separation: 140 }, 'gas-station': { cap: 4, separation: 90 },
    'gantry-crane': { cap: 2, separation: 35 }, hangar: { cap: 1, separation: 100 },
    windsock: { cap: 1, separation: 100 }, office: { cap: 10, separation: 22 },
    restaurant: { cap: 16, separation: 30 }, 'bus-stop': { cap: 24, separation: 30 },
    barn: { cap: 6, separation: 25 }, greenhouse: { cap: 8, separation: 18 },
    silo: { cap: 8, separation: 12 }, solar: { cap: 8, separation: 20 },
    containers: { cap: 24, separation: 8 }, 'wind-turbine': { cap: 12, separation: 32 }, garages: { cap: 3, separation: 90 }
};

export function modelLimit(layout: TrainingLayout, type: PropType): number {
    const rule = LANDMARK_RULES[type];
    if (!rule) return Infinity;
    const districts = (kinds: District['kind'][]) => layout.districts.filter(d => kinds.includes(d.kind)).length;
    // Жильё в «домах»: частный дом - один, многоэтажка - по два на подъезд (школа и кафе считаются от жителей, а не от зданий).
    const homes = () => layout.objects.reduce((n, p) => n + (p.type === 'house' ? 1 : p.type === 'building' ? 2 * (p.sections ?? 1) : 0), 0);
    switch (type) {
        case 'school': return Math.min(rule.cap, Math.ceil(homes() / 70));
        case 'hospital': {
            const count = homes();
            return count >= 8 ? (count >= 250 ? rule.cap : 1) : 0;
        }
        case 'restaurant': return Math.min(rule.cap, Math.ceil(homes() / 10));
        case 'church': return homes() >= 4 ? rule.cap : 0;
        case 'barn': return Math.min(rule.cap, districts(['farmland']) * 2);
        case 'greenhouse': return Math.min(rule.cap, districts(['farmland', 'village']) * 2);
        case 'containers': return Math.min(rule.cap, districts(['industry']) * 14);
        case 'gantry-crane': return Math.min(rule.cap, districts(['industry']));
        case 'silo': return Math.min(rule.cap, districts(['farmland', 'industry']) * 3);
        case 'gas-station': return layout.size < 300 ? 1 : rule.cap;
        case 'radio-mast': return layout.profile === 'hills' && layout.size >= 300 ? 2 : 1;
        default: return rule.cap;
    }
}

const SENSITIVE: PropType[] = ['school', 'hospital', 'church'];
const HEAVY: PropType[] = ['warehouse', 'containers', 'gantry-crane', 'gas-station', 'wind-turbine', 'power-pylon'];
const homes = (p: TrainingProp) => p.type === 'building' || p.type === 'house';

/** Check a reserved city landmark before houses are built, or a populated settlement afterward. */
export function canPlaceModel(layout: TrainingLayout, prop: TrainingProp, reserved = false): boolean {
    const rule = LANDMARK_RULES[prop.type];
    if (rule) {
        const existing = layout.objects.filter(p => p.type === prop.type);
        const cap = reserved && ['school', 'hospital', 'church', 'restaurant', 'barn'].includes(prop.type) ? rule.cap : modelLimit(layout, prop.type);
        if (existing.length >= cap || existing.some(p => Math.hypot(p.x - prop.x, p.y - prop.y) < rule.separation)) return false;
    }
    if (SENSITIVE.includes(prop.type) || HEAVY.includes(prop.type)) {
        const conflicts = SENSITIVE.includes(prop.type) ? HEAVY : SENSITIVE;
        if (layout.objects.some(p => conflicts.includes(p.type) && Math.hypot(p.x - prop.x, p.y - prop.y) < p.radius + prop.radius + 24)) return false;
    }
    return true;
}

/** Walking catchments, measured from building centres (in world metres). */
export function residentialNeighbors(layout: TrainingLayout, point: { x: number; y: number }, reach = 75): number {
    let count = 0;
    for (const p of layout.objects) {
        if (!homes(p)) continue;
        const dx = p.x - point.x, dy = p.y - point.y;
        if (Math.abs(dx) <= reach && Math.abs(dy) <= reach && Math.hypot(dx, dy) <= reach) count++;
    }
    return count;
}

export function districtAt(layout: TrainingLayout, point: { x: number; y: number }): District | undefined {
    // More specific districts (parks, freight yards, residential blocks) override the city envelope.
    for (let i = layout.districts.length - 1; i >= 0; i--) {
        const d = layout.districts[i];
        if (Math.abs(point.x - d.x) <= d.width / 2 && Math.abs(point.y - d.y) <= d.depth / 2) return d;
    }
    return undefined;
}

/** The nearest settled district within `reach` metres of its edge: a house on an avenue between two districts still belongs to one. */
export function nearestDistrict(layout: TrainingLayout, point: { x: number; y: number }, reach = 70): District | undefined {
    let best: District | undefined, bestD = reach;
    for (const d of layout.districts) {
        if (d.kind === 'park' || d.kind === 'neighborhood' || d.kind === 'plot') continue;
        const dx = Math.abs(point.x - d.x) - d.width / 2, dy = Math.abs(point.y - d.y) - d.depth / 2;
        if (dx >= bestD || dy >= bestD) continue;
        const dist = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
        if (dist < bestD) { bestD = dist; best = d; }
    }
    return best;
}
