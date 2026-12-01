import { distanceToSegment, seededRandom, type Point2 } from '../environment/training/geography.js';
import { trainingPropId, type TrainingLayout, type TrainingProp } from '../environment/training/layout.js';
import { boundsOverlap, polygonBounds, quad, segmentNearPolygon } from '../environment/training/decal-geometry.js';
import { inLessonReserve } from '../environment/training/lesson-reserve.js';
import { solidsOf, type Solid } from './pedestrian-obstacles.js';
import { busStopApproach, civicEntrance, civicFront, homeApproach, propLocalPoint } from './prop-footprints.js';
import { doorAccess, type DoorAccess, type Playground } from './people-places.js';
import type { TransitStop } from './transit.js';
import { stripBetween } from '../environment/training/town-parcels.js';
import { analyzeRoads, projectOnPolyline } from './roads.js';
import { crossingAt, junctionWalkways, onJunction, roadGeometry, SIDEWALK_WIDTH, type PaintStripe, type RoadCrossing, type StationRange } from './junctions.js';

/*
 * The network people walk on, pure logic. It is built from the layout's footpaths (pavements along the big streets and
 * paths in the parks), with short links to reachable bench seats:
 *   - every footpath is cut into short links; links of different paths that touch are joined;
 *   - a stretch of footpath that lies on a carriageway (a pavement running across the mouth of a side street) is a
 *     crossing, and so is a link laid between the two pavements of one street at a few places along it;
 *   - links through a tree, a building or the water are dropped.
 * Crossings are the only places where people meet traffic; pedestrians.ts makes them wait there and the cars give way.
 */
export const STEP = 2.5;                     // m between nodes
export type WalkEdge = { to: number; length: number; /** index into `crossings`, or -1 on a pavement */ crossing: number; dx?: number; dy?: number; heading?: number };
export type WalkNode = Point2 & { adj: WalkEdge[]; component: number; /** half width of the path it lies on */ half: number; benchAccess?: true };
export type Crossing = { id: number; a: Point2; b: Point2; roadId: string; width: number; nodes: number[];
    stripes: PaintStripe[]; sign?: Point2 & { heading: number }; approachId?: string;
    marking?: { road: number; range: StationRange } };
export type VenueKind = 'home' | 'school' | 'shop' | 'gas';
export type PointOfInterest = Point2 & { node: number } & (
    { kind: VenueKind; owner?: number; door?: DoorAccess } |
    { kind: 'stop'; stop?: number; curb?: Point2 } |
    { kind: 'cafe' } | { kind: 'park'; scenic?: boolean } |
    { kind: 'play'; playground: Playground } |
    { kind: 'bench'; heading: number; seatHeight: number; seat?: 0 | 1; bench?: Point2 }
);
export type WalkNet = {
    nodes: WalkNode[]; crossings: Crossing[]; pois: PointOfInterest[];
    nearbySolids?(x: number, y: number): readonly Solid[];
    /** Total length of footpath of each connected component, metres. */
    components: number[];
    /** Distance from a point to the nearest part of the network (for tests: where people may be). */
    distanceTo(p: Point2): { distance: number; half: number; crossing: boolean };
};

const dist = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);

export function transitStopsOf(net: WalkNet): TransitStop[] {
    return net.pois.flatMap(place => {
        if (place.kind !== 'stop' || place.stop === undefined || !place.curb) return [];
        const platform = { x: place.x, y: place.y }, stands = [platform];
        // Queue along connected pavement rather than laying a straight queue across the road.
        let from = -1, node = place.node, left = .72;
        const visited = new Set([node]);
        while (stands.length < 10) {
            const a = net.nodes[node], edge = a.adj.filter(e => e.crossing < 0 && e.to !== from && !visited.has(e.to) &&
                !net.nodes[e.to].benchAccess).sort((x, y) => y.length - x.length)[0];
            if (!edge) break;
            const b = net.nodes[edge.to];
            for (; left <= edge.length && stands.length < 10; left += .72) {
                const t = left / edge.length;
                stands.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
            }
            left -= edge.length;
            from = node; node = edge.to; visited.add(node);
        }
        return [{ ...place.curb, platform, stands, node: place.node, id: place.stop }];
    });
}

