import { ObjectIndex, PathIndex, WaterProbe, distanceToPath, seededRandom, type Box } from './geography.js';
import type { TrainingLayout, TrainingProp } from './layout.js';
import { RoadBook } from './road-network.js';
import { canPlaceModel, distanceToRect, districtAt, footprintRect, nearestDistrict, propsClash, reserveFootprint } from './settlement-policy.js';
import type { District } from './world-plan.js';
import { inLessonReserve } from './lesson-reserve.js';
import { propTouchesParcel, someNearbyParcel } from './town-parcels.js';
import { TRAINING_TREE_BOUNDS } from '../obstacles/trees-ru.js';

/** Shared state and the placement contract of one generated map. Pure: no rendering, no randomness except the seed. */
export type Reserved = { x: number; y: number; r: number; owner?: TrainingProp };
export type Ctx = {
    layout: TrainingLayout; size: number; half: number; density: number; m: 1 | -1; hasRail: boolean;
    random: () => number; range: (lo: number, hi: number) => number; pick: <T>(items: readonly T[]) => T;
    probe: WaterProbe; book: RoadBook; index: ObjectIndex<TrainingProp>; paths: PathIndex; reserved: Reserved[]; taken: Box[];
    /** Land of a farm, the airfield or the freight yard: only that zone's own buildings (placed with its district id) may stand in it. */
    zones: Array<{ box: Box; id: string }>;
    railY: number;
    /** Полоса урока в системе координат построения (при отражённой карте - отражённая). */
    lesson: Box;
    /** x вокзала на железной дороге. */
    stationX: number;
    /** Опоры ЛЭП по порядку (после planPower().build()): охранная зона линии. */
    powerLine: TrainingProp[];
    rebuildPaths(): void; addPath(id: string): void;
    fits(p: TrainingProp, gap?: number, zoneId?: string): boolean;
    add(p: TrainingProp, gap?: number, districtId?: string): boolean;
    district(d: Omit<District, 'width' | 'depth'> & { width: number; depth: number }): District;
    count(type: TrainingProp['type']): number;
};

export function hashString(text: string): number {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return h >>> 0;
}

export function createContext(layout: TrainingLayout, density: number, m: 1 | -1, probe: WaterProbe, random: () => number, lesson: Box): Ctx {
    const { size } = layout, half = size / 2;
    const index = new ObjectIndex<TrainingProp>(layout.objects);
    const reserved: Reserved[] = [];
    const ctx: Ctx = {
        layout, size, half, density, m, hasRail: size >= 300, random, probe, index, reserved, taken: [], zones: [], railY: size * .39, stationX: m * size * .22, powerLine: [],
        lesson, paths: new PathIndex(), book: new RoadBook(layout, probe, lesson),
        range: (lo, hi) => lo + random() * (hi - lo),
        pick: items => items[Math.floor(random() * items.length)],
        rebuildPaths() { ctx.paths = new PathIndex(); for (const p of layout.paths) ctx.paths.add(p.id, p.points, p.width); },
        addPath(id) { const p = layout.paths.find(q => q.id === id); if (p) ctx.paths.add(p.id, p.points, p.width); },
        fits(p, gap = 1.2, zoneId) {
            gap = Math.max(gap, .6);
            reserveFootprint(p);
            if (!canPlaceModel(layout, p, true)) { dbg('fits:' + p.type + ':policy'); return false; }
            const r = p.radius;
            // Полоса урока чиста на всю ширину резерва (14 м от оси, LESSON_BOX), а не только на 5 м коридора: ни дома, ни дерева.
            if (inLessonReserve(p.x - r, p.x + r) || Math.hypot(p.x, p.y) < 10 + r) return false;
            if (Math.max(Math.abs(p.x), Math.abs(p.y)) + r > half - 4) { dbg('fits:' + p.type + ':edge'); return false; }
            if (ctx.index.some(p.x, p.y, r + 32 + gap, o => propsClash(p, o, gap))) { dbg('fits:' + p.type + ':near'); return false; }
            if (ctx.probe.distance(p, r + 2) < r + 2) { dbg('fits:' + p.type + ':water'); return false; }
            // Многоэтажка - прямоугольник: зазор до дорог по точкам контура (не реже 2 м) и от центра, иначе - круг.
            const rect = footprintRect(p), skip = p.type === 'station' ? (id: string) => id === 'station-walk' : undefined;
            // Центр дальше от дорог, чем описанный круг: контур проверять незачем (так проходит большинство кандидатов).
            if (ctx.paths.within(p, r + .6, skip) && (!rect || ctx.paths.clearanceRect(rect, skip, .6) < .6)) {
                dbg('fits:' + p.type + ':path');
                return false;
            }
            // Охранная зона ЛЭП: постройки не ближе 10 м к линии опор (деревья и опоры - свои правила, world-woods.ts).
            if (ctx.powerLine.length > 1 && p.type !== 'tree' && p.type !== 'power-pylon' && distanceToPath(p, ctx.powerLine) < r + 10) { dbg('fits:' + p.type + ':powerline'); return false; }
            for (const z of ctx.zones) if (z.id !== zoneId && p.x > z.box.x0 && p.x < z.box.x1 && p.y > z.box.y0 && p.y < z.box.y1) return false;
            for (const z of reserved) if (z.owner !== p && (rect ? distanceToRect(rect, z) : Math.hypot(p.x - z.x, p.y - z.y) - r) < z.r) return false;
            const groundFootprint = p.type === 'tree' ? { ...p, radius: TRAINING_TREE_BOUNDS[p.variant ?? 0].trunk * p.scale } : p;
            const reach = Math.max(r, groundFootprint.radius);
            const box = { x0: p.x - reach, x1: p.x + reach, y0: p.y - reach, y1: p.y + reach };
            // Огороженный участок держим свободным на весь резерв дерева.
            // На остальных площадках достаточно зазора до ствола.
            return !someNearbyParcel(layout, box, .15, (parcel, bounds) =>
                parcel.owner !== p && propTouchesParcel(parcel.kind === 'yard' ? p : groundFootprint, parcel.points, .15, bounds));
        },
        add(p, gap = 1.2, districtId) {
            if (!ctx.fits(p, gap, districtId)) return false;
            const id = districtId ?? p.districtId ?? districtAt(layout, p)?.id ?? nearestDistrict(layout, p)?.id;
            if (id) p.districtId = id;
            layout.objects.push(p);
            return true;
        },
        district(d) { const full = d as District; layout.districts.push(full); return full; },
        count: type => layout.objects.reduce((n, p) => n + (p.type === type ? 1 : 0), 0)
    };
    return ctx;
}

export { seededRandom };

/** Counts why candidates were rejected when a debug tool sets `globalThis.__dbg = {}`; free otherwise. */
export function dbg(key: string): void {
    const g = globalThis as { __dbg?: Record<string, number> };
    if (g.__dbg) g.__dbg[key] = (g.__dbg[key] ?? 0) + 1;
}
