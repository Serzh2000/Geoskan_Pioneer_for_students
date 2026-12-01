import { seededRandom, type Point2 } from '../environment/training/geography.js';
import { analyzeRoads, projectOnPolyline, roadAnchors, type RoadLike, type RoadPlan } from './roads.js';
import { approachId, onJunction, roadGeometry, roadPoint, roadStations, type Approach } from './junctions.js';
import { createSignals, type Signals } from './signals.js';
import { VEHICLES, minRoadWidthFor, vehicleKindFor, type VehicleKind } from './vehicle-kinds.js';
import type { RoadHierarchy } from '../environment/training/world-plan.js';
import { BUS_DOOR_X, BUS_DOOR_Y, Transit, type TransitStop } from './transit.js';

/*
 * Ambient road traffic, pure logic (no THREE). The road plan from roads.ts becomes a lane network: every stretch of
 * road between two junctions has one lane per direction, offset to the right of the centre line (right-hand traffic) and
 * a half-width wide; at each junction every incoming lane is joined to every outgoing lane by a smooth connector, and a
 * dead end turns the traffic round in a U-turn. Agents pick a far destination, follow the shortest lane route to it and
 * pick the next one when they arrive, so they turn at junctions instead of pacing up and down one road. They slow down for
 * bends and turns, keep a distance to the car ahead, and a junction hands out permits so that two cars never drive
 * through each other: moves that cross or merge wait for each other first come first served; moves that do not (two
 * opposing cars going straight, a right turn beside them) go together. Emergency vehicles are obstacles: cars stop in
 * front of them and move right and slow down when one comes up from behind. Controlled junctions also have traffic lights
 * (signals.ts): on red a car stops at the stop line, on yellow it stops when it can still brake comfortably.
 */
export const MODEL_WIDTH = VEHICLES.hatchback.width;

const A_LAT = 2.6;          // m/s^2 lateral acceleration allowed in a bend
const BRAKE = 3.2;          // comfortable braking, m/s^2
const ACCEL = 2.2;
const HEADWAY = .6;         // s
const MIN_GAP = 1.6;        // m between bumpers when stopped
const HORIZON = 32;         // m looked ahead for bends and cars
const CONFLICT_DISTANCE = 1.5;
const PRIORITY_AFTER = 25;  // seconds before waiting requests get priority
const LANE_LIMIT = 14 / 3.6;
const TURN_LIMIT = 3.6;
const MAX_CARS = 48;

/** Free-flow speed of a road: narrow streets are slow. */
export function speedLimitFor(roadWidth: number, hierarchy?: RoadHierarchy): number {
    if (hierarchy === 'lane') return LANE_LIMIT;
    // A 7 m street is 30 km/h, an 8 m collector 35 km/h, and a 10 m avenue 43 km/h.
    return roadWidth <= 5 ? 5 : 6 + Math.max(0, roadWidth - 5) * 1.2;
}

type Seg = {
    id: number; isConn: boolean; roadId: string; width: number; hierarchy?: RoadHierarchy;
    xs: Float64Array; ys: Float64Array; cum: Float64Array; cap: Float64Array; n: number; length: number; vmax: number;
    occ: TrafficAgent[];
    /** Distance before the end of a lane where a waiting car stops, so that it stays clear of the paths through the junction. */
    stopBack: number;
    approach?: Approach;
    // lane
    from: number; to: number; edge: number; laneIndex: number; roadLength: number; outConns: Seg[];
    // connector
    node: number; fromLane: Seg | null; toLane: Seg | null; kind: 'straight' | 'left' | 'right' | 'uturn';
};
type NetNode = { x: number; y: number; degree: number; controlled: boolean; cut: number; inLanes: Seg[]; outLanes: Seg[]; queue: TrafficAgent[]; inside: TrafficAgent[] };
export type TrafficNetwork = { segs: Seg[]; lanes: Seg[]; nodes: NetNode[]; totalLaneLength: number; connectors: Map<number, Seg> };

export interface TrafficAgent {
    id: number;
    /** Pose of the car: position and heading (rad, +X forward). */
    x: number; y: number; heading: number; speed: number;
    roadId: string;
    readonly scale: 1;
    /** The model and its fixed dimensions in metres. */
    readonly kind: VehicleKind; readonly length: number; readonly modelWidth: number;
    // internals
    seg: Seg; s: number; idx: number; route: Seg[]; ri: number; permits: Seg[]; requested: Seg | null; wait: number;
    factor: number; lateral: number; targetHeading: number;
}
export type EmergencyVehicle = { x: number; y: number; heading: number };
export interface Traffic {
    agents: TrafficAgent[]; network: TrafficNetwork;
    /** The traffic lights of the controlled junctions (none when the traffic was created without them). */
    signals: Signals;
    transit?: Transit;
    /** `walkers`: people on a crossing; cars stop for them. */
    update(dt: number, emergency?: ReadonlyArray<EmergencyVehicle>, walkers?: ReadonlyArray<Point2>): void;
    /** Park or release an ambient car on a free stretch. An occupied lane or a reserved junction defers the change. */
    setActive(agent: TrafficAgent, active: boolean): boolean;
}

const dist = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);

// ------------------------------------------------------------------ polyline helpers

function dedupe(points: Point2[]): Point2[] {
    const out: Point2[] = [];
    for (const p of points) if (!out.length || dist(out[out.length - 1], p) > .05) out.push(p);
    return out;
}

