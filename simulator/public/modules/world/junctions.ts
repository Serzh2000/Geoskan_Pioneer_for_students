import { distanceToPolygon, distanceToSegment, insidePolygon, type Point2 } from '../environment/training/geography.js';
import { boundsOverlap, clipPolygon, polygonBounds, subtractPolygon } from '../environment/training/decal-geometry.js';
import { crossPolylines, projectOnPolyline, roadAnchors, type AnalyzedRoad, type RoadPlan } from './roads.js';

const EPS = 1e-6;
const TAU = 2 * Math.PI;
const add = (a: Point2, b: Point2, k = 1): Point2 => ({ x: a.x + k * b.x, y: a.y + k * b.y });
const diff = (a: Point2, b: Point2) => add(a, b, -1);
const dot = (a: Point2, b: Point2) => a.x * b.x + a.y * b.y;
const cross = (a: Point2, b: Point2) => a.x * b.y - a.y * b.x;
const normal = (u: Point2): Point2 => ({ x: -u.y, y: u.x });
const unit = (p: Point2): Point2 => add({ x: 0, y: 0 }, p, 1 / (Math.hypot(p.x, p.y) || 1));
const dist = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);
const lerp = (a: Point2, b: Point2, t: number) => add(a, diff(b, a), t);
function clean(points: Point2[]): Point2[] {
    const distinct = points.filter((p, i) => dist(p, points[(i + points.length - 1) % points.length]) > EPS);
    if (distinct.length < 3) return distinct;
    return distinct.filter((p, i) =>
        distanceToSegment(p, distinct[(i + distinct.length - 1) % distinct.length], distinct[(i + 1) % distinct.length]) > EPS);
}

export const SIDEWALK_WIDTH = 1.6;
export const SIDEWALK_OFFSET = 1.6;
export const STOP_DEPTH = .4;
const CROSSING_DEPTH = 4;
const CROSSING_MARGIN = 1;
const STOP_GAP = 2;

export type StationRange = [number, number];
export type PaintStripe = Point2 & { heading: number; depth: number; width: number; pieces?: Point2[][] };
export type RoadCrossing = {
    a: Point2; b: Point2; centre: Point2; stripes: PaintStripe[]; range: StationRange;
    sidewalks: [Point2, Point2]; sign: Point2; heading: number;
};
export type JunctionControl = {
    stop: PaintStripe; bumper: Point2; pole: Point2; station: number; heading: number;
    crossing?: RoadCrossing;
};
export type Approach = {
    id: string; junction: number; road: number; station: number; side: 1 | -1;
    end: number; limit: number; cut: number; angle: number;
    edges: [number, number]; control?: JunctionControl;
};
type Section = { p: Point2; n: Point2 };
type Profile = { road: AnalyzedRoad; frames: Section[] };
type EdgePoint = Point2 & { t: number };
type Corner = { points: Point2[]; normals: Point2[]; from: number; to: number; radius?: number; centre?: Point2 };
export type JunctionShape = {
    approaches: Approach[];
    patches: Point2[][];
    corners: Corner[];
    /** Seam stations remain distinguishable through a closed road's station zero. */
    seams: Array<{ road: number; points: [Point2, Point2] }>;
};
export type RoadStrip = {
    road: number; range: StationRange; start?: Approach; finish?: Approach;
};
export type RoadGeometry = {
    profiles: Profile[]; junctions: JunctionShape[]; strips: RoadStrip[][]; approaches: Map<string, Approach>;
    carriagewayAt(p: Point2, margin?: number): { road: number; junction: number } | undefined;
};
export type WalkSection = { inner: Point2; centre: Point2; outer: Point2 };
export type JunctionWalkway = { id: string; sections: WalkSection[] };

export const sidewalkId = (id: string, side: number) => `walk-${id}-${side > 0 ? 'a' : 'b'}`;

// The mitered sections are sampled by station for the asphalt, pavements, markings and lanes.
function profileOf(road: AnalyzedRoad): Profile {
    const last = road.points.length - 1;
    const frames = road.points.map((p, i) => {
        const a = road.points[i ? i - 1 : road.closed ? last - 1 : 0];
        const b = road.points[i < last ? i + 1 : road.closed ? 1 : last];
        const before = normal(unit(diff(p, a))), after = normal(unit(diff(b, p)));
        const m = unit(add(before, after));
        return { p, n: add({ x: 0, y: 0 }, m, 1 / Math.max(.5, dot(m, i || road.closed ? before : after))) };
    });
    return { road, frames };
}

