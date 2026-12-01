import { distanceToPath, insidePolygon, nearestOnPath, type Point2 } from './geography.js';
import { distanceToWater } from './world-plan.js';
import type { TrainingLayout, TrainingProp } from './layout.js';
import { distanceToRect, footprintRect } from './settlement-policy.js';
import { contourInLessonReserve } from './lesson-reserve.js';
import { quad } from './decal-geometry.js';
import { yardBounds, yardCollision, yardKit, type YardAsset, type YardBox, type YardPlacement } from '../obstacles/yard-ru.js';
import { HOUSE_SPECS, type HouseStyle } from '../obstacles/buildings/city-specs.js';

/**
 * Участок частного дома в системе координат дома (фасад к улице, локальная -Y): 11 м шириной, от палисадника (4.4 м перед
 * центром дома) на 16-26 м назад - огород и сарай в глубине. Раньше участок был квадратом 9 x 9 м, и сверху посёлок выглядел
 * рядом павильонов. Раньше рисовался всегда и целиком: на повёрнутых домах
 * угол двора (6.4 м от центра) заходил на проезжую часть, тротуар и на двор соседа - плоские слои наезжали друг на друга.
 * Теперь двор уменьшается ступенями, пока не перестанет пересекать дорогу, воду, соседние объекты и уже принятые дворы;
 * если и самый малый не помещается - двора нет (дом стоит на траве). Одна функция для рисования и для автоматического аудита.
 */
export type Yard = { prop: TrainingProp; owner: string; cx: number; cy: number; r: number; scale: number; poly: Point2[]; samples: Point2[] };

export const YARD_HALF = 4.5;
/** Полуширина участка и его глубина за центром дома (до задней межи) при масштабе 1. */
export const PLOT_HALF_WIDTH = 5.5;
export const plotDepth = (prop: TrainingProp) => 16 + (Math.abs(Math.sin(prop.x * 12.9898 + prop.y * 78.233) * 43758.5453) % 1) * 10;
const SCALES = [1, .82, .66, .52];

export function yardFrame(prop: TrainingProp) {
    const r = prop.rotation ?? 0, c = Math.cos(r), s = Math.sin(r);
    return (lx: number, ly: number): Point2 => ({ x: prop.x + lx * c - ly * s, y: prop.y + lx * s + ly * c });
}

export function yardOf(prop: TrainingProp, scale: number, depth?: number): Yard {
    const at = yardFrame(prop), w = PLOT_HALF_WIDTH * scale, front = -YARD_HALF * Math.min(1, scale + .2), back = depth ?? Math.max(YARD_HALF, plotDepth(prop) * scale);
    const poly = [at(-w, front), at(w, front), at(w, back), at(-w, back)];
    // Точки проверки по контуру и внутри: не реже 2 м, чтобы дорожка или соседний участок не проскочили между ними.
    const samples: Point2[] = [], nu = Math.ceil(2 * w / 2), nv = Math.ceil((back - front) / 2);
    for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) if (i === 0 || j === 0 || i === nu || j === nv || (i % 2 === 0 && j % 2 === 0)) samples.push(at(-w + 2 * w * i / nu, front + (back - front) * j / nv));
    const mid = at(0, (front + back) / 2), r = Math.hypot(w, (back - front) / 2);
    return { prop, owner: `house@${prop.x.toFixed(0)},${prop.y.toFixed(0)}`, cx: mid.x, cy: mid.y, r, scale, poly, samples };
}

export function yardsOf(layout: Pick<TrainingLayout, 'objects' | 'town' | 'paths' | 'water'>, fit = true): Yard[] {
    const out: Yard[] = [];
    if (!fit) return layout.objects.filter(p => p.type === 'house').map(p => yardOf(p, 1));
    if (layout.town) return layout.objects.filter(p => p.type === 'house' && p.plotDepth !== undefined).map(p => yardOf(p, 1, p.plotDepth));
    const placed = new Map<string, Yard[]>(), cell = 24;
    const key = (x: number, y: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
    const houses = layout.objects.filter(p => p.type === 'house');
    const solids = layout.objects.filter(p => p.radius > 0);
    for (const prop of houses) {
        const reach = plotDepth(prop) + 8;
        const nearPaths = layout.paths.filter(p => distanceToPath(prop, p.points) < reach + p.width / 2);
        const nearObjects = solids.filter(o => o !== prop && Math.hypot(o.x - prop.x, o.y - prop.y) < reach + o.radius);
        const cx = Math.floor(prop.x / cell), cy = Math.floor(prop.y / cell);
        const neighbours: Yard[] = [];
        for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) neighbours.push(...placed.get(`${cx + dx},${cy + dy}`) ?? []);
        for (const scale of SCALES) {
            const yard = yardOf(prop, scale);
            if (contourInLessonReserve(yard.poly)) continue;
            const bad = yard.samples.some(c => nearPaths.some(p => distanceToPath(c, p.points) < p.width / 2 + .1)
                || nearObjects.some(o => { const rect = footprintRect(o); return rect ? distanceToRect(rect, c) < .1 : Math.hypot(c.x - o.x, c.y - o.y) < o.radius - .2; })
                || distanceToWater(layout, c) < .5)
                || neighbours.some(z => Math.hypot(z.cx - yard.cx, z.cy - yard.cy) < z.r + yard.r
                    && (yard.samples.some(c => insidePolygon(c, z.poly)) || z.samples.some(c => insidePolygon(c, yard.poly))));
            if (bad) continue;
            out.push(yard);
            const k = key(prop.x, prop.y); (placed.get(k) ?? placed.set(k, []).get(k)!).push(yard);
            break;
        }
    }
    return out;
}