/** Parallel line `offset` metres to the right of the direction of travel (negative: left), mitred at the vertices. */
export function offsetPolyline(points: Point2[], offset: number): Point2[] {
    const out: Point2[] = [];
    const n = points.length;
    const normal = (i: number) => {
        const a = points[i], b = points[i + 1], l = dist(a, b) || 1;
        return { x: (b.y - a.y) / l, y: -(b.x - a.x) / l };
    };
    for (let i = 0; i < n; i++) {
        const n0 = i > 0 ? normal(i - 1) : normal(0), n1 = i < n - 1 ? normal(i) : normal(n - 2);
        let mx = n0.x + n1.x, my = n0.y + n1.y;
        const ml = Math.hypot(mx, my) || 1;
        mx /= ml; my /= ml;
        const miter = Math.min(2, 1 / Math.max(.5, mx * n0.x + my * n0.y));
        out.push({ x: points[i].x + mx * offset * miter, y: points[i].y + my * offset * miter });
    }
    return out;
}

/** Cuts `start` metres from the start and `end` metres from the end of a polyline. */
export function trimPolyline(points: Point2[], start: number, end: number): Point2[] {
    const lengths = [0];
    for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + dist(points[i], points[i - 1]));
    const total = lengths[lengths.length - 1], a = Math.max(0, start), b = Math.max(a + .01, total - Math.max(0, end));
    const at = (s: number) => {
        let i = 1;
        while (i < points.length - 1 && lengths[i] < s) i++;
        const p = points[i - 1], q = points[i], span = lengths[i] - lengths[i - 1] || 1, t = Math.max(0, Math.min(1, (s - lengths[i - 1]) / span));
        return { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t };
    };
    const out: Point2[] = [at(a)];
    for (let i = 1; i < points.length - 1; i++) if (lengths[i] > a + .05 && lengths[i] < b - .05) out.push(points[i]);
    out.push(at(Math.min(b, total)));
    return out;
}

function bezier(p0: Point2, p1: Point2, p2: Point2, p3: Point2, steps: number): Point2[] {
    const out: Point2[] = [];
    for (let i = 0; i <= steps; i++) {
        const t = i / steps, u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
        out.push({ x: a * p0.x + b * p1.x + c * p2.x + d * p3.x, y: a * p0.y + b * p1.y + c * p2.y + d * p3.y });
    }
    return out;
}

function makeSeg(id: number, points: Point2[], isConn: boolean, roadId: string, width: number, vmax: number, hierarchy?: RoadHierarchy): Seg {
    const pts = dedupe(points);
    if (pts.length < 2) pts.push({ x: pts[0].x + .01, y: pts[0].y });
    const n = pts.length, xs = new Float64Array(n), ys = new Float64Array(n), cum = new Float64Array(n), cap = new Float64Array(n);
    for (let i = 0; i < n; i++) {
        xs[i] = pts[i].x; ys[i] = pts[i].y;
        if (i) cum[i] = cum[i - 1] + Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]);
    }
    // Speed the bend at each vertex allows: v = sqrt(a_lat / curvature).
    for (let i = 0; i < n; i++) {
        cap[i] = vmax;
        if (i === 0 || i === n - 1) continue;
        const l1 = cum[i] - cum[i - 1], l2 = cum[i + 1] - cum[i];
        if (l1 < 1e-6 || l2 < 1e-6) continue;
        const a1 = Math.atan2(ys[i] - ys[i - 1], xs[i] - xs[i - 1]), a2 = Math.atan2(ys[i + 1] - ys[i], xs[i + 1] - xs[i]);
        const turn = Math.abs(Math.atan2(Math.sin(a2 - a1), Math.cos(a2 - a1)));
        if (turn < .02) continue;
        const curvature = turn / ((l1 + l2) / 2);
        cap[i] = Math.min(vmax, Math.max(2.4, Math.sqrt(A_LAT / curvature)));
    }
    return { id, isConn, roadId, width, hierarchy, xs, ys, cum, cap, n, length: cum[n - 1], vmax, occ: [], stopBack: 0,
        from: -1, to: -1, edge: -1, laneIndex: -1, roadLength: 0, outConns: [], node: -1, fromLane: null, toLane: null, kind: 'straight' };
}

const endTangent = (seg: Seg, atEnd: boolean): Point2 => {
    const i = atEnd ? seg.n - 1 : 0, j = atEnd ? i - 1 : i + 1;
    const dx = atEnd ? seg.xs[i] - seg.xs[j] : seg.xs[j] - seg.xs[i], dy = atEnd ? seg.ys[i] - seg.ys[j] : seg.ys[j] - seg.ys[i], l = Math.hypot(dx, dy) || 1;
    return { x: dx / l, y: dy / l };
};

// ------------------------------------------------------------------ network