export function roadSection(profile: Profile, s: number): Section {
    const { road, frames } = profile;
    const station = road.closed && (s < 0 || s > road.length)
        ? ((s % road.length) + road.length) % road.length : Math.max(0, Math.min(road.length, s));
    let lo = 0, hi = road.lengths.length - 1;
    while (hi - lo > 1) {
        const m = (lo + hi) >>> 1;
        if (road.lengths[m] <= station) lo = m;
        else hi = m;
    }
    const t = (station - road.lengths[lo]) / (road.lengths[hi] - road.lengths[lo] || 1);
    return { p: lerp(frames[lo].p, frames[hi].p, t), n: lerp(frames[lo].n, frames[hi].n, t) };
}

export function roadPoint(profile: Profile, s: number, offset: number): Point2 {
    const { p, n } = roadSection(profile, s);
    return add(p, n, offset);
}

export function roadStations(profile: Profile, from: number, to: number, step = Infinity): number[] {
    const { road } = profile;
    const base = road.lengths.filter(s => s > from + EPS && s < to - EPS);
    if (road.closed && to > road.length) {
        base.push(...road.lengths.map(s => s + road.length).filter(s => s > Math.max(from, road.length) + EPS && s < to - EPS));
    }
    if (road.closed && from < 0) {
        base.unshift(...road.lengths.slice(0, -1).map(s => s - road.length).filter(s => s > from + EPS && s < Math.min(0, to) - EPS));
    }
    const cuts = [from, ...base, to];
    return cuts.flatMap((s, i) => {
        if (!i) return [s];
        const a = cuts[i - 1], count = Math.max(1, Math.ceil((s - a) / step));
        return Array.from({ length: count }, (_, k) => a + (s - a) * (k + 1) / count);
    });
}

export function approachId(junction: number, road: number, side: number): string {
    return `${junction}:${road}:${side}`;
}

function edge(profile: Profile, a: Approach, side: number, to: number, from = 0): EdgePoint[] {
    const s = a.station, start = s + a.side * from, end = s + a.side * to;
    const stations = roadStations(profile, Math.min(start, end), Math.max(start, end));
    if (a.side < 0) stations.reverse();
    return stations.map(station => ({
        ...roadPoint(profile, station, profile.road.width / 2 * side * a.side),
        t: (station - s) * a.side
    }));
}

function intersect(a: Point2, u: Point2, b: Point2, v: Point2): [number, number] | undefined {
    const d = cross(u, v);
    if (Math.abs(d) < EPS) return;
    const ab = diff(b, a);
    return [cross(ab, v) / d, cross(ab, u) / d];
}

function arcBetween(a: EdgePoint[], b: EdgePoint[], radius: number): Corner | undefined {
    let best: Corner | undefined;
    for (let i = 1; i < a.length; i++) for (let j = 1; j < b.length; j++) {
        const p = a[i - 1], q = b[j - 1];
        const u = diff(a[i], p), v = diff(b[j], q);
        const n = normal(unit(u)), m = normal(unit(v));
        const delta = Math.atan2(cross(u, v), dot(u, v));
        if (delta <= .015 || delta >= Math.PI - .015) continue;
        const hit = intersect(add(p, n, radius), u, add(q, m, -radius), v);
        if (!hit || hit.some(t => t < -EPS || t > 1 + EPS)) continue;
        const [t, w] = hit;
        const from = p.t + t * (a[i].t - p.t), to = q.t + w * (b[j].t - q.t);
        if (best && from + to >= best.from + best.to) continue;
        const centre = add(add(p, u, t), n, radius);
        const sweep = Math.PI - delta;
        const count = radius > 0 ? Math.ceil(sweep / (2 * Math.acos(1 - .02 / radius))) : 1;
        const angle = Math.atan2(-n.y, -n.x);
        const normals = Array.from({ length: count + 1 }, (_, k) => {
            const phi = angle - sweep * k / count;
            return { x: -Math.cos(phi), y: -Math.sin(phi) };
        });
        const points = normals.map(out => add(centre, out, -radius));
        best = { from, to, points, normals, radius, centre };
    }
    return best;
}

function area(poly: Point2[]): number {
    return poly.reduce((sum, p, i) => sum + cross(diff(p, poly[0]), diff(poly[(i + 1) % poly.length], poly[0])), 0) / 2;
}

