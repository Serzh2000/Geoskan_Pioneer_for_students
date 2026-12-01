import { VEHICLES, type VehicleKind } from '../../world/vehicle-kinds.js';
import { boundsOverlap, distanceToPolygon, polygonBounds, polygonsNear, quad, segmentNearPolygon } from './decal-geometry.js';
import type { Box, Point2 } from './geography.js';
import type { TrainingLayout, TrainingProp } from './layout.js';
import { contourInLessonReserve } from './lesson-reserve.js';
import { footprintRect } from './settlement-policy.js';

export type Parcel = {
    kind: 'court' | 'parking' | 'school' | 'yard' | 'approach';
    points: Point2[];
    owner?: TrainingProp;
    pathId?: string;
    /** The pavement joined by an apartment entrance approach. */
    sidewalkId?: string;
};
export type Parking = {
    parcel: Parcel; roadId: string; centre: Point2; angle: number;
    bays: Point2[][]; apron: Point2[];
    curbs: Array<Point2 & { points: Point2[]; width: number; depth: number }>;
    cars: Array<Point2 & { kind: VehicleKind; heading: number; id: number; contour: Point2[] }>;
};
export type TownPlan = {
    parcels: Parcel[];
    parking: Parking[];
    fields: Array<{ parcel: Parcel; centre: Point2; angle: number }>;
};

// Contours stay fixed while the plan is populated.
const placementBoxes = new WeakMap<Point2[], ReturnType<typeof polygonBounds>>();
type ParcelCell = { parcel: Parcel; box: Box };
const parcelGrids = new WeakMap<Parcel[], { cells: Map<number, ParcelCell[]>; indexed: number }>();
const parcelCellSize = 24;
const parcelCell = (x: number, y: number) => x * 100003 + y;

export function placementBounds(points: Point2[]) {
    let box = placementBoxes.get(points);
    if (!box) { box = polygonBounds(points); placementBoxes.set(points, box); }
    return box;
}

export function forgetPlacementBounds(points: Point2[]) {
    placementBoxes.delete(points);
}

export function someNearbyParcel(layout: TrainingLayout, box: Box, margin: number, test: (parcel: Parcel, box: Box) => boolean): boolean {
    const parcels = layout.town?.parcels;
    if (!parcels?.length) return false;
    let grid = parcelGrids.get(parcels);
    if (!grid) { grid = { cells: new Map(), indexed: 0 }; parcelGrids.set(parcels, grid); }
    const cell = (value: number) => Math.floor(value / parcelCellSize);
    for (; grid.indexed < parcels.length; grid.indexed++) {
        const parcel = parcels[grid.indexed], box = placementBounds(parcel.points), entry = { parcel, box };
        for (let x = cell(box.x0); x <= cell(box.x1); x++) for (let y = cell(box.y0); y <= cell(box.y1); y++) {
            const key = parcelCell(x, y), bucket = grid.cells.get(key);
            if (bucket) bucket.push(entry); else grid.cells.set(key, [entry]);
        }
    }
    for (let x = cell(box.x0 - margin); x <= cell(box.x1 + margin); x++) for (let y = cell(box.y0 - margin); y <= cell(box.y1 + margin); y++) {
        const bucket = grid.cells.get(parcelCell(x, y));
        if (bucket?.some(entry => boundsOverlap(box, entry.box, margin) && test(entry.parcel, entry.box))) return true;
    }
    return false;
}

export function forgetParcelGrid(parcels: Parcel[]) {
    parcelGrids.delete(parcels);
}

export function propTouchesParcel(prop: TrainingProp, points: Point2[], gap = .15, box = polygonBounds(points)): boolean {
    const r = prop.radius;
    if (prop.x + r + gap < box.x0 || prop.x - r - gap > box.x1 || prop.y + r + gap < box.y0 || prop.y - r - gap > box.y1) return false;
    const rect = footprintRect(prop);
    return rect
        ? polygonsNear(points, quad(rect, Math.atan2(rect.s, rect.c), rect.hw, rect.hd), gap)
        : distanceToPolygon(prop, points) < r + gap;
}

/** A parcel can meet its own building or connect to one named route. */
export function parcelFits(layout: TrainingLayout, points: Point2[], owner?: TrainingProp, skipPath?: string, skipSidewalk = false): boolean {
    const box = polygonBounds(points), half = layout.size / 2 - 4;
    if (contourInLessonReserve(points) || Math.max(-box.x0, box.x1, -box.y0, box.y1) > half) return false;
    if (someNearbyParcel(layout, box, .15, p => (!owner || p.owner !== owner) && polygonsNear(points, p.points, .15))) return false;
    const hitsRibbon = (line: Point2[], margin: number) => {
        const left = box.x0 - margin, right = box.x1 + margin, bottom = box.y0 - margin, top = box.y1 + margin;
        for (let i = 1; i < line.length; i++) {
            const a = line[i - 1], b = line[i];
            if ((a.x < left && b.x < left) || (a.x > right && b.x > right) || (a.y < bottom && b.y < bottom) || (a.y > top && b.y > top)) continue;
            if (segmentNearPolygon(a, b, points, margin)) return true;
        }
        return false;
    };
    for (const path of layout.paths) {
        if (path.id === skipPath || (skipSidewalk && (path.id === `walk-${skipPath}-a` || path.id === `walk-${skipPath}-b`))) continue;
        const margin = path.kind === 'rail' ? path.width : path.width / 2 + .15;
        if (hitsRibbon(path.points, margin)) return false;
    }
    for (const water of layout.water) {
        if (water.kind === 'lake') {
            if (boundsOverlap(box, placementBounds(water.points), 1) && polygonsNear(points, water.points, 1)) return false;
        } else if (hitsRibbon(water.points, water.width * .53 + 1.1)) return false;
    }
    if (layout.turnarounds?.some(t => distanceToPolygon(t, points) < t.r + .4)) return false;
    const gap = skipPath && owner ? .6 : .15;
    return !layout.objects.some(p => p !== owner && p.radius > 0 && propTouchesParcel(p, points, gap, box));
}

/** Body, bumpers and mirrors of the instanced car at its actual heading. */
export function parkedCarContour(car: Point2 & { kind: VehicleKind; heading: number }): Point2[] {
    const { length, width } = VEHICLES[car.kind];
    return quad(car, car.heading, length / 2 + .08, width / 2 + .14);
}

export function stripBetween(a: Point2, b: Point2, width: number): Point2[] {
    return quad({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, Math.atan2(b.y - a.y, b.x - a.x), Math.hypot(b.x - a.x, b.y - a.y) / 2, width / 2);
}