export function buildTrafficNetwork(plan: RoadPlan): TrafficNetwork {
    const geometry = roadGeometry(plan);
    const nodes: NetNode[] = [];
    const addNode = (x: number, y: number, cut: number) => { nodes.push({ x, y, degree: 0, controlled: false, cut, inLanes: [], outLanes: [], queue: [], inside: [] }); return nodes.length - 1; };
    plan.junctions.forEach(j => addNode(j.x, j.y, j.radius + 1.8));
    type Edge = { road: number; a: number; b: number; from: number; to: number; width: number; id: string };
    const edges: Edge[] = [];
    plan.roads.forEach((road, index) => {
        const free: number[] = [];
        const anchors = roadAnchors(plan, index).map(a => ({
            s: a.s, node: a.junction >= 0 ? a.junction : (free[a.free] ??= addNode((a.free === 0 ? road.points[0] : road.points[road.points.length - 1]).x, (a.free === 0 ? road.points[0] : road.points[road.points.length - 1]).y, 5))
        }));
        for (let i = 1; i < anchors.length; i++) {
            const a = anchors[i - 1], b = anchors[i];
            if (b.s - a.s < 1.5) continue;
            edges.push({ road: index, a: a.node, b: b.node, from: a.s, to: b.s, width: road.width, id: road.id });
        }
    });
    for (const e of edges) { nodes[e.a].degree++; nodes[e.b].degree++; }
    for (const node of nodes) {
        node.controlled = node.degree >= 3;
        if (node.degree === 2) node.cut = 2.2;
    }

    const segs: Seg[] = [], lanes: Seg[] = [];
    let totalLaneLength = 0;
    edges.forEach((e, edgeIndex) => {
        const length = e.to - e.from, profile = geometry.profiles[e.road];
        const start = geometry.approaches.get(approachId(e.a, e.road, 1));
        const finish = geometry.approaches.get(approachId(e.b, e.road, -1));
        let cutA = start?.cut ?? Math.min(nodes[e.a].cut, length * .42);
        let cutB = finish?.cut ?? Math.min(nodes[e.b].cut, length * .42);
        if (cutA + cutB > length - .1) {
            if (!start) cutA = Math.max(0, length - cutB - .1);
            if (!finish) cutB = Math.max(0, length - cutA - .1);
        }
        const hierarchy = plan.roads[e.road].hierarchy, offset = e.width / 4, vmax = speedLimitFor(e.width, hierarchy);
        const stations = roadStations(profile, e.from + cutA, e.to - cutB);
        const forward = stations.map(s => roadPoint(profile, s, -offset));
        const backward = stations.slice().reverse().map(s => roadPoint(profile, s, offset));
        for (const [pts, from, to, approach] of [[forward, e.a, e.b, finish], [backward, e.b, e.a, start]] as const) {
            const lane = makeSeg(segs.length, pts, false, e.id, e.width, vmax, hierarchy);
            lane.from = from; lane.to = to; lane.edge = edgeIndex; lane.laneIndex = lanes.length;
            lane.roadLength = length;
            lane.approach = approach;
            segs.push(lane); lanes.push(lane);
            nodes[from].outLanes.push(lane); nodes[to].inLanes.push(lane);
            totalLaneLength += lane.length;
        }
    });

    const connectors = new Map<number, Seg>();
    // A turn must not cut a corner off the carriageway: samples that leave the roads of the junction are pulled
    // towards its middle and the path is smoothed again.
    const onRoad = (p: Point2, nodeIndex: number) => {
        const junction = plan.junctions[nodeIndex];
        return !junction || onJunction(geometry.junctions[nodeIndex], p)
            || junction.arms.some(arm => { const r = plan.roads[arm.road]; return projectOnPolyline(r.points, r.lengths, p).d <= r.width / 2 - .3; });
    };
    const keepOnRoad = (pts: Point2[], nodeIndex: number) => {
        const centre = nodes[nodeIndex];
        let moved = false;
        for (let i = 1; i < pts.length - 1; i++) {
            if (onRoad(pts[i], nodeIndex)) continue;
            const from = pts[i];
            for (let t = .2; t <= 1.001; t += .2) {
                const q = { x: from.x + (centre.x - from.x) * t, y: from.y + (centre.y - from.y) * t };
                if (onRoad(q, nodeIndex) || t > .99) { pts[i] = q; break; }
            }
            moved = true;
        }
        if (moved) for (let pass = 0; pass < 2; pass++) for (let i = 1; i < pts.length - 1; i++) {
            const p = { x: (pts[i - 1].x + 2 * pts[i].x + pts[i + 1].x) / 4, y: (pts[i - 1].y + 2 * pts[i].y + pts[i + 1].y) / 4 };
            // The union of the carriageways at a junction is not convex.
            // Averaging near the inside corner can leave it again.
            if (onRoad(p, nodeIndex)) pts[i] = p;
        }
    };
    nodes.forEach((node, nodeIndex) => {
        for (const a of node.inLanes) for (const b of node.outLanes) {
            const uturn = (a.laneIndex ^ 1) === b.laneIndex;     // the other lane of the same stretch
            if (uturn && node.degree > 1) continue;
            const p0 = { x: a.xs[a.n - 1], y: a.ys[a.n - 1] }, p3 = { x: b.xs[0], y: b.ys[0] };
            const da = endTangent(a, true), db = endTangent(b, false);
            const chord = dist(p0, p3), turning = da.x * db.x + da.y * db.y < .9, k = uturn ? 3.2 : Math.max(.5, chord * (turning ? .55 : .38));
            const pts = bezier(p0, { x: p0.x + da.x * k, y: p0.y + da.y * k }, { x: p3.x - db.x * k, y: p3.y - db.y * k }, p3, Math.max(4, Math.ceil((uturn ? 8 : chord) / .8)));
            const width = Math.min(a.width, b.width), crossZ = da.x * db.y - da.y * db.x, dot = da.x * db.x + da.y * db.y, angle = Math.atan2(crossZ, dot);
            if (!uturn) keepOnRoad(pts, nodeIndex);
            const hierarchy = a.hierarchy === 'lane' || b.hierarchy === 'lane' ? 'lane' : a.hierarchy;
            const kind = uturn ? 'uturn' : Math.abs(angle) < .5 ? 'straight' : angle > 0 ? 'left' : 'right';
            const conn = makeSeg(segs.length, pts, true, a.roadId, width, Math.min(a.vmax, b.vmax, kind === 'straight' ? Infinity : TURN_LIMIT), hierarchy);
            conn.node = nodeIndex; conn.fromLane = a; conn.toLane = b;
            conn.kind = kind;
            if (uturn) for (let i = 1; i < conn.n - 1; i++) conn.cap[i] = Math.min(conn.cap[i], 2);     // a turn round on the spot is crawled
            segs.push(conn); a.outConns.push(conn);
            connectors.set(a.id * 100003 + b.id, conn);
        }
    });

    // Where may a car wait at the end of each lane? Its body must be clear of every path through the junction that
    // does not start on this lane.
    const sampleAt = (s: Seg, d: number): Point2 => {
        let i = 0;
        while (i < s.n - 2 && s.cum[i + 1] < d) i++;
        const t = Math.max(0, Math.min(1, (d - s.cum[i]) / ((s.cum[i + 1] - s.cum[i]) || 1)));
        return { x: s.xs[i] + (s.xs[i + 1] - s.xs[i]) * t, y: s.ys[i] + (s.ys[i + 1] - s.ys[i]) * t };
    };
    for (const lane of lanes) {
        const others: Point2[] = [];
        for (const c of segs) if (c.isConn && c.node === lane.to && c.fromLane !== lane) for (let d = 0; d <= c.length; d += .5) others.push(sampleAt(c, d));
        const clear = (d: number) => [0, 1.7, 3.4].every(back => {
            const at = lane.length - d - back;
            if (at < 0) return true;
            const p = sampleAt(lane, at);
            return others.every(q => Math.hypot(p.x - q.x, p.y - q.y) > 1.7);
        });
        if (lane.approach?.control) {
            const points = Array.from(lane.xs, (x, i) => ({ x, y: lane.ys[i] }));
            const projected = projectOnPolyline(points, Array.from(lane.cum), lane.approach.control.bumper);
            const back = lane.length - projected.s;
            if (projected.d < .02 && clear(back)) {
                lane.stopBack = back;
                continue;
            }
            lane.approach = { ...lane.approach, control: undefined };
        }
        if (!others.length) continue;
        let d = 0;
        // (never so far back that a car would not fit between the start of the lane and its stopping place)
        while (d < Math.min(14, lane.length - 4.2) && !clear(d)) d += .5;
        lane.stopBack = d;
    }
    return { segs, lanes, nodes, totalLaneLength, connectors };
}