function simple(poly: Point2[]): boolean {
    if (poly.length < 3 || area(poly) <= EPS) return false;
    for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        for (let j = i + 2; j < poly.length; j++) {
            if (i === 0 && j === poly.length - 1) continue;
            const p = poly[j], q = poly[(j + 1) % poly.length];
            const hit = intersect(a, diff(b, a), p, diff(q, p));
            if (hit?.every(t => t >= -EPS && t <= 1 + EPS)
                || distanceToSegment(p, a, b) < EPS || distanceToSegment(a, p, q) < EPS) return false;
        }
    }
    return true;
}

function continuousEdge(a: Approach, b: Approach, left: EdgePoint[], right: EdgePoint[]): Corner {
    const p = left[0], q = right[0];
    const outward = (u: Point2) => normal(unit(u));
    if (a.road === b.road || dist(p, q) < .02) {
        return { from: 0, to: 0, points: [p, q], normals: [outward(diff(left[1], p)), outward(diff(q, right[1]))] };
    }
    // The outside of a T can be two stitched centerlines of different widths. Taper the kerb between them.
    const from = Math.min(3, a.limit), to = Math.min(3, b.limit);
    const at = (edge: EdgePoint[], t: number) => {
        const i = edge.findIndex(p => p.t >= t - EPS);
        const a = edge[Math.max(0, i - 1)], b = edge[i < 0 ? edge.length - 1 : i];
        return lerp(a, b, (t - a.t) / (b.t - a.t || 1));
    };
    const start = at(left, from), end = at(right, to), scale = dist(start, end) / 3;
    const u = unit(diff(p, start)), v = unit(diff(end, q));
    const p1 = add(start, u, scale), p2 = add(end, v, -scale);
    const points: Point2[] = [], normals: Point2[] = [];
    for (let i = 0; i <= 8; i++) {
        const t = i / 8;
        const a = lerp(start, p1, t), b = lerp(p1, p2, t), c = lerp(p2, end, t);
        const x = lerp(a, b, t), y = lerp(b, c, t);
        points.push(lerp(x, y, t));
        normals.push(outward(diff(x, y)));
    }
    return { from, to, points, normals };
}

function rounded(approaches: Approach[], profiles: Profile[], radius: number): JunctionShape | undefined {
    const corners: Corner[] = [];
    for (let i = 0; i < approaches.length; i++) {
        const a = approaches[i], b = approaches[(i + 1) % approaches.length];
        const sector = (b.angle - a.angle + TAU) % TAU;
        const ap = profiles[a.road], bp = profiles[b.road];
        if (sector >= Math.PI - .015) {
            if (sector > Math.PI + .015 && a.road !== b.road) return;
            const left = edge(ap, a, 1, a.limit), right = edge(bp, b, -1, b.limit);
            corners.push(continuousEdge(a, b, left, right));
            continue;
        }
        // At an obtuse unequal-width X, one tangency may lie behind the intersection of the axes.
        // That edge still exists on a through road. An approach that ends at the node cannot extend into it.
        const back = (approach: Approach) => {
            const other = approaches.find(b => b.road === approach.road && b.side !== approach.side);
            return other ? -Math.min(other.limit, profiles[approach.road].road.width) : 0;
        };
        const left = edge(ap, a, 1, a.limit, back(a)), right = edge(bp, b, -1, b.limit, back(b));
        const corner = arcBetween(left, right, radius);
        if (!corner) return;
        corners.push(corner);
    }
    approaches.forEach((a, i) => {
        a.edges = [corners[(i + corners.length - 1) % corners.length].to, corners[i].from];
        a.cut = Math.max(...a.edges, .01);
    });
    const seams: JunctionShape['seams'] = [];
    const contour: Point2[] = [];
    approaches.forEach((a, i) => {
        const p = profiles[a.road], b = approaches[(i + 1) % approaches.length], corner = corners[i];
        const left = edge(p, a, 1, a.cut, Math.min(0, corner.from));
        const right = edge(profiles[b.road], b, -1, b.cut, Math.min(0, corner.to));
        const seam = a.station + a.side * a.cut, half = p.road.width / 2 * a.side;
        seams.push({ road: a.road, points: [roadPoint(p, seam, -half), roadPoint(p, seam, half)] });
        contour.push(...left.filter(q => q.t > corner.from + EPS).reverse(), ...corner.points,
            ...right.filter(q => q.t > corner.to + EPS));
    });
    const polygon = clean(contour);
    if (!simple(polygon)) return;
    return { approaches, corners, patches: [polygon], seams };
}