const { width: SPAN, postWidth: POST } = yardKit.meta.FencePicket_Span;
const GATE = yardKit.meta.FencePicket_Gate.width;
type Fence = 'FencePicket' | 'FenceProfile' | 'FenceMesh';
type YardContext = Partial<Pick<TrainingLayout, 'seed' | 'profile' | 'districts' | 'paths' | 'objects'>>;
// Door centres from the housing kit; the B facade puts the door on the opposite side.
const DOOR_X: Record<HouseStyle, number> = { gable: 1.45, hip: 1.45, 'two-storey': 1.35, flat: 1.5 };

/** Full spans first, splitting the last two when a single remainder would be too short. */
function spans(length: number): number[] {
    const count = Math.floor((length + 1e-8) / SPAN), rest = length - count * SPAN;
    const sizes = Array<number>(count).fill(SPAN);
    if (rest > 1e-8) {
        if (count && rest < SPAN / 2) sizes.splice(count - 1, 1, (SPAN + rest) / 2, (SPAN + rest) / 2);
        else sizes.push(rest);
    }
    return sizes;
}

/** Axis-aligned module boxes in the lot frame. Lot rotations are applied by the caller. */
export function yardModuleBoxes(item: YardPlacement): YardBox[] {
    const c = Math.cos(item.angle), s = Math.sin(item.angle), scale = item.scaleX ?? 1, z = item.z ?? 0;
    return yardCollision(item.asset).map(([x0, y0, z0, x1, y1, z1]) => {
        const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
        const xs = corners.map(([x, y]) => item.x + x * scale * c - y * s);
        const ys = corners.map(([x, y]) => item.y + x * scale * s + y * c);
        return [Math.min(...xs), Math.min(...ys), z + z0, Math.max(...xs), Math.max(...ys), z + z1];
    });
}

