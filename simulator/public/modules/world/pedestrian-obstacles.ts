import { quad, segmentNearPolygon } from '../environment/training/decal-geometry.js';
import { distanceToSegment, insidePolygon, type Point2 } from '../environment/training/geography.js';
import type { TrainingLayout } from '../environment/training/layout.js';
import { footprintRect } from '../environment/training/settlement-policy.js';
import { yardFrame, yardModuleBoxes, yardStructures, yardsOf } from '../environment/training/yards.js';
import { TRAINING_TREE_BOUNDS } from '../environment/obstacles/trees-ru.js';
import { propFootprints } from './prop-footprints.js';

export type Solid = Point2 & { r: number; points?: Point2[]; doorClearance?: true };
const SOLID_TYPES: ReadonlySet<string> = new Set(['tree', 'building', 'house', 'warehouse', 'station', 'water-tower', 'barn', 'silo', 'church', 'fire-station',
    'police-station', 'school', 'hospital', 'restaurant', 'mall', 'office', 'gas-station', 'bus-stop', 'hangar', 'greenhouse', 'power-pylon', 'containers', 'rocks', 'solar', 'gantry-crane', 'garages']);
export const SOLID_SHRINK = .85;

export function solidsOf(layout: Pick<TrainingLayout, 'objects'> & Partial<Pick<TrainingLayout, 'seed' | 'profile' | 'districts' | 'town' | 'paths' | 'water'>>): Solid[] {
    const polygon = ({ x, y }: Point2, points: Point2[]): Solid => ({ x, y, points, r: Math.max(...points.map(p => Math.hypot(p.x - x, p.y - y))) });
    const solids = layout.objects.flatMap((o, slot): Solid[] => {
        if (!SOLID_TYPES.has(o.type)) return [];
        const footprints = propFootprints(o, ((layout.seed ?? 0) + slot) % 6);
        if (footprints.length) return footprints.map(points => ({ ...polygon(o, points), doorClearance: true }));
        const rect = footprintRect(o);
        if (rect) return [{ ...polygon(o, quad(o, o.rotation ?? 0, rect.hw * o.scale, rect.hd * o.scale)), doorClearance: true }];
        const tree = o.type === 'tree' ? TRAINING_TREE_BOUNDS[o.variant ?? 0] : undefined;
        return [{ x: o.x, y: o.y, r: tree ? tree.trunk * o.scale + .06 : o.radius * SOLID_SHRINK + .06 }];
    });
    if (layout.town || (layout.paths && layout.water)) {
        const { objects, town, paths = [], water = [] } = layout;
        for (const yard of yardsOf({ objects, town, paths, water })) {
            const at = yardFrame(yard.prop), rotation = yard.prop.rotation ?? 0;
            const { fences, props } = yardStructures(yard, layout);
            for (const part of [...fences, ...props]) for (const [x0, y0, , x1, y1] of yardModuleBoxes(part)) {
                const centre = at((x0 + x1) / 2, (y0 + y1) / 2);
                solids.push(polygon(centre, quad(centre, rotation, (x1 - x0) / 2, (y1 - y0) / 2)));
            }
        }
    }
    for (const parking of layout.town?.parking ?? []) {
        for (const car of parking.cars) solids.push(polygon(car, car.contour));
        for (const curb of parking.curbs) solids.push(polygon(curb, curb.points));
    }
    return solids;
}

/** Push a point out along the nearest edge of the same footprint used by the route planner. */
export function outsideSolid(point: Point2, solid: Solid): Point2 {
    const dx = point.x - solid.x, dy = point.y - solid.y, distance = Math.hypot(dx, dy);
    if (distance >= solid.r) return point;
    if (!solid.points) {
        const reach = solid.r + .002;
        return distance > 1e-6
            ? { x: solid.x + dx * reach / distance, y: solid.y + dy * reach / distance }
            : { x: solid.x + reach, y: solid.y };
    }
    if (!insidePolygon(point, solid.points)) return point;
    const points = solid.points;
    let best = Infinity, out = point;
    for (const [i, a] of points.entries()) {
        const b = points[(i + 1) % points.length], d = distanceToSegment(point, a, b);
        if (d >= best) continue;
        const ex = b.x - a.x, ey = b.y - a.y, len = Math.hypot(ex, ey);
        const t = Math.max(0, Math.min(1, ((point.x - a.x) * ex + (point.y - a.y) * ey) / (len * len)));
        const q = { x: a.x + ex * t, y: a.y + ey * t };
        const nx = q.x - point.x, ny = q.y - point.y;
        out = d > 1e-6 ? { x: q.x + nx / d * .02, y: q.y + ny / d * .02 } : q;
        best = d;
    }
    return out;
}

export function outsideSolids(point: Point2, solids: readonly Solid[]): Point2 {
    for (let pass = 0; pass < 3; pass++) for (const solid of solids) point = outsideSolid(point, solid);
    return point;
}

/** Keep the longest clear prefix of a step, even when both ends are outside a thin fence. */
export function clipWalkStep(from: Point2, target: Point2, solids: readonly Solid[]): Point2 {
    const moveX = Math.abs(target.x - from.x), moveY = Math.abs(target.y - from.y);
    if (moveX + moveY === 0) return target;
    for (const solid of solids) {
        const reach = solid.r + .001;
        if (Math.abs(solid.x - from.x) >= reach + moveX || Math.abs(solid.y - from.y) >= reach + moveY
            || distanceToSegment(solid, from, target) >= reach) continue;
        const hits = (end: Point2) => solid.points ? segmentNearPolygon(from, end, solid.points, .001)
            : distanceToSegment(solid, from, end) < reach;
        if (!hits(target)) continue;
        const dx = target.x - from.x, dy = target.y - from.y;
        const at = (t: number) => ({ x: from.x + dx * t, y: from.y + dy * t });
        let low = 0, high = 1;
        for (let i = 0; i < 8; i++) {
            const t = (low + high) / 2;
            if (hits(at(t))) high = t; else low = t;
        }
        target = at(low);
    }
    return target;
}