function offsetCells(profile: Profile, from: number, to: number, left: number, right: number): Point2[][] {
    const stations = roadStations(profile, from, to);
    return stations.slice(1).map((s, i) => {
        const a = stations[i];
        return [roadPoint(profile, a, left), roadPoint(profile, s, left),
            roadPoint(profile, s, right), roadPoint(profile, a, right)];
    }).filter(poly => area(poly) > EPS);
}

export function roadCells(profile: Profile, from: number, to: number, half = profile.road.width / 2): Point2[][] {
    return offsetCells(profile, from, to, -half, half);
}

function outsideCells(polygon: Point2[], cells: Point2[][]): Point2[][] {
    return cells.reduce((remains, cell) => remains.flatMap(p => subtractPolygon(p, cell)), [polygon]);
}

/** Recover outer rings from the partition. Shared sides cancel after splitting at the partition vertices. */
function mergeFaces(faces: Point2[][]): Point2[][] {
    const key = (p: Point2) => `${Math.round(p.x * 1e5)},${Math.round(p.y * 1e5)}`;
    const vertices = new Map(faces.flat().map(p => [key(p), p]));
    const sides = new Map<string, [string, string]>();
    for (const face of faces) for (let i = 0; i < face.length; i++) {
        const a = face[i], b = face[(i + 1) % face.length];
        const d = diff(b, a), len = dot(d, d);
        if (len < EPS * EPS) continue;
        const cuts = [...vertices].flatMap(([id, p]) => {
            const t = dot(diff(p, a), d) / len;
            return t >= -EPS && t <= 1 + EPS && distanceToSegment(p, a, b) < EPS ? [{ id, t }] : [];
        }).sort((a, b) => a.t - b.t);
        for (let j = 1; j < cuts.length; j++) {
            const a = cuts[j - 1].id, b = cuts[j].id;
            if (!sides.delete(`${b}:${a}`)) sides.set(`${a}:${b}`, [a, b]);
        }
    }
    const next = new Map<string, string>();
    for (const [a, b] of sides.values()) {
        if (next.has(a)) return faces;
        next.set(a, b);
    }
    const contours: Point2[][] = [];
    while (next.size) {
        const start = next.keys().next().value!;
        let at = start;
        const contour: Point2[] = [];
        do {
            contour.push(vertices.get(at)!);
            const to = next.get(at);
            if (!to) return faces;
            next.delete(at);
            at = to;
        } while (at !== start);
        const outline = clean(contour);
        if (!simple(outline)) return faces; // A hole or a pinched ring keeps the disjoint triangulation.
        contours.push(outline);
    }
    return contours;
}

/** Irregular merges use the union of the actual short ribbons, partitioned into disjoint faces. */
function merged(approaches: Approach[], profiles: Profile[]): JunctionShape {
    const patches: Point2[][] = [];
    const seams: JunctionShape['seams'] = [];
    const boundaries = approaches.map(a => [-1, 1].map(side => edge(profiles[a.road], a, side, a.limit)));
    const overlapEnd = (index: number) => {
        let limit = 0;
        for (const left of boundaries[index]) for (let j = 0; j < boundaries.length; j++) {
            if (approaches[j].road === approaches[index].road) continue;
            for (const right of boundaries[j]) for (let m = 1; m < left.length; m++) for (let n = 1; n < right.length; n++) {
                const p = left[m - 1], q = right[n - 1];
                const hit = intersect(p, diff(left[m], p), q, diff(right[n], q));
                if (!hit?.every(t => t >= -EPS && t <= 1 + EPS)) continue;
                limit = Math.max(limit, p.t + (left[m].t - p.t) * hit[0]);
            }
        }
        return limit;
    };
    for (const [i, a] of approaches.entries()) {
        const profile = profiles[a.road], half = profile.road.width / 2;
        a.cut = Math.min(a.limit, Math.max(half + 2, 5, overlapEnd(i) + .02));
        a.edges = [a.cut, a.cut];
        const s = a.station + a.side * a.cut;
        seams.push({ road: a.road, points: [roadPoint(profile, s, -half), roadPoint(profile, s, half)] });
        for (const poly of roadCells(profile, Math.min(s, a.station), Math.max(s, a.station), half)) {
            let rest = [poly];
            for (const patch of patches) {
                const box = polygonBounds(patch);
                rest = rest.flatMap(p => boundsOverlap(box, polygonBounds(p)) ? subtractPolygon(p, patch) : [p]);
            }
            patches.push(...rest);
        }
    }
    return { approaches, patches: mergeFaces(patches), corners: [], seams };
}