// ------------------------------------------------------------------ routing

export { HEAVY_MIN_ROAD } from './vehicle-kinds.js';

/** Keep lanes that fit the vehicle and can lead to another suitable lane indefinitely. */
function routableLanes(net: TrafficNetwork, minWidth: number): Set<Seg> {
    const lanes = new Set(net.lanes.filter(lane => lane.width >= minWidth));
    let previousSize: number;
    do {
        previousSize = lanes.size;
        for (const lane of lanes) if (!lane.outConns.some(conn => lanes.has(conn.toLane!))) lanes.delete(lane);
    } while (lanes.size < previousSize);
    return lanes;
}

function planRoute(net: TrafficNetwork, start: Seg, random: () => number, lanes: ReadonlySet<Seg>): Seg[] {
    const n = net.lanes.length;
    const cost = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1), done = new Uint8Array(n);
    cost[start.laneIndex] = 0;
    for (;;) {
        let current = -1;
        for (let i = 0; i < n; i++) if (!done[i] && cost[i] < Infinity && (current < 0 || cost[i] < cost[current])) current = i;
        if (current < 0) break;
        done[current] = 1;
        for (const conn of net.lanes[current].outConns) {
            const next = conn.toLane!;
            if (!lanes.has(next)) continue;
            const penalty = conn.kind === 'uturn' ? 40 : conn.kind === 'left' ? 4 : 0;
            const c = cost[current] + conn.length + next.length + penalty;
            if (c < cost[next.laneIndex]) { cost[next.laneIndex] = c; prev[next.laneIndex] = current; }
        }
    }
    let far = 0;
    for (let i = 0; i < n; i++) if (cost[i] < Infinity) far = Math.max(far, cost[i]);
    const wanted = Math.min(110, far * .6), pool: number[] = [];
    for (let i = 0; i < n; i++) if (i !== start.laneIndex && cost[i] < Infinity && cost[i] >= wanted) pool.push(i);
    if (!pool.length) {
        // A lone stretch: drive to its end, turn round and come back.
        const conn = start.outConns.find(c => lanes.has(c.toLane!));
        return conn ? [start, conn.toLane!] : [start];
    }
    const goal = pool[Math.floor(random() * pool.length)];
    const route: Seg[] = [];
    for (let i = goal; i >= 0; i = prev[i]) route.unshift(net.lanes[i]);
    return route;
}

// ------------------------------------------------------------------ junction permits

function conflicts(a: Seg, b: Seg, cache: Map<number, boolean>): boolean {
    if (a === b || a.fromLane === b.fromLane) return false;
    if (a.toLane === b.toLane) return true;
    const key = a.id < b.id ? a.id * 100003 + b.id : b.id * 100003 + a.id;
    let known = cache.get(key);
    if (known === undefined) {
        known = false;
        const box = (s: Seg) => { let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; for (let i = 0; i < s.n; i++) { x0 = Math.min(x0, s.xs[i]); x1 = Math.max(x1, s.xs[i]); y0 = Math.min(y0, s.ys[i]); y1 = Math.max(y1, s.ys[i]); } return [x0, x1, y0, y1]; };
        const ba = box(a), bb = box(b), pad = CONFLICT_DISTANCE;
        if (ba[0] > bb[1] + pad || bb[0] > ba[1] + pad || ba[2] > bb[3] + pad || bb[2] > ba[3] + pad) { cache.set(key, false); return false; }
        const sample = (s: Seg, d: number) => {
            const i = Math.min(s.n - 2, Math.max(0, (() => { let k = 0; while (k < s.n - 2 && s.cum[k + 1] < d) k++; return k; })()));
            const t = (d - s.cum[i]) / ((s.cum[i + 1] - s.cum[i]) || 1);
            return { x: s.xs[i] + (s.xs[i + 1] - s.xs[i]) * t, y: s.ys[i] + (s.ys[i + 1] - s.ys[i]) * t };
        };
        search: for (let da = 0; da <= a.length; da += .5) {
            const p = sample(a, da);
            for (let db = 0; db <= b.length; db += .5) {
                const q = sample(b, db);
                if (Math.hypot(p.x - q.x, p.y - q.y) < CONFLICT_DISTANCE) { known = true; break search; }
            }
        }
        cache.set(key, known);
    }
    return known;
}