export function buildWalkNet(layout: TrainingLayout, city?: { playgrounds?: readonly Playground[] }): WalkNet {
    const plan = analyzeRoads(layout.paths);
    const geometry = roadGeometry(plan);
    const paving = junctionWalkways(plan);
    const junctionCrossings = [...geometry.approaches.values()].flatMap(a =>
        a.control?.crossing ? [{ approach: a, crossing: a.control.crossing }] : []);
    const junctionBoxes = geometry.junctions.map(j => polygonBounds(j.patches.flat()));
    const solids = solidsOf(layout);
    const solidCell = new Map<string, typeof solids>();
    const CELL = 20;
    const SOLID_REACH = 1.6;
    function indexSolid(s: Solid) {
        for (let cx = Math.floor((s.x - s.r - SOLID_REACH) / CELL); cx <= Math.floor((s.x + s.r + SOLID_REACH) / CELL); cx++) {
            for (let cy = Math.floor((s.y - s.r - SOLID_REACH) / CELL); cy <= Math.floor((s.y + s.r + SOLID_REACH) / CELL); cy++) {
                const key = `${cx},${cy}`; (solidCell.get(key) ?? solidCell.set(key, []).get(key)!).push(s);
            }
        }
    }
    for (const solid of solids) indexSolid(solid);
    const water = layout.water.flatMap(w => {
        if (w.kind === 'lake') return [{ points: w.points, bounds: polygonBounds(w.points) }];
        return w.points.slice(1).map((b, i) => {
            const a = w.points[i], margin = w.width / 2 + .5;
            const points = stripBetween(a, b, 2 * margin);
            return { points, bounds: polygonBounds(points) };
        });
    });
    const blocked = (a: Point2, b = a, clearance?: number): boolean => {
        const { x0, x1, y0, y1 } = polygonBounds([a, b]);
        for (let x = Math.floor(x0 / CELL); x <= Math.floor(x1 / CELL); x++) for (let y = Math.floor(y0 / CELL); y <= Math.floor(y1 / CELL); y++) {
            for (const s of solidCell.get(`${x},${y}`) ?? []) {
                const margin = clearance ?? (s.points ? s.doorClearance ? .1 : .5 : .44);
                if (distanceToSegment(s, a, b) >= s.r + margin) continue;
                if (!s.points || segmentNearPolygon(a, b, s.points, margin)) return true;
            }
        }
        return water.some(w => boundsOverlap({ x0, x1, y0, y1 }, w.bounds, .5) && segmentNearPolygon(a, b, w.points, .5));
    };
    /** Index of the road whose carriageway (plus `margin`) the point is on, or -1. */
    const onCarriageway = (p: Point2, margin = .3) => geometry.carriagewayAt(p, margin)?.road ?? -1;

    const nodes: WalkNode[] = [];
    const addNode = (p: Point2, half: number) => { nodes.push({ x: p.x, y: p.y, adj: [], component: -1, half }); return nodes.length - 1; };
    const link = (a: number, b: number, crossing = -1) => {
        if (a === b || nodes[a].adj.some(e => e.to === b) || blocked(nodes[a], nodes[b])) return;
        const x = nodes[b].x - nodes[a].x, y = nodes[b].y - nodes[a].y, length = Math.hypot(x, y);
        const dx = x / (length || 1), dy = y / (length || 1);
        nodes[a].adj.push({ to: b, length, crossing, dx, dy, heading: Math.atan2(y, x) });
        nodes[b].adj.push({ to: a, length, crossing, dx: -dx, dy: -dy, heading: Math.atan2(-y, -x) });
    };
    const unlink = (a: number, b: number) => {
        nodes[a].adj = nodes[a].adj.filter(e => e.to !== b);
        nodes[b].adj = nodes[b].adj.filter(e => e.to !== a);
    };

    // 1. Footpaths, resampled.
    const walks = layout.paths.filter(p => p.kind === 'footpath' && p.points.length >= 2);
    const pathNodes = new Map<string, number[]>();
    const fragments: number[][] = [];
    const walkPaths = [
        ...walks.filter(p => !paving.replace.has(p.id)),
        ...paving.walks.map(p => ({
            id: p.id, width: SIDEWALK_WIDTH, points: p.sections.map(row => row.centre),
            halves: p.sections.map(row => dist(row.inner, row.outer) / 2)
        }))
    ];
    for (const path of walkPaths) {
        const ids: number[] = [];
        let previous = -1;
        for (let i = 1; i < path.points.length; i++) {
            const a = path.points[i - 1], b = path.points[i], n = Math.max(1, Math.ceil(dist(a, b) / STEP));
            for (let k = i === 1 ? 0 : 1; k <= n; k++) {
                const p = { x: a.x + (b.x - a.x) * k / n, y: a.y + (b.y - a.y) * k / n };
                if (blocked(p)) { previous = -1; continue; }
                const half = 'halves' in path ? path.halves[i - 1] * (1 - k / n) + path.halves[i] * k / n : path.width / 2;
                const id = addNode(p, half);
                ids.push(id);
                if (previous >= 0) link(previous, id);
                previous = id;
            }
        }
        fragments.push(ids);
        (pathNodes.get(path.id) ?? pathNodes.set(path.id, []).get(path.id)!).push(...ids);
    }

    // 2. Where paths touch they join (a pavement meets a park path, an alley ends on a ring).
    const grid = new Map<string, number[]>();
    const reindex = () => { grid.clear(); nodes.forEach((n, i) => { const key = `${Math.floor(n.x / 4)},${Math.floor(n.y / 4)}`; (grid.get(key) ?? grid.set(key, []).get(key)!).push(i); }); };
    reindex();
    const near = (p: Point2, radius: number): number[] => {
        const out: number[] = [];
        for (let cx = Math.floor((p.x - radius) / 4); cx <= Math.floor((p.x + radius) / 4); cx++) for (let cy = Math.floor((p.y - radius) / 4); cy <= Math.floor((p.y + radius) / 4); cy++)
            for (const i of grid.get(`${cx},${cy}`) ?? []) if (dist(nodes[i], p) <= radius) out.push(i);
        return out;
    };
    const owner = new Map<number, number>();
    fragments.forEach((list, id) => list.forEach(n => owner.set(n, id)));
    const canJoin = (i: number, j: number) => owner.get(i) !== owner.get(j) &&
        !inLessonReserve(Math.min(nodes[i].x, nodes[j].x), Math.max(nodes[i].x, nodes[j].x)) && !blocked(nodes[i], nodes[j]);
    for (let i = 0; i < nodes.length; i++) for (const j of near(nodes[i], 1.3)) if (j > i && canJoin(i, j)) link(i, j);
    // The loose end of a path within reach of another path joins it.
    for (const list of fragments) for (const end of [list[0], list[list.length - 1]]) {
        if (end === undefined) continue;
        let best = -1, bestD = 3.2;
        for (const j of near(nodes[end], 3.2)) if (dist(nodes[end], nodes[j]) < bestD && canJoin(end, j)) { best = j; bestD = dist(nodes[end], nodes[j]); }
        if (best >= 0) link(end, best);
    }

    // 3. Links that lie on a carriageway are crossings.
    const crossings: Crossing[] = [];
    const register = (shape: RoadCrossing, road: number, entries: [number, number], approachId?: string) => {
        const { a, b, stripes, sign, heading } = shape;
        const [left, right] = shape.sidewalks;
        if (blocked(a, b) || blocked(left, a) || blocked(right, b)
            || blocked(nodes[entries[0]], left) || blocked(nodes[entries[1]], right)) return false;
        const approachNode = (p: Point2, entry: number) => {
            if (dist(p, nodes[entry]) < .02) return entry;
            const node = addNode(p, Math.min(.8, nodes[entry].half));
            link(entry, node);
            return node;
        };
        const before = approachNode(left, entries[0]), after = approachNode(right, entries[1]);
        const id = crossings.length, first = addNode(a, .45), last = addNode(b, .45);
        const connectKerb = (entry: number, kerb: number) => {
            const p = nodes[entry], q = nodes[kerb], length = dist(p, q);
            if (!approachId || length < 1.5) { link(entry, kerb); return; }
            // Start the signal check on the landing while leaving room to decelerate before the kerb.
            const t = 1.25 / length;
            const waiting = addNode({ x: q.x + (p.x - q.x) * t, y: q.y + (p.y - q.y) * t }, .6);
            link(entry, waiting);
            link(waiting, kerb);
        };
        const steps = 2 * Math.max(1, Math.ceil(dist(a, b) / (2 * STEP)));
        const chain = [first];
        for (let k = 1; k < steps; k++) chain.push(addNode({ x: a.x + (b.x - a.x) * k / steps, y: a.y + (b.y - a.y) * k / steps }, 1));
        chain.push(last);
        connectKerb(before, first);
        for (let k = 1; k < chain.length; k++) link(chain[k - 1], chain[k], id);
        connectKerb(after, last);
        crossings.push({ id, a, b, nodes: chain, roadId: plan.roads[road].id,
            width: plan.roads[road].width, stripes, sign: { ...sign, heading }, approachId, marking: { road, range: shape.range } });
        return true;
    };
    const roadOfEdge = new Map<string, number>();
    for (let i = 0; i < nodes.length; i++) for (const e of nodes[i].adj) {
        if (e.to < i) continue;
        // A person walks a little to the side of the line: a link that comes within 0.6 m of the asphalt anywhere is a crossing.
        const a = nodes[i], b = nodes[e.to];
        let r = -1;
        for (let k = 0; k <= 5 && r < 0; k++) r = onCarriageway({ x: a.x + (b.x - a.x) * k / 5, y: a.y + (b.y - a.y) * k / 5 }, .6);
        if (r < 0) continue;
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const official = junctionCrossings.some(({ approach, crossing }) => approach.road === r
            && distanceToSegment(mid, crossing.a, crossing.b) < 3.2);
        const inPatch = (geometry.carriagewayAt(mid)?.junction ?? -1) >= 0;
        roadOfEdge.set(`${i}:${e.to}`, official || inPatch ? -1 : r);
    }
    const flag = (a: number, b: number, crossing: number) => {
        for (const e of nodes[a].adj) if (e.to === b) e.crossing = crossing;
        for (const e of nodes[b].adj) if (e.to === a) e.crossing = crossing;
    };
    // Group flagged links into zones: chains of flagged links sharing nodes.
    const flaggedAdj = new Map<number, number[]>();
    for (const key of roadOfEdge.keys()) {
        const [a, b] = key.split(':').map(Number);
        if (roadOfEdge.get(key) === -1) { unlink(a, b); continue; }
        (flaggedAdj.get(a) ?? flaggedAdj.set(a, []).get(a)!).push(b);
        (flaggedAdj.get(b) ?? flaggedAdj.set(b, []).get(b)!).push(a);
    }
    const seen = new Set<number>();
    for (const start of flaggedAdj.keys()) {
        if (seen.has(start)) continue;
        const stack = [start], members: number[] = [];
        seen.add(start);
        while (stack.length) { const n = stack.pop()!; members.push(n); for (const m of flaggedAdj.get(n) ?? []) if (!seen.has(m)) { seen.add(m); stack.push(m); } }
        const id = crossings.length;
        const longestFrom = (from: number) => {
            const queue = [from], parent = new Map<number, number>([[from, -1]]);
            for (const n of queue) for (const m of flaggedAdj.get(n)!) {
                if (!parent.has(m)) { parent.set(m, n); queue.push(m); }
            }
            const chain: number[] = [];
            for (let n = queue[queue.length - 1]; n !== -1; n = parent.get(n)!) chain.push(n);
            return chain;
        };
        // Draw one connected route through the zone, even if nearby paths contribute extra links.
        const chain = longestFrom(longestFrom(start)[0]), a = nodes[chain[0]], b = nodes[chain[chain.length - 1]];
        const roadIndex = roadOfEdge.get(`${Math.min(chain[0], chain[1])}:${Math.max(chain[0], chain[1])}`)!;
        const r = plan.roads[roadIndex];
        const station = projectOnPolyline(r.points, r.lengths, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }).s;
        const shape = geometry.strips[roadIndex].some(s => station - 2 >= s.range[0] && station + 2 <= s.range[1])
            ? crossingAt(geometry.profiles[roadIndex], station, 1) : undefined;
        if (shape) {
            const entries: [number, number] = dist(a, shape.a) < dist(b, shape.a)
                ? [chain[0], chain.at(-1)!] : [chain.at(-1)!, chain[0]];
            const kerbs = [shape.a, shape.b];
            const reachesBoth = entries.every((n, i) => {
                const p = nodes[n], k = kerbs[i], s = shape.sidewalks[i];
                return (p.x - k.x) * (s.x - k.x) + (p.y - k.y) * (s.y - k.y) > 0 && dist(p, s) < 3.2;
            });
            if (reachesBoth && register(shape, roadIndex, entries)) {
                for (const n of members) for (const m of flaggedAdj.get(n)!) if (n < m) unlink(n, m);
                continue;
            }
        }
        crossings.push({ id, a: { x: a.x, y: a.y }, b: { x: b.x, y: b.y }, roadId: plan.roads[roadIndex]?.id ?? '',
            width: plan.roads[roadIndex]?.width ?? 4, nodes: members, stripes: [] });
        for (const n of members) for (const m of flaggedAdj.get(n)!) if (n < m) flag(n, m, id);
    }
    for (const { approach, crossing } of junctionCrossings) {
        const entries = crossing.sidewalks.map((p, i) => {
            const kerb = i === 0 ? crossing.a : crossing.b;
            return near(p, 3.2).filter(n => {
                const q = nodes[n];
                return (q.x - kerb.x) * (p.x - kerb.x) + (q.y - kerb.y) * (p.y - kerb.y) > .5
                    && q.adj.some(e => e.crossing < 0) && !blocked(q, kerb);
            }).sort((a, b) => dist(nodes[a], p) - dist(nodes[b], p))[0];
        });
        if (entries.every(n => n !== undefined)) register(crossing, approach.road, [entries[0], entries[1]], approach.id);
    }

    // 4. The two pavements of a street are joined by a crossing every so often, away from junctions.
    const stems = new Map<string, { a?: string; b?: string }>();
    for (const path of walks) {
        const m = /^(walk-.+)-([ab])$/.exec(path.id);
        if (m) (stems.get(m[1]) ?? stems.set(m[1], {}).get(m[1])!)[m[2] as 'a' | 'b'] = path.id;
    }
    const clearOfJunction = (p: Point2) => geometry.junctions.every((j, i) => {
        const b = junctionBoxes[i];
        return p.x < b.x0 - 10 || p.x > b.x1 + 10 || p.y < b.y0 - 10 || p.y > b.y1 + 10 || !onJunction(j, p, 10);
    });
    for (const [stem, pair] of stems) {
        if (!pair.a || !pair.b) continue;
        const listA = pathNodes.get(pair.a) ?? [], listB = pathNodes.get(pair.b) ?? [];
        let carried = 25;
        for (const na of listA) {
            carried += STEP;
            if (carried < 60 || !clearOfJunction(nodes[na]) || nodes[na].adj.some(e => e.crossing >= 0)) continue;
            let nb = -1, bd = 16;
            for (const j of listB) if (dist(nodes[na], nodes[j]) < bd) { bd = dist(nodes[na], nodes[j]); nb = j; }
            if (nb < 0 || !clearOfJunction(nodes[nb]) || nodes[nb].adj.some(e => e.crossing >= 0)) continue;
            const a = nodes[na], b = nodes[nb], len = dist(a, b);
            // The straight link must cross the street it belongs to and nothing else.
            const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
            const road = onCarriageway(mid);
            if (road < 0 || plan.roads[road].id !== stem.slice('walk-'.length) || blocked(a, b)) continue;
            let ok = true;
            const count = Math.max(2, Math.ceil(len / STEP));
            for (let k = 0; k <= count && ok; k++) {
                const p = { x: a.x + (b.x - a.x) * k / count, y: a.y + (b.y - a.y) * k / count };
                if (blocked(p)) ok = false;
                const r = onCarriageway(p);
                if (r >= 0 && r !== road) ok = false;
            }
            if (!ok) continue;
            const r = plan.roads[road], hit = projectOnPolyline(r.points, r.lengths, mid);
            if (!geometry.strips[road].some(s => hit.s - 2 >= s.range[0] && hit.s + 2 <= s.range[1])) continue;
            const crossing = crossingAt(geometry.profiles[road], hit.s, 1);
            if (crossing && register(crossing, road, dist(a, crossing.a) < dist(b, crossing.a) ? [na, nb] : [nb, na])) carried = 0;
        }
    }

    // A clear centreline can pass by the corner of a solid. Limit lateral movement on that edge.
    nodes.forEach((a, i) => {
        for (const edge of a.adj) {
            if (edge.to <= i) continue;
            const b = nodes[edge.to], half = Math.min(a.half, b.half);
            let hi = Math.min(SOLID_REACH, half - .15), lo = .1;
            if (hi <= lo || !blocked(a, b, hi)) continue;
            for (let k = 0; k < 4; k++) {
                const mid = (lo + hi) / 2;
                if (blocked(a, b, mid)) hi = mid;
                else lo = mid;
            }
            a.half = Math.min(a.half, lo + .15);
            b.half = Math.min(b.half, lo + .15);
        }
    });
    // Removed shortcuts through the junction can leave former samples stranded in the carriageway.
    const remap = new Int32Array(nodes.length).fill(-1);
    let kept = 0;
    for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (!n.adj.length && geometry.carriagewayAt(n)) continue;
        remap[i] = kept;
        nodes[kept++] = n;
    }
    if (kept < nodes.length) {
        nodes.length = kept;
        nodes.forEach(n => n.adj.forEach(edge => { edge.to = remap[edge.to]; }));
        const retained = (ids: number[]) => ids.map(i => remap[i]).filter(i => i >= 0);
        pathNodes.forEach((ids, id) => pathNodes.set(id, retained(ids)));
        crossings.forEach(c => { c.nodes = retained(c.nodes); });
    }
    reindex();

    // 5. Connected components and their length.
    const components: number[] = [];
    for (let i = 0; i < nodes.length; i++) {
        if (nodes[i].component >= 0) continue;
        const id = components.length; components.push(0);
        const stack = [i]; nodes[i].component = id;
        while (stack.length) {
            const n = stack.pop()!;
            for (const e of nodes[n].adj) { components[id] += e.length / 2; if (nodes[e.to].component < 0) { nodes[e.to].component = id; stack.push(e.to); } }
        }
    }

    // 6. Places to go: stops, benches, cafes, doors of houses, the middle of parks.
    const pois: PointOfInterest[] = [];
    const withoutRoad = (a: Point2, b: Point2) => {
        const count = Math.max(1, Math.ceil(dist(a, b) / .5));
        for (let i = 0; i <= count; i++) {
            const t = i / count;
            if (onCarriageway({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, 0) >= 0) return false;
        }
        return true;
    };
    const nearestNode = (p: Point2, reach: number, clearApproach = false, checkRoad = false): number => {
        let best = -1, bd = reach;
        for (const i of near(p, reach)) {
            const n = nodes[i], distance = dist(n, p);
            if (distance >= bd || components[n.component] < 40) continue;
            if (clearApproach && (onCarriageway(n, 0) >= 0 || n.adj.some(e => e.crossing >= 0) || blocked(p, n))) continue;
            if (checkRoad && !withoutRoad(n, p)) continue;
            bd = distance; best = i;
        }
        return best;
    };
    const random = seededRandom(layout.seed ^ 0x9e3779);
    const pavementCount = nodes.length;
    const properties = new Map(layout.objects.map((prop, i) => [trainingPropId(prop), i]));
    const venue = (type: TrainingProp['type']): VenueKind | undefined =>
        type === 'school' ? 'school' : type === 'mall' ? 'shop' : type === 'gas-station' ? 'gas' :
            type === 'building' || type === 'house' ? 'home' : undefined;
    const linkedOwners = new Set<number>();
    for (const approach of layout.town?.parcels ?? []) {
        if (!approach.pathId || !approach.owner) continue;
        const owner = properties.get(trainingPropId(approach.owner));
        if (owner === undefined) continue;
        const node = pathNodes.get(approach.pathId)?.[0];
        const kind = city ? venue(approach.owner.type) : 'home';
        if (kind && node !== undefined && nodes[node].adj.length && components[nodes[node].component] >= 40) {
            const { x, y } = nodes[node];
            const path = pathNodes.get(approach.pathId)!;
            const next = nodes[path[1] ?? nodes[node].adj[0].to];
            const outward = Math.atan2(next.y - y, next.x - x);
            pois.push({ kind, node, x, y, owner, door: city ? doorAccess({ x, y }, outward) : undefined });
            linkedOwners.add(owner);
        }
    }
    const addApproach = (from: number, point: Point2) => {
        if (dist(nodes[from], point) < .08) return from;
        const node = addNode(point, .28);
        nodes[node].component = nodes[from].component;
        nodes[node].benchAccess = true;
        link(from, node);
        return nodes[node].adj.length ? node : from;
    };
    function aroundForecourt(door: Point2, reach: number): number {
        // The direct line to a pavement can run into a parking island. Search the forecourt for
        // short, clear links and use the first path to a public footway. The door is kept fixed.
        const step = 1.2, extent = Math.floor(reach / step);
        const pending = [{ row: 0, col: 0, point: door, previous: -1 }];
        const seen = new Set(['0,0']);
        for (let i = 0; i < pending.length && i < 2800; i++) {
            const current = pending[i];
            if (i) {
                const node = nearestNode(current.point, 3.4, true, true);
                if (node >= 0) {
                    let last = node;
                    for (let index = i; index >= 0; index = pending[index].previous) last = addApproach(last, pending[index].point);
                    return last;
                }
            }
            for (const [dx, dy] of [[-1, 0], [0, -1], [1, 0], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]]) {
                const row = current.row + dx, col = current.col + dy;
                if (row * row + col * col > extent * extent) continue;
                const key = `${row},${col}`;
                if (seen.has(key)) continue;
                const point = { x: door.x + row * step, y: door.y + col * step };
                if (blocked(current.point, point) || !withoutRoad(current.point, point)) continue;
                seen.add(key); pending.push({ row, col, point, previous: i });
            }
        }
        return -1;
    }
    for (const [slot, o] of (layout.objects as TrainingProp[]).entries()) {
        if (o.type === 'bench') {
            // Bench in yard-ru-v1: seat centre on the origin, top at .489 m, open towards local -Y.
            const heading = (o.rotation ?? 0) - Math.PI / 2;
            const fx = Math.cos(heading), fy = Math.sin(heading);
            const offset = (side: number, front: number) => ({
                x: o.x + (front * fx - side * fy) * o.scale,
                y: o.y + (front * fy + side * fx) * o.scale
            });
            const front = offset(0, .65);
            const approaches = [[front], ...[-1.2, 1.2].map(side => [offset(side, -.6), offset(side, .65), front])];
            const clearSegment = (a: Point2, b: Point2, aroundBench: boolean) => {
                if (blocked(a, b)) return false;
                const steps = Math.max(1, Math.ceil(dist(a, b) / .2));
                for (let j = 0; j <= steps; j++) {
                    const p = { x: a.x + (b.x - a.x) * j / steps, y: a.y + (b.y - a.y) * j / steps };
                    const dx = p.x - o.x, dy = p.y - o.y, forward = dx * fx + dy * fy;
                    if (aroundBench && Math.abs(-dx * fy + dy * fx) < 1.05 * o.scale && Math.abs(forward) < .48 * o.scale) return false;
                    if (onCarriageway(p) >= 0) return false;
                }
                return true;
            };
            if (!clearSegment(front, o, false)) continue;
            let from = -1, best = 10, access: Point2[] = [];
            for (const i of near(o, best)) {
                const n = nodes[i];
                if (dist(n, o) >= best || components[n.component] < 40 || n.adj.some(e => e.crossing >= 0)) continue;
                for (const points of approaches) {
                    const path = [n, ...points];
                    const length = points.reduce((sum, p, j) => sum + dist(path[j], p), dist(front, o));
                    if (length >= best || !points.every((p, j) => clearSegment(path[j], p, true))) continue;
                    from = i; best = length; access = points;
                }
            }
            if (from >= 0) {
                const component = nodes[from].component;
                for (const point of [...access, o]) {
                    if (dist(nodes[from], point) < .02) continue;
                    const node = addNode(point, .2);
                    nodes[node].component = component;
                    nodes[node].benchAccess = true;
                    link(from, node);
                    from = node;
                }
                const seatHeight = .489 * o.scale;
                if (city) for (const seat of [0, 1] as const) {
                    const point = offset((seat ? 1 : -1) * .325 / o.scale, 0);
                    pois.push({ kind: 'bench', node: from, ...point, bench: o, seat, heading, seatHeight });
                }
                else pois.push({ kind: 'bench', node: from, x: o.x, y: o.y, heading, seatHeight });
            }
            continue;
        }
        const kind = o.type === 'bus-stop' ? 'stop' : o.type === 'cafe-table' ? 'cafe' : city
            ? (linkedOwners.has(slot) ? undefined : venue(o.type))
            : (o.type === 'house' || (o.type === 'building' && !layout.town)) && random() < .35 ? 'home' : null;
        if (!kind) continue;
        const civic = o.type === 'school' || o.type === 'mall' || o.type === 'gas-station' ? o.type : undefined;
        const entrance = civic ? civicEntrance(civic) : undefined;
        const approach = kind === 'stop' ? busStopApproach(o) : kind === 'home' ? homeApproach(o, (layout.seed + slot) % 6) :
            civic ? propLocalPoint(o, entrance!.x, civicFront(civic) - .35 / o.scale) : o;
        const distance = kind === 'home' ? o.radius + 8 : city && civic ? (kind === 'shop' ? 70 : 35) : 10;
        let node = nearestNode(approach, distance, kind !== 'cafe', !!city && kind !== 'cafe');
        if (node < 0 && city && civic) node = aroundForecourt(approach, distance);
        if (node < 0 || nodes[node].adj.some(e => e.crossing >= 0)) continue;
        if (city && (kind === 'home' || kind === 'school' || kind === 'shop' || kind === 'gas')) {
            const at = addApproach(node, approach), { x, y } = nodes[at];
            const threshold = entrance ? propLocalPoint(o, entrance.x, entrance.y - .18 / o.scale) : { x, y };
            pois.push({ kind, node: at, x, y, owner: slot, door: doorAccess(threshold, (o.rotation ?? 0) - Math.PI / 2) });
        } else if (kind === 'stop') {
            pois.push({ kind, node, x: nodes[node].x, y: nodes[node].y, stop: slot, curb: approach });
        } else {
            pois.push({ kind, node, x: nodes[node].x, y: nodes[node].y });
        }
    }
    for (const playground of city?.playgrounds ?? []) {
        const entrants = playground.polygon.map((p, i, all) => {
            const q = all[(i + 1) % all.length];
            return { x: .45 * (p.x + q.x) + .1 * playground.center.x, y: .45 * (p.y + q.y) + .1 * playground.center.y };
        });
        let from = -1, entry = playground.center, best = 34;
        for (const point of entrants) {
            const candidate = nearestNode(point, best, true, true);
            if (candidate < 0) continue;
            const at = nodes[candidate], length = dist(at, point);
            from = candidate; entry = point; best = length;
        }
        if (from >= 0) {
            const node = addApproach(from, entry);
            if (node !== from) pois.push({ kind: 'play', node, ...entry, playground });
        }
    }
    for (let i = 0; i < pavementCount; i++) {
        const n = nodes[i];
        if (random() < .04 && components[n.component] >= 40 && n.adj.every(e => e.crossing < 0)) {
            const scenic = !!city && layout.districts.some(d => d.kind === 'park' &&
                Math.abs(n.x - d.x) < d.width / 2 && Math.abs(n.y - d.y) < d.depth / 2);
            pois.push({ kind: 'park', node: i, x: n.x, y: n.y, scenic });
        }
    }
    reindex();
    // The walking graph can end on a seat. The stroller still needs the bench footprint.
    for (const p of pois) if (p.kind === 'bench' && p.seat !== 1) {
        const scale = p.seatHeight / .489, depth = .28 * scale, width = .98 * scale;
        const center = p.bench ?? p;
        indexSolid({ ...center, r: Math.hypot(depth, width), points: quad(center, p.heading, depth, width) });
    }

    return {
        nodes, crossings, pois, components,
        nearbySolids: (x, y) => solidCell.get(`${Math.floor(x / CELL)},${Math.floor(y / CELL)}`) ?? [],
        distanceTo(p) {
            let best = Infinity, half = 0, crossing = false;
            for (const i of near(p, 6)) {
                const n = nodes[i];
                for (const e of n.adj) {
                    const m = nodes[e.to];
                    const dx = m.x - n.x, dy = m.y - n.y, sq = dx * dx + dy * dy || 1;
                    const t = Math.max(0, Math.min(1, ((p.x - n.x) * dx + (p.y - n.y) * dy) / sq));
                    const d = Math.hypot(p.x - (n.x + dx * t), p.y - (n.y + dy * t));
                    if (d < best) { best = d; half = Math.max(n.half, m.half); crossing = e.crossing >= 0; }
                }
                if (dist(n, p) < best) { best = dist(n, p); half = n.half; crossing = false; }
            }
            return { distance: best, half, crossing };
        }
    };
}