export function stripePolygon(stripe: PaintStripe): Point2[] {
    const u = { x: Math.cos(stripe.heading), y: Math.sin(stripe.heading) }, n = normal(u);
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([s, v]) =>
        add(add(stripe, u, s * stripe.depth / 2), n, v * stripe.width / 2));
}

export function crossingAt(profile: Profile, station: number, side: number): RoadCrossing | undefined {
    const road = profile.road, half = road.width / 2, { p, n } = roadSection(profile, station);
    const outward = unit(add({ x: 0, y: 0 }, n, side));
    const axis = { x: outward.y, y: -outward.x };
    const heading = Math.atan2(-axis.y, -axis.x);
    const range: StationRange = [station - CROSSING_DEPTH / 2, station + CROSSING_DEPTH / 2];
    if (!road.closed && (range[0] < 0 || range[1] > road.length)) return;
    const cells = roadCells(profile, range[0] - 1, range[1] + 1);
    const count = Math.floor(road.width + .6);
    const stripes: PaintStripe[] = Array.from({ length: count }, (_, i) => ({
        ...add(p, outward, i - (count - 1) / 2), heading, width: .4, depth: CROSSING_DEPTH
    }));
    for (const stripe of stripes) {
        const polygon = stripePolygon(stripe);
        if (!outsideCells(polygon, cells).length) continue;
        stripe.pieces = cells.flatMap(cell => {
            const piece = clipPolygon(polygon, cell);
            return piece.length ? [piece] : [];
        });
        if (!stripe.pieces.length || !stripe.pieces.some(poly => distanceToPolygon(stripe, poly) < EPS)) return;
    }
    const a = roadPoint(profile, station, half * side), b = roadPoint(profile, station, -half * side);
    const off = half + SIDEWALK_OFFSET;
    return { a, b, centre: p, stripes, range,
        sidewalks: [roadPoint(profile, station, off * side), roadPoint(profile, station, -off * side)],
        sign: roadPoint(profile, station + side * CROSSING_DEPTH / 2, side * (half + 1)), heading };
}

function overlaps(poly: Point2[], patch: Point2[]): boolean {
    if (!boundsOverlap(polygonBounds(poly), polygonBounds(patch))) return false;
    if (poly.some(p => insidePolygon(p, patch)) || patch.some(p => insidePolygon(p, poly))) return true;
    return poly.some((a, i) => patch.some((p, j) =>
        intersect(a, diff(poly[(i + 1) % poly.length], a), p, diff(patch[(j + 1) % patch.length], p))
            ?.every(t => t > EPS && t < 1 - EPS)));
}

const cache = new WeakMap<RoadPlan, RoadGeometry>();

function carriagewayIndex(plan: RoadPlan, profiles: Profile[], junctions: JunctionShape[], strips: RoadStrip[][]): RoadGeometry['carriagewayAt'] {
    type Piece = { road: number; junction: number; poly: Point2[]; box: ReturnType<typeof polygonBounds> };
    const grid = new Map<string, Piece[]>(), cell = 24;
    const add = (poly: Point2[], road: number, junction: number) => {
        const box = polygonBounds(poly), piece = { road, junction, poly, box };
        for (let x = Math.floor(box.x0 / cell); x <= Math.floor(box.x1 / cell); x++) {
            for (let y = Math.floor(box.y0 / cell); y <= Math.floor(box.y1 / cell); y++) {
                const key = `${x}:${y}`;
                (grid.get(key) ?? grid.set(key, []).get(key)!).push(piece);
            }
        }
    };
    strips.forEach((list, i) => list.forEach(s => roadCells(profiles[i], ...s.range).forEach(poly => add(poly, i, -1))));
    junctions.forEach((j, i) => j.patches.forEach(poly => add(poly, plan.junctions[i].arms[0].road, i)));
    return (p, margin = 0) => {
        for (let x = Math.floor((p.x - margin) / cell); x <= Math.floor((p.x + margin) / cell); x++) {
            for (let y = Math.floor((p.y - margin) / cell); y <= Math.floor((p.y + margin) / cell); y++) {
                for (const item of grid.get(`${x}:${y}`) ?? []) {
                    const { box, poly } = item;
                    if (p.x < box.x0 - margin || p.x > box.x1 + margin || p.y < box.y0 - margin || p.y > box.y1 + margin) continue;
                    if (insidePolygon(p, poly) || distanceToPolygon(p, poly) <= margin + EPS) return item;
                }
            }
        }
    };
}