// ------------------------------------------------------------------ simulation

const angleDiff = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

type TrafficOptions = { seed?: number; count?: number; signals?: boolean; transitStops?: readonly TransitStop[]; passengerOnly?: boolean };

export function createTraffic(paths: RoadLike[], options: TrafficOptions = {}): Traffic {
    return createTrafficOnRoadPlan(analyzeRoads(paths),options);
}

export function createTrafficOnRoadPlan(plan: RoadPlan, options: TrafficOptions = {}): Traffic {
    const net = buildTrafficNetwork(plan);
    const signals = createSignals(options.signals === false ? [] : net.nodes);
    const conflictCache = new Map<number, boolean>();
    const pathsConflict = (a: Seg, b: Seg) => conflicts(a, b, conflictCache);
    const random = seededRandom((options.seed ?? 1) ^ 0x7a3f1c);
    const agents: TrafficAgent[] = [];
    const lanesByWidth = new Map<number, Set<Seg>>();
    for (const kind of Object.keys(VEHICLES) as VehicleKind[]) {
        const width = minRoadWidthFor(kind);
        if (!lanesByWidth.has(width)) lanesByWidth.set(width, routableLanes(net, width));
    }
    const lanesFor = (kind: VehicleKind) => lanesByWidth.get(minRoadWidthFor(kind))!;
    const spawnLanes = [...lanesFor('hatchback')].filter(lane => lane.length >= 9);
    const laneWeight = spawnLanes.reduce((sum, lane) => sum + lane.length, 0);
    const roadLength = spawnLanes.reduce((sum, lane) => sum + lane.roadLength, 0);
    const wanted = Math.min(options.count ?? MAX_CARS, 60, Math.floor(roadLength / 110));

    const place = (a: TrafficAgent) => {
        const seg = a.seg;
        while (a.idx < seg.n - 2 && seg.cum[a.idx + 1] < a.s) a.idx++;
        const i = a.idx, span = seg.cum[i + 1] - seg.cum[i] || 1, t = Math.max(0, Math.min(1, (a.s - seg.cum[i]) / span));
        const dx = seg.xs[i + 1] - seg.xs[i], dy = seg.ys[i + 1] - seg.ys[i], l = Math.hypot(dx, dy) || 1;
        a.x = seg.xs[i] + dx * t + dy / l * a.lateral;
        a.y = seg.ys[i] + dy * t - dx / l * a.lateral;
        a.targetHeading = Math.atan2(dy, dx);
    };
    const enter = (a: TrafficAgent, seg: Seg, s: number) => {
        a.seg.occ.splice(a.seg.occ.indexOf(a), 1);
        a.seg = seg; a.s = s; a.idx = 0; seg.occ.push(a); a.roadId = seg.roadId;
        if (seg.hierarchy === 'lane') a.speed = Math.min(a.speed, LANE_LIMIT);
    };
    const nextSeg = (a: TrafficAgent, seg: Seg): Seg | null => {
        if (seg.isConn) return seg.toLane;
        const next = a.route[a.ri + 1];
        return next ? net.connectors.get(seg.id * 100003 + next.id) ?? null : null;
    };

    // Spawn: random lanes, spaced out.
    for (let tries = 0; agents.length < wanted && tries < wanted * 40; tries++) {
        let pick = random() * laneWeight, lane = spawnLanes[0];
        for (const l of spawnLanes) { pick -= l.length; if (pick <= 0) { lane = l; break; } }
        const s = lane.length * (.15 + .7 * random());
        if (lane.occ.some(o => Math.abs(o.s - s) < 14)) continue;
        const kind = vehicleKindFor(agents.length, lane.width, candidate =>
            (!options.passengerOnly || !VEHICLES[candidate].heavy) && lanesFor(candidate).has(lane));
        if (!kind) continue;
        const spec = VEHICLES[kind], route = planRoute(net, lane, random, lanesFor(kind));
        const agent: TrafficAgent = { id: agents.length, x: 0, y: 0, heading: 0, scale: 1, speed: lane.vmax * .5, roadId: lane.roadId, length: spec.length, kind, modelWidth: spec.width,
            seg: lane, s, idx: 0, route, ri: 0, permits: [], requested: null, wait: 0, factor: .85 + random() * .25, lateral: 0, targetHeading: 0 };
        lane.occ.push(agent); place(agent); agent.heading = agent.targetHeading;
        agents.push(agent);
    }

    type Dock = { stop: TransitStop; lane: Seg; s: number };
    function mapStop(stop: TransitStop): Dock | undefined {
        let best: Dock | undefined, distance = 15;
        for (const lane of lanesFor('bus')) for (let i = 0; i + 1 < lane.n; i++) {
            const x = lane.xs[i], y = lane.ys[i], dx = lane.xs[i + 1] - x, dy = lane.ys[i + 1] - y;
            const length = lane.cum[i + 1] - lane.cum[i];
            if (length < 1e-4) continue;
            const u = ((stop.x - x) * dx + (stop.y - y) * dy) / length;
            const side = ((stop.x - x) * dy - (stop.y - y) * dx) / length;
            const s = lane.cum[i] + u - BUS_DOOR_X;
            if (u < 0 || u > length || side < 1.35 || side >= distance ||
                s < 7 || s > lane.length - lane.stopBack - 10) continue;
            best = { stop, lane, s }; distance = side;
        }
        return best;
    }
    const docks = (options.transitStops ?? []).map(mapStop).filter((stop): stop is Dock => !!stop);
    function laneRoute(start: Seg, end: Seg, circuit = false): Seg[] | null {
        if (start === end && !circuit) return [start];
        const search = [start], parent = new Map<Seg, Seg | null>([[start, null]]);
        for (let i = 0; i < search.length; i++) for (const connector of search[i].outConns) {
            const to = connector.toLane!;
            if (!lanesFor('bus').has(to)) continue;
            if (to === end) {
                const path = [end];
                for (let p: Seg | null = search[i]; p; p = parent.get(p)!) path.push(p);
                return path.reverse();
            }
            if (!parent.has(to)) { parent.set(to, search[i]); search.push(to); }
        }
        return null;
    }
    let bus = docks.length >= 2 ? agents.find(a => a.kind === 'bus' &&
        docks.filter(dock => laneRoute(a.seg, dock.lane) && laneRoute(dock.lane, a.seg)).length >= 2) : undefined;
    if (!bus && docks.length >= 2 && agents.length < 60) {
        const dock = docks.find(a => docks.some(b => a !== b && laneRoute(a.lane, b.lane) && laneRoute(b.lane, a.lane)) &&
            !a.lane.occ.some(other => Math.abs(other.s - a.s) < 16));
        if (dock) {
            const { lane, s } = dock, spec = VEHICLES.bus;
            bus = { id: agents.length, x: 0, y: 0, heading: 0, scale: 1, speed: 0, roadId: lane.roadId,
                length: spec.length, kind: 'bus', modelWidth: spec.width, seg: lane, s, idx: 0, route: [lane],
                ri: 0, permits: [], requested: null, wait: 0, factor: .95, lateral: 0, targetHeading: 0 };
            lane.occ.push(bus); place(bus); bus.heading = bus.targetHeading;
            agents.push(bus);
        }
    }
    const origin = bus?.seg;
    const line = origin ? docks.filter(dock => laneRoute(origin, dock.lane) && laneRoute(dock.lane, origin)) : [];
    const transit = bus && line.length >= 2 ? new Transit(line.map(dock => dock.stop)) : undefined;
    let nextDock = bus ? line.findIndex(dock => dock.lane === bus!.seg && dock.s >= bus!.s - .01) : 0;
    if (nextDock < 0) nextDock = 0;
    function routeFrom(a: TrafficAgent, lane: Seg, station = 0): Seg[] {
        if (transit && a === bus) {
            const dock = line[nextDock];
            const path = laneRoute(lane, dock.lane, lane === dock.lane && station > dock.s);
            if (path && path.length > 1) return path;
        }
        return planRoute(net, lane, random, lanesFor(a.kind));
    }
    if (transit && bus) {
        transit.addBus(bus.id);
        bus.route = routeFrom(bus, bus.seg, bus.s);
    }

    const leaderGap = (a: TrafficAgent): { gap: number; speed: number; same: boolean } | null => {
        let seg = a.seg, best: TrafficAgent | null = null, bestS = Infinity;
        for (const o of seg.occ) if (o !== a && (o.s > a.s || (o.s === a.s && o.id > a.id)) && o.s < bestS) { best = o; bestS = o.s; }
        if (best) return { gap: best.s - best.length / 2 - a.s - a.length / 2, speed: best.speed, same: true };
        let ahead = seg.length - a.s;
        for (let hops = 0; hops < 3 && ahead < HORIZON; hops++) {
            const next = nextSeg(a, seg);
            if (!next) return null;
            let nearest: TrafficAgent | null = null, ns = Infinity;
            for (const o of next.occ) if (o !== a && o.s < ns) { nearest = o; ns = o.s; }
            if (nearest) return { gap: ahead + nearest.s - nearest.length / 2 - a.length / 2, speed: nearest.speed, same: false };
            ahead += next.length; seg = next;
        }
        return null;
    };

    const bendLimit = (a: TrafficAgent): number => {
        let limit = Infinity, seg = a.seg, base = -a.s;
        for (let hops = 0; hops < 2; hops++) {
            for (let k = Math.max(0, hops ? 0 : a.idx); k < seg.n; k++) {
                const d = base + seg.cum[k];
                if (d < 0) continue;
                if (d > HORIZON) break;
                limit = Math.min(limit, Math.sqrt(seg.cap[k] * seg.cap[k] + 2 * BRAKE * d));
            }
            if (base + seg.length > HORIZON) break;
            const next = nextSeg(a, seg);
            if (!next) break;
            base += seg.length; seg = next;
        }
        return limit;
    };

    const removeFrom = (list: TrafficAgent[], a: TrafficAgent) => { const i = list.indexOf(a); if (i >= 0) list.splice(i, 1); };

    const tryGrant = (a: TrafficAgent, conn: Seg): boolean => {
        const node = net.nodes[conn.node], exit = conn.toLane!;
        if (exit.occ.some(o => o.s < a.length + 5)) return false;
        // Against everybody who is in, or has been given, a move anywhere: junctions that lie close together share their paths.
        for (const o of agents) {
            if (o === a) continue;
            if (o.seg.isConn && pathsConflict(o.seg, conn)) return false;
            if (o.permits.some(pc => pc !== o.seg && pathsConflict(pc, conn))) return false;
        }
        const expired = a.wait > PRIORITY_AFTER, place = node.queue.indexOf(a);
        for (const [i, q] of node.queue.entries()) {
            if (q === a || !q.requested || !pathsConflict(q.requested, conn)) continue;
            const qExpired = q.wait > PRIORITY_AFTER;
            if (qExpired ? !expired || q.wait > a.wait || (q.wait === a.wait && q.id < a.id) : !expired && i < place) return false;
        }
        return true;
    };

    /** Permits for a move and, when the lane after it is too short to wait in, for the next junction's move too. */
    const grant = (a: TrafficAgent, conn: Seg): boolean => {
        const chain = [conn];
        for (let c = conn, at = a.ri + 1; c.toLane!.length - c.toLane!.stopBack < a.length + 1 && chain.length < 3; at++) {
            const after = a.route[at + 1];
            const next = after && net.connectors.get(c.toLane!.id * 100003 + after.id);
            if (!next || !net.nodes[next.node].controlled) break;
            // The lane between the two junctions is too short to wait in: the second light must be green too.
            const light = signals.stateOfLane(c.toLane!.laneIndex);
            if (light && light !== 'green') return false;
            chain.push(next); c = next;
        }
        if (!chain.every(c => tryGrant(a, c))) return false;
        for (const c of chain) { const node = net.nodes[c.node]; removeFrom(node.queue, a); node.inside.push(a); a.permits.push(c); }
        return true;
    };


    const step = (a: TrafficAgent, dt: number, emergency: ReadonlyArray<EmergencyVehicle>, walkers: ReadonlyArray<Point2>) => {
        const seg = a.seg;
        let target = seg.vmax * a.factor, maxMove = Infinity;
        if (seg.hierarchy === 'lane') target = Math.min(target, LANE_LIMIT);
        target = Math.min(target, bendLimit(a));
        let docking = false;
        if (transit && a === bus) {
            const dock = line[nextDock], remaining = dock.s - a.s;
            if (seg === dock.lane && remaining >= -1e-5) {
                if (remaining <= .025 && a.speed < .1) {
                    const c = Math.cos(a.heading), s = Math.sin(a.heading);
                    transit.visit(a.id, dock.stop.id, { x: a.x + BUS_DOOR_X * c - BUS_DOOR_Y * s,
                        y: a.y + BUS_DOOR_X * s + BUS_DOOR_Y * c, heading: a.heading }, a.speed);
                    if (transit.dwell(a.id, dt)) { a.speed = 0; return; }
                    transit.depart(a.id);
                    nextDock = (nextDock + 1) % line.length;
                    if (!a.permits.length && !a.requested) { a.route = routeFrom(a, seg, a.s); a.ri = 0; }
                } else {
                    docking = true;
                    target = Math.min(target, Math.sqrt(2 * BRAKE * remaining));
                    maxMove = Math.min(maxMove, remaining);
                }
            }
        }

        const leader = leaderGap(a);
        if (leader) {
            const gap = Math.max(0, leader.gap - MIN_GAP), bt = BRAKE * HEADWAY;
            target = Math.min(target, -bt + Math.sqrt(bt * bt + leader.speed * leader.speed + 2 * BRAKE * gap));
            maxMove = Math.min(maxMove, Math.max(0, leader.gap - .3));
        }

        // Whatever is right in front of the bumper, on any path: stop (the car with the lower number goes first).
        const gx = Math.cos(a.heading), gy = Math.sin(a.heading);
        for (const b of agents) {
            if (b === a) continue;
            const dx = b.x - a.x, dy = b.y - a.y;
            if (dx > 9 || dx < -9 || dy > 9 || dy < -9) continue;
            const along = dx * gx + dy * gy;
            if (along <= 0 || along > 9) continue;
            const side = dx * gy - dy * gx;
            if (Math.abs(side) > (a.scale * a.modelWidth + b.scale * b.modelWidth) / 2 * .75) continue;
            const same = Math.cos(b.heading - a.heading) > .5;
            if (!same && b.id > a.id && b.speed >= .5) continue;     // a moving car with the higher number gives way to me
            const room = Math.max(0, along - a.length / 2 - (same ? b.length / 2 : .9) - .4);
            maxMove = Math.min(maxMove, room);
            target = Math.min(target, same ? Math.min(target, -BRAKE * HEADWAY + Math.sqrt((BRAKE * HEADWAY) ** 2 + b.speed * b.speed + 2 * BRAKE * room)) : Math.sqrt(2 * BRAKE * room));
        }

        // Junction ahead: ask for the permit of the planned move; without it stop at the line.
        if (!seg.isConn && !docking) {
            const node = net.nodes[seg.to], next = a.route[a.ri + 1];
            const conn0 = next && net.connectors.get(seg.id * 100003 + next.id);
            // A move into a lane too short to wait in is controlled even where the junction is not: the junction after it is part of it.
            const chained = !!conn0 && conn0.toLane!.length - conn0.toLane!.stopBack < a.length + 1 && net.nodes[conn0.toLane!.to].controlled;
            if ((node.controlled || chained) && conn0) {
                const conn = conn0, light = signals.stateOfLane(seg.laneIndex);
                const toLine = seg.length - seg.stopBack - a.s - a.length / 2;
                if (light === 'red' && toLine >= -1e-6 && a.permits[0] === conn) {
                    // A driver held upstream by a queue may still hold a permit from the previous phase.
                    for (const permit of a.permits) removeFrom(net.nodes[permit.node].inside, a);
                    a.permits.length = 0;
                }
                if (a.permits[0] !== conn) {
                    // The traffic light: red stops the car at the line; yellow stops it when it can still brake comfortably.
                    // Yellow: stop when that takes no more than 1.4 x the comfortable braking; a car already braking keeps to it (no wavering).
                    const stopForLight = light === 'red' || (light === 'yellow' && a.speed * a.speed / (2 * Math.max(.3, toLine - .5)) <= BRAKE * 1.4);
                    if (stopForLight) {
                        // A request left in the queue would hold up the cars of the green phase that cross it.
                        if (a.requested) { removeFrom(node.queue, a); a.requested = null; }
                    } else if (!leader?.same && toLine < 8 + a.speed * a.speed / (2 * BRAKE)) {
                        if (!a.requested) { a.requested = conn; node.queue.push(a); a.wait = 0; }
                        else a.wait += dt;
                        if (grant(a, conn)) a.requested = null;
                    }
                    if (a.permits[0] !== conn) {
                        const clearance = stopForLight ? .005 : .25;
                        target = Math.min(target, Math.sqrt(2 * BRAKE * Math.max(0, toLine - clearance)));
                        maxMove = Math.min(maxMove, Math.max(0, toLine - clearance));
                    }
                }
            }
        }

        // Emergency vehicles: stop for one ahead, make room for one coming up from behind.
        let shift = 0;
        const hx = Math.cos(a.heading), hy = Math.sin(a.heading);
        for (const e of emergency) {
            const dx = e.x - a.x, dy = e.y - a.y, along = dx * hx + dy * hy, side = dx * hy - dy * hx;
            if (Math.abs(side) > 3.4) continue;
            if (along > 0 && along < 11) { target = Math.min(target, Math.sqrt(2 * BRAKE * Math.max(0, along - 5))); maxMove = Math.min(maxMove, Math.max(0, along - 4.5)); shift = Math.max(shift, .35); }
            else if (along <= 0 && along > -26 && Math.cos(angleDiff(a.heading, e.heading)) > .3) { target = Math.min(target, 3.2); shift = Math.max(shift, .45); }
        }
        // People on a crossing: stop in front of them. In the corridor of the car, and anyone close to its nose, wherever it points.
        // The car looks as far ahead as it needs to stop (a fast car on the avenue further than a slow one in a lane).
        const look = Math.max(18, 9 + a.length / 2 + a.speed * a.speed / (2 * BRAKE)), box = look + 6;
        for (const w of walkers) {
            const dx = w.x - a.x, dy = w.y - a.y;
            if (dx > box || dx < -box || dy > box || dy < -box) continue;
            const along = dx * hx + dy * hy, side = Math.abs(dx * hy - dy * hx), half = a.modelWidth / 2 + 3.2;
            const near = Math.hypot(dx, dy) < a.length / 2 + 2.4 && along > -a.length / 2;
            if ((along > 0 && along < look && side < half) || near) {
                const room = Math.max(0, along - a.length / 2 - 3.3);
                target = Math.min(target, Math.sqrt(2 * BRAKE * room));
                maxMove = Math.min(maxMove, near ? 0 : Math.max(0, along - a.length / 2 - 2.6));
            }
        }
        a.lateral += (Math.min(shift, Math.max(0, seg.width / 4 - a.modelWidth / 2 - .1)) - a.lateral) * Math.min(1, dt * 3);

        const accel = Math.max(-7, Math.min(ACCEL, (target - a.speed) * 1.8));
        a.speed = Math.max(0, a.speed + accel * dt);
        const move = Math.min(a.speed * dt, maxMove);
        if (move < a.speed * dt) a.speed = move / dt;
        a.s += move;

        while (a.s >= a.seg.length) {
            const cur = a.seg;
            if (cur.isConn) {
                const lane = cur.toLane!;
                if (net.nodes[cur.node].inside.includes(a)) removeFrom(net.nodes[cur.node].inside, a);
                if (a.permits[0] === cur) a.permits.shift();
                a.ri++;
                if (a.ri >= a.route.length - 1) { a.route = routeFrom(a, lane); a.ri = 0; }
                enter(a, lane, a.s - cur.length);
            } else {
                const next = a.route[a.ri + 1];
                const conn = next && net.connectors.get(cur.id * 100003 + next.id);
                if (!conn) { a.s = cur.length; a.speed = 0; break; }
                enter(a, conn, a.s - cur.length);
            }
        }
        place(a);
        a.heading += angleDiff(a.heading, a.targetHeading) * Math.min(1, dt * 14);
    };

    const inactive = new Set<TrafficAgent>();
    return {
        agents, network: net, signals, transit,
        setActive(agent, active) {
            const index = agents.indexOf(agent);
            if (index < 0 && !inactive.has(agent)) return false;
            if ((index >= 0) === active) return true;
            if (agent.seg.isConn || agent.requested || agent.permits.length) return false;
            if (active) {
                if (agents.some(other => Math.hypot(other.x-agent.x,other.y-agent.y) < 14)) return false;
                inactive.delete(agent);
                agents.push(agent);
                agent.seg.occ.push(agent);
            } else {
                inactive.add(agent);
                agents.splice(index,1);
                const slot = agent.seg.occ.indexOf(agent);
                if (slot >= 0) agent.seg.occ.splice(slot,1);
            }
            return true;
        },
        update(dt, emergency = [], walkers = []) {
            dt = Math.min(dt, .1);
            if (dt <= 0) return;
            signals.update(dt);
            for (const a of agents) step(a, dt, emergency, walkers);
        }
    };
}