/** One local plan for the meshes, garden beds and solid footprints. */
export function yardStructures(yard: Yard, layout: YardContext = {}) {
    const { prop } = yard, at = yardFrame(prop), rotation = prop.rotation ?? 0;
    const w = PLOT_HALF_WIDTH * yard.scale, front = -YARD_HALF * Math.min(1, yard.scale + .2);
    const depth = Math.hypot(yard.poly[2].x - yard.poly[1].x, yard.poly[2].y - yard.poly[1].y), back = front + depth;
    let state = (layout.seed ?? 0) ^ Math.imul(Math.round(prop.x * 100), 73856093) ^ Math.imul(Math.round(prop.y * 100), 19349663);
    const roll = () => ((state = Math.imul(state, 1664525) + 1013904223 | 0) >>> 0) / 2 ** 32;
    const frontMid = at(0, front), forward = { x: Math.sin(rotation), y: -Math.cos(rotation) };
    const settlements = layout.districts?.filter(d => d.kind === 'village' || d.kind === 'suburb' || d.kind === 'center');
    const district = settlements?.find(d => d.id === prop.districtId) ?? settlements?.find(d =>
        Math.abs(d.x - prop.x) <= d.width / 2 && Math.abs(d.y - prop.y) <= d.depth / 2);
    const onMainRoad = layout.paths?.some(p => {
        if (p.kind !== 'road' || (p.width < 8 && p.hierarchy !== 'arterial')) return false;
        const hit = nearestOnPath(frontMid, p.points);
        return hit.distance < p.width / 2 + 8 && (hit.point.x - frontMid.x) * forward.x + (hit.point.y - frontMid.y) * forward.y > 0;
    });
    const village = district?.kind === 'village' || (!district && (layout.profile === 'forest' || layout.profile === 'hills'));
    const profileChance = village ? (onMainRoad ? .42 : .16) : (onMainRoad ? .82 : .68);
    const choice = roll(), street: Fence = choice < profileChance ? 'FenceProfile' : choice > .95 ? 'FenceMesh' : 'FencePicket';
    const rear: Fence = roll() < .92 ? 'FenceMesh' : street;

    const fences: YardPlacement[] = [], props: YardPlacement[] = [];
    const left = -w + .05, right = w - .05, near = front + .05, far = back - .05;
    const spec = HOUSE_SPECS[Math.abs(Math.trunc(prop.variant ?? 0)) % HOUSE_SPECS.length];
    const mirrorHouse = ((layout.seed ?? 0) + Math.max(0, layout.objects?.indexOf(prop) ?? 0)) % 2 === 1;
    const door = { x: DOOR_X[spec.style] * prop.scale * (mirrorHouse ? -1 : 1), y: -(spec.depth / 2 + .05) * prop.scale };
    const gate = [1, -1].map(scaleX => {
        const offset = scaleX > 0 ? .5 : GATE - .5;
        const x = Math.max(left + .35, Math.min(right - GATE - .35, door.x - offset));
        const score = Math.abs(x + offset - door.x) * 4 - Math.min(1.25, x - left, right - x - GATE);
        return { x, wicket: x + offset, score, scaleX };
    }).reduce((best, item) => item.score < best.score ? item : best);
    const line = (style: Fence, x: number, y: number, angle: number, length: number, initialPost = false) => {
        const c = Math.cos(angle), s = Math.sin(angle);
        for (const [i, width] of spans(length).entries()) {
            if (initialPost && i === 0) fences.push({ asset: `${style}_Post`, x, y, angle, scaleX: width / SPAN });
            fences.push({ asset: `${style}_Span`, x, y, angle, scaleX: width / SPAN, sharedPost: initialPost && i === 0 });
            x += c * width; y += s * width;
        }
    };
    line(street, left, near, 0, gate.x - left);
    fences.push({ asset: `${street}_Gate`, x: gate.x + (gate.scaleX < 0 ? GATE : 0), y: near, angle: 0, scaleX: gate.scaleX });
    const afterGate = gate.x + GATE, remaining = right - afterGate;
    // Share the gate's end post when there is room for a complete first span.
    if (remaining >= SPAN - POST + SPAN / 2) {
        fences.push({ asset: `${street}_Span`, x: afterGate - POST, y: near, angle: 0, sharedPost: true });
        line(street, afterGate - POST + SPAN, near, 0, remaining + POST - SPAN);
    } else line(street, afterGate, near, 0, remaining);
    line(street, right, near, Math.PI / 2, far - near);
    line(rear, right, far, Math.PI, right - left, rear !== street);
    line(street, left, far, -Math.PI / 2, far - near, rear !== street);

    const beds = depth < 12 ? [] : Array.from({ length: Math.floor((2 * w - 2) / 1.6) }, (_, i) => ({
        x: -w + 1.3 + i * 1.6, y: front + depth * .72, hw: .45, hd: Math.min(depth * .18, depth * .28 - (depth > 15 ? 3.3 : .3))
    }));
    const walk = door.y > near + .06 ? { from: { x: gate.wicket, y: near }, to: door } : undefined;
    const occupied = [...beds, { x: 0, y: -.55 * prop.scale, hw: (spec.width / 2 + .65) * prop.scale, hd: (spec.depth / 2 + .8) * prop.scale }];
    if (walk) occupied.push({ x: (gate.wicket + door.x) / 2, y: (near + door.y) / 2, hw: Math.abs(gate.wicket - door.x) / 2 + .41, hd: (door.y - near) / 2 + .35 });
    const place = (asset: YardAsset, x: number, y: number, angle = 0) => {
        const [x0, y0, , x1, y1] = yardBounds(asset), swap = angle !== 0;
        const hw = (swap ? y1 - y0 : x1 - x0) / 2, hd = (swap ? x1 - x0 : y1 - y0) / 2;
        if (x - hw < left + .2 || x + hw > right - .2 || y - hd < near + .2 || y + hd > far - .2
            || occupied.some(o => Math.abs(o.x - x) < o.hw + hw + .2 && Math.abs(o.y - y) < o.hd + hd + .2)
            || contourInLessonReserve(quad(at(x, y), rotation, hw, hd))) return false;
        props.push({ asset, x, y, angle }); occupied.push({ x, y, hw, hd });
        return true;
    };
    if (depth > 15) place('YardShed', w - 2.2, back - 1.85);
    const optional: Array<[YardAsset, number]> = [['YardBathhouse', .25], ['YardGreenhouse', .33], ['YardWell', .28], ['WoodPile', .40]];
    for (const [asset, chance] of optional) {
        if (roll() >= chance) continue;
        const side = roll() < .5 ? -1 : 1;
        for (const y of [back - 1.8, back - 2.8, front + depth * .5, front + depth * .43, front + depth * .37, front + 1.3]) {
            if ([side * (w - 2), -side * (w - 2), 0].some(x => place(asset, x, y) || (asset === 'YardGreenhouse' && place(asset, x, y, Math.PI / 2)))) break;
        }
    }
    const safeFences = fences.filter(item => yardModuleBoxes(item).every(([x0, y0, , x1, y1]) =>
        !contourInLessonReserve(quad(at((x0 + x1) / 2, (y0 + y1) / 2), rotation, (x1 - x0) / 2, (y1 - y0) / 2))));
    return { fences: safeFences, props, beds, walk };
}