export function roadGeometry(plan: RoadPlan): RoadGeometry {
    const cached = cache.get(plan);
    if (cached) return cached;
    const profiles = plan.roads.map(profileOf);
    const byJunction = plan.junctions.map((): Approach[] => []);
    const approaches = new Map<string, Approach>();
    const pairs = profiles.map((profile, roadIndex) => {
        const anchors = roadAnchors(plan, roadIndex);
        return anchors.slice(1).map((b, i) => {
            const a = anchors[i], length = b.s - a.s;
            const make = (near: typeof a, far: typeof b, side: 1 | -1) => {
                if (near.junction < 0 || length < EPS) return;
                const s = near.s;
                const dir = diff(roadPoint(profile, s + side * Math.min(.25, length), 0), roadPoint(profile, s, 0));
                const id = approachId(near.junction, roadIndex, side);
                const limit = Math.max(.01, far.junction < 0 ? length - .02 : length * .5 - .02);
                const approach: Approach = { id, junction: near.junction, road: roadIndex, station: s, side,
                    end: far.s, limit, cut: 0, angle: Math.atan2(dir.y, dir.x), edges: [0, 0] };
                approaches.set(id, approach);
                byJunction[near.junction].push(approach);
                return approach;
            };
            return { road: roadIndex, range: [a.s, b.s] as StationRange, start: make(a, b, 1), finish: make(b, a, -1) };
        });
    });
    const junctions = byJunction.map(list => {
        list.sort((a, b) => a.angle - b.angle);
        const yard = list.some(a => profiles[a.road].road.hierarchy === 'lane');
        if (list.length >= 2) for (const radius of yard ? [3, 2.5, 1.5, 0] : [6, 4, 3, 1.5, 0]) {
            const shape = rounded(list, profiles, radius);
            if (shape) return shape;
        }
        return merged(list, profiles);
    });
    const strips = pairs.map(list => list.map(edge => ({
        ...edge, range: [edge.range[0] + (edge.start?.cut ?? 0), edge.range[1] - (edge.finish?.cut ?? 0)] as StationRange
    })));
    const patches = junctions.flatMap(j => j.patches.map(poly => ({ poly, box: polygonBounds(poly) })));
    const roadBoxes = plan.roads.map(r => polygonBounds(r.points));
    const roadCellsByIndex = profiles.map(p => roadCells(p, 0, p.road.length).map(poly => ({ poly, box: polygonBounds(poly) })));
    const walks = (plan.paths ?? []).filter(p => p.kind === 'footpath' && p.points.length > 1);
    const namedWalks = new Set(walks.map(p => p.id));
    const otherWalks = walks.filter(p => !/^walk-.+-[ab]$/.test(p.id) && p.points.length <= 12)
        .map(path => ({ path, box: polygonBounds(path.points) }));
    const walksAtJunction = junctions.map(j => j.approaches.some(a => {
        const id = profiles[a.road].road.id;
        return namedWalks.has(sidewalkId(id, 1)) || namedWalks.has(sidewalkId(id, -1));
    }));
    for (const list of strips) for (const strip of list) {
        const profile = profiles[strip.road], half = profile.road.width / 2;
        if (!strip.start && !strip.finish) continue;
        const occupied = (poly: Point2[]) => {
            const box = polygonBounds(poly);
            if (patches.some(p => boundsOverlap(p.box, box) && overlaps(poly, p.poly))) return true;
            return profiles.some((other, index) => index !== strip.road
                && boundsOverlap(roadBoxes[index], box, other.road.width / 2 + 2)
                && roadCellsByIndex[index].some(q => boundsOverlap(q.box, box) && clipPolygon(poly, q.poly).length));
        };
        for (const a of [strip.start, strip.finish]) {
            if (!a || junctions[a.junction].approaches.length < 3) continue;
            const end = a.side > 0 ? strip.range[1] : strip.range[0];
            const room = Math.min(a.limit - a.cut, Math.abs(end - a.station) - a.cut - 4.5);
            const seam = a.station + a.side * a.cut;
            const at = (d: number) => seam + a.side * d;
            const crossingFrom = CROSSING_MARGIN + CROSSING_DEPTH / 2;
            const crossingShifts: number[] = [];
            if (walksAtJunction[a.junction]) {
                for (let shift = 0; shift <= 8; shift += .5) crossingShifts.push(shift);
            } else if (room >= 8.2) {
                const section = roadStations(profile, Math.min(at(crossingFrom), at(crossingFrom + 8)),
                    Math.max(at(crossingFrom), at(crossingFrom + 8))).map(s => roadPoint(profile, s, 0));
                const box = polygonBounds(section);
                for (const walk of otherWalks) {
                    if (!boundsOverlap(box, walk.box, EPS)) continue;
                    for (const p of crossPolylines(section, walk.path.points)) {
                        const hit = projectOnPolyline(profile.road.points, profile.road.lengths, p);
                        crossingShifts.push((hit.s - seam) * a.side - crossingFrom);
                    }
                }
                crossingShifts.sort((a, b) => a - b);
            }
            // Leave room for a complete 4 m crossing and a vehicle behind each opposing stop.
            for (const withCrossing of [true, false]) {
                const shifts = withCrossing ? crossingShifts : Array.from({ length: 17 }, (_, i) => i / 2);
                for (const shift of shifts) {
                    const stop = (withCrossing ? CROSSING_MARGIN + CROSSING_DEPTH + STOP_GAP : 2) + shift;
                    if (shift < -EPS || stop + STOP_DEPTH + .8 > room) continue;
                    const crossing = withCrossing ? crossingAt(profile, at(crossingFrom + shift), a.side) : undefined;
                    if (withCrossing && (!crossing || crossing.stripes.some(stripe => (stripe.pieces ?? [stripePolygon(stripe)]).some(occupied)))) continue;
                    const station = at(stop + STOP_DEPTH);
                    const axis = unit(diff(roadPoint(profile, station, 0), roadPoint(profile, at(stop), 0)));
                    const heading = Math.atan2(-axis.y, -axis.x);
                    const stripe: PaintStripe = {
                        ...roadPoint(profile, at(stop + STOP_DEPTH / 2), a.side * (half - .31) / 2),
                        heading, width: half - .31, depth: STOP_DEPTH
                    };
                    const pole = roadPoint(profile, at(stop + STOP_DEPTH + .8), a.side * (half + 1));
                    const base: PaintStripe = { ...pole, heading, width: .36, depth: .36 };
                    const stopPoly = stripePolygon(stripe), basePoly = stripePolygon(base);
                    const s0 = Math.min(at(stop), station) - 1, s1 = Math.max(at(stop), station) + 1;
                    const halfLane: StationRange = a.side > 0 ? [0, half - .26] : [.26 - half, 0];
                    const walk = [half + .8, half + 2.4];
                    const sidewalk = [a.side * walk[a.side > 0 ? 0 : 1], a.side * walk[a.side > 0 ? 1 : 0]] as const;
                    if (occupied(stopPoly) || occupied(basePoly)
                        || outsideCells(stopPoly, offsetCells(profile, s0, s1, ...halfLane)).length
                        || outsideCells(basePoly, offsetCells(profile, s0, s1 + 1, ...sidewalk)).length) continue;
                    const bumper = roadPoint(profile, station, a.side * half / 2);
                    a.control = { stop: stripe, pole, station, bumper, heading, crossing };
                    break;
                }
                if (a.control) break;
            }
        }
    }
    const geometry = { profiles, junctions, strips, approaches, carriagewayAt: carriagewayIndex(plan, profiles, junctions, strips) };
    cache.set(plan, geometry);
    return geometry;
}

export function onJunction(shape: JunctionShape, p: Point2, margin = 0): boolean {
    return shape.patches.some(poly => insidePolygon(p, poly) || (margin > 0 && distanceToPolygon(p, poly) < margin));
}

const walkRow = (kerb: Point2, n: Point2, room = Infinity): WalkSection => {
    const offset = (d: number) => add(kerb, n, Math.min(d, room));
    const inner = offset(SIDEWALK_OFFSET - SIDEWALK_WIDTH / 2), outer = offset(SIDEWALK_OFFSET + SIDEWALK_WIDTH / 2);
    return { inner, outer, centre: lerp(inner, outer, .5) };
};

/** The same sidewalk rows drive the paving mesh and the pedestrian graph. */
export function junctionWalkways(plan: RoadPlan): { replace: Set<string>; walks: JunctionWalkway[] } {
    const geometry = roadGeometry(plan);
    const ids = new Set((plan.paths ?? []).filter(p => p.kind === 'footpath').map(p => p.id));
    const replace = new Set<string>(), walks: JunctionWalkway[] = [];
    const hasWalk = (a: Approach, side: number) => ids.has(sidewalkId(plan.roads[a.road].id, a.side * side));
    const needsWalk = (a: Approach, side: number) => hasWalk(a, side) || !!a.control?.crossing || (side > 0 && !!a.control);
    const corners = geometry.junctions.flatMap(j => j.corners.flatMap((corner, i) => {
        const a = j.approaches[i], b = j.approaches[(i + 1) % j.approaches.length];
        return needsWalk(a, 1) || needsWalk(b, -1) ? [{ a, b, corner }] : [];
    }));
    const cornerSides = new Set(corners.flatMap(({ a, b }) => [`${a.id}:1`, `${b.id}:-1`]));
    const roadsideRow = (road: number, s: number, side: number) => {
        const p = geometry.profiles[road], half = p.road.width / 2;
        const { n } = roadSection(p, s);
        return walkRow(roadPoint(p, s, half * side), add({ x: 0, y: 0 }, n, side));
    };
    const roadside = (road: number, from: number, to: number, side: number) => {
        return roadStations(geometry.profiles[road], from, to, 2).map(s => roadsideRow(road, s, side));
    };
    for (const strips of geometry.strips) for (const strip of strips) {
        const [from, to] = strip.range;
        for (const side of [-1, 1]) {
            const id = sidewalkId(plan.roads[strip.road].id, side);
            if (ids.has(id)) {
                replace.add(id);
                if (to - from > EPS) walks.push({ id, sections: roadside(strip.road, from, to, side) });
                continue;
            }
            const reach = (a: Approach | undefined, seam: number) => {
                if (!a) return seam;
                const aroundCorner = cornerSides.has(`${a.id}:${side * a.side}`);
                const control = needsWalk(a, side * a.side) ? a.control : undefined;
                const road = plan.roads[a.road];
                const pole = control ? projectOnPolyline(road.points, road.lengths, control.pole).s : seam;
                const extension = Math.max(aroundCorner ? 4 : 0, control ? Math.abs(pole - seam) + 1.4 : 0);
                return Math.max(from, Math.min(to, seam + a.side * extension));
            };
            const start = reach(strip.start, from), finish = reach(strip.finish, to);
            // A short block can be reached from both junctions. Lay a single continuous strip there.
            if (start >= finish && to - from > EPS) {
                walks.push({ id: `walk-approach-${strip.start?.id ?? strip.finish?.id}:${side}`,
                    sections: roadside(strip.road, from, to, side) });
            } else {
                if (start - from > EPS) walks.push({ id: `walk-approach-${strip.start!.id}:${side}`,
                    sections: roadside(strip.road, from, start, side) });
                if (to - finish > EPS) walks.push({ id: `walk-approach-${strip.finish!.id}:${side}`,
                    sections: roadside(strip.road, finish, to, side) });
            }
        }
    }
    for (const { a, b, corner: c } of corners) {
        const tail = (a: Approach, t: number, side: number, reverse: boolean) => {
            const s0 = a.station + a.side * t, s1 = a.station + a.side * a.cut;
            // Use the approach's seam row even when the corner starts right on that seam.
            if (Math.abs(s0 - s1) < EPS) return [roadsideRow(a.road, s1, a.side * side)];
            const rows = roadside(a.road, Math.min(s0, s1), Math.max(s0, s1), a.side * side);
            if ((a.side > 0) === reverse) rows.reverse();
            return rows;
        };
        const rows = [
            ...tail(a, c.from, 1, true),
            ...c.points.map((p, k) => walkRow(p, c.normals[k], c.radius ? c.radius - .03 : Infinity)),
            ...tail(b, c.to, -1, false)
        ];
        if (rows.length > 1) walks.push({ id: `walk-corner-${a.id}`, sections: rows });
    }
    // At a tangency the curved and straight rows may differ by only a few microns.
    // Walking them as separate links makes the movement controller overshoot those links in one frame.
    const paths = walks.flatMap(({ id, sections }) => {
        const rows: WalkSection[] = [];
        sections.forEach((row, i) => {
            if (!rows.length || dist(rows[rows.length - 1].centre, row.centre) > .01) rows.push(row);
            else if (i === sections.length - 1 && rows.length > 1) rows[rows.length - 1] = row;
        });
        return rows.length > 1 ? [{ id, sections: rows }] : [];
    });
    return { replace, walks: paths };
}
