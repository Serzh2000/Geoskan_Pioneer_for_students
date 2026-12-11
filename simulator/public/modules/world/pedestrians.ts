import * as THREE from 'three';
import { seededRandom, type Point2 } from '../environment/training/geography.js';
import type { TrainingLayout } from '../environment/training/layout.js';
import { createPerson, dressPerson, placePerson, promoteCivilian, type PoseMode } from './actors.js';
import { createBenchSeat } from '../environment/kudrovo/behavior-seat.js';
import { loadAnimatedPedestrian, loadCityPedestrian, pedestrianAnimationSlot, pedestrianCastHeight, pedestrianCastVariant } from './animated-pedestrian.js';
import { cityPeopleCatalogUnavailable, cityPedestrianProfession, currentCityPeopleCatalog, hasCityPedestrianProfile,
    prepareVisibleCityPeople, resolveCityPedestrian, trainingPedestrianIdentity, type CityPedestrianItem } from './city-pedestrian-catalog.js';
import { civilianOutfit, civilianSex, personSize, type BodyProfile, type PersonSize } from './person-model.js';
import type { CivilianSex } from './person-appearance.js';
import { briskWalk, stepLength, STRIDES, type Stride } from './person-gait.js';
import {
    bindPedestrianRig, PersonAccessory, reach, STROLLER_HALF_LENGTH, STROLLER_HALF_WIDTH, STROLLER_OFFSET, strollerAhead, strollerHitsCircle,
    type Accessory, type Ground, type WheeledPose
} from './person-accessories.js';
import { crowdSilhouettes, prepareSilhouettes } from './person-lod.js';
import { createBakedCrowd } from './pedestrian-crowd-lod.js';
import { easeTurn, turnSteps, type PedestrianTurn } from './pedestrian-turn.js';
import { strollerHitsSolid, strollerSweep } from './stroller-path.js';
import { angleDiff, Gait, turnToward } from './walkers.js';
import { crossingSignalHead, type Signal, type Signals, type SignalState } from './signals.js';
import { buildWalkNet, type PointOfInterest, type WalkEdge, type WalkNet } from './walknet.js';
import { CityPeople, isDog, type CityClimate, type Resident } from './people-routines.js';
import { MobileEquipment } from './people-equipment.js';
import type { Transit } from './transit.js';

/*
 * The people of the town going about their business, pure logic plus a thin view. Each one has a goal (a bus stop, a bench,
 * a cafe table, the door of a house, a corner of a park), walks there along the footpaths (walknet.ts), stays a while and
 * chooses the next. Where a footpath crosses a carriageway the walker waits at the kerb until no car is coming and steps
 * out only then; the cars (traffic.ts) in turn stop for anyone on the crossing. People keep to the right of the path, slow
 * down for the one in front and never stop on the road. Everything is seeded: the same seed gives the same town.
 */
export const WALK_MIN = 1.1, WALK_MAX = 1.5, JOG = 3;
const ACCEL = 1.6, DECEL = 3;
const LANE = .3, SIDE = .75;                 // m off the middle of a path: walking on the right, standing at the edge
const KERB_SETBACK = .35;                    // clearance before a crossing when traffic is still passing
const STROLLER_KERB_SETBACK = 1.75;          // room for the cart and for people coming off the crossing
const TURN = 4;                              // rad/s
const MAX_PEDS = 70, METRES_PER_PERSON = 30;
const WAIT_GIVE_UP = 30;                     // s at a kerb before choosing another way
export const LOD_FAR = 130;                  // m from the focus (camera, drone): further away people are only roughly simulated
const NEAR = 20, MIDDLE = 60, FAR_POSE = 100;   // m: figures nearer than NEAR are posed every frame, then 30, 15 and 8 times a second
const LOD_STEP = .25;                        // s between updates of the far ones

export type PedState = 'walk' | 'wait' | 'dwell' | 'inside';
export interface Pedestrian {
    id: number; x: number; y: number; heading: number; speed: number;
    /** Final facing requested by the current route, local activity or bench approach. */
    turnGoal?: number;
    state: PedState; pose: PoseMode; visible: boolean; jogger: boolean;
    /** True while on a carriageway (a crossing). */
    onCrossing: boolean;
    /** The place being walked to, null when strolling. */
    goal: PointOfInterest | null;
    /** Seconds the person has spent not moving without choosing to (for tests and the audit). */
    stalled: number;
    /** Seconds a car has stood in this person's way on a crossing. */
    carHold: number;
    /** Far from the drone. Simulation runs at a lower rate, drawing still follows the camera. */
    asleep: boolean;
    profile: BodyProfile; stride: Stride; size: PersonSize; accessory?: Accessory;
    day?: Resident;
    stroller?: WheeledPose; parked?: WheeledPose; pickup?: WheeledPose;
    strollerWait: number; strollerTravel: number; distance: number; rearCrossing: number;
    crossingExit?: Point2 & { dx: number; dy: number };
    cadence: number; nextStep: number;
    // internals
    path: number[]; edges: WalkEdge[]; i: number; u: number; ox: number; oy: number; shift: number; /** Speed over the ground (what the legs follow). */ pace: number; wanted: number; timer: number; permit: number; avoid: number; waited: number; lag: number; recheck: number;
}
/** What the walkers must look out for: moving things on the roads. */
export type Vehicle = { x: number; y: number; heading: number; speed: number; length?: number; /** Real width of the body (a bus is 2.5 m wide). */ width?: number; /** Emergency vehicles do not give way. */ siren?: boolean };
const NO_VEHICLES: readonly Vehicle[] = [];
export interface Crowd {
    net: WalkNet; peds: Pedestrian[];
    city?: CityPeople;
    cancelRoute?(id: number): void;
    update(dt: number, vehicles?: ReadonlyArray<Vehicle>, focus?: Point2 | null): void;
    /** Places of everybody who is on a crossing right now: the cars give way to these. */
    onRoad(): Point2[];
    /** State of the cars' light for the road a crossing goes over, or null when no signal controls it. People cross on red. */
    signalState(crossing: number): SignalState | null;
}

const dist = (a: Point2, b: Point2) => { const dx = a.x - b.x, dy = a.y - b.y; return Math.sqrt(dx * dx + dy * dy); };

/** Binary heap on [cost, node]. */
class Heap {
    private items: Array<[number, number]> = [];
    get size() { return this.items.length; }
    push(cost: number, node: number) {
        const a = this.items; a.push([cost, node]);
        for (let i = a.length - 1; i > 0;) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; }
    }
    pop(): [number, number] {
        const a = this.items, top = a[0], last = a.pop()!;
        if (a.length) {
            a[0] = last;
            for (let i = 0; ;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < a.length && a[l][0] < a[m][0]) m = l; if (r < a.length && a[r][0] < a[m][0]) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; }
        }
        return top;
    }
}

function route(net: WalkNet, from: number, to: number, avoidZone = -1): number[] | null {
    const n = net.nodes.length, cost = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1);
    const heap = new Heap(); cost[from] = 0; heap.push(0, from);
    while (heap.size) {
        const [c, node] = heap.pop();
        if (c > cost[node]) continue;
        if (node === to) break;
        for (const e of net.nodes[node].adj) {
            // A crossing costs time at the kerb; the one that kept someone waiting for too long costs a lot.
            const next = c + e.length + (e.crossing >= 0 ? (e.crossing === avoidZone ? 400 : 1.5) : 0);
            if (next < cost[e.to]) { cost[e.to] = next; prev[e.to] = node; heap.push(next, e.to); }
        }
    }
    if (!Number.isFinite(cost[to])) return null;
    const out: number[] = [];
    for (let v = to; v >= 0; v = prev[v]) out.push(v);
    return out.reverse();
}

function distanceToSegment(p: Point2, a: Point2, b: Point2): { d: number; t: number } {
    const dx = b.x - a.x, dy = b.y - a.y, sq = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / sq));
    return { d: Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t), t };
}

/**
 * Is it safe to step out onto the stretch a -> b of carriageway? Not when a vehicle is on or right next to it, nor when
 * one is coming that could not stop before it (cars give way to people on a crossing, but never rely on it: emergency
 * vehicles do not).
 */
export function crossingThreatened(a: Point2, b: Point2, vehicles: ReadonlyArray<Vehicle>): boolean {
    for (const v of vehicles) {
        const reach = 3.4 + (v.length ?? 4.2) / 2;
        const { d, t } = distanceToSegment(v, a, b);
        if (d < reach) return true;
        if (v.speed < .4) continue;
        const hx = Math.cos(v.heading), hy = Math.sin(v.heading);
        const q = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        const along = (q.x - v.x) * hx + (q.y - v.y) * hy, across = Math.abs((q.x - v.x) * hy - (q.y - v.y) * hx);
        const stop = v.siren ? 10 + v.speed * 3.2 : 6 + v.speed * 1.3 + v.speed * v.speed / 6.4;
        if (along > 0 && across < 3.4 && along < stop + reach) return true;
        // A vehicle turning towards the crossing is not heading at it yet: anything fast and close counts.
        if (d < 9 + v.speed * 1.2 && v.speed > 1.5) return true;
    }
    return false;
}

export function createCrowd(layout: TrainingLayout, options: {
    seed?: number; count?: number; net?: WalkNet; signals?: Signals; ground?: Ground;
    city?: { climate(): CityClimate; transit?: Transit };
} = {}): Crowd {
    const net = options.net ?? buildWalkNet(layout, options.city ? {} : undefined);
    const random = seededRandom((options.seed ?? layout.seed) ^ 0x5eed11);
    const peds: Pedestrian[] = [], strollers: Pedestrian[] = [];
    const city = options.city ? new CityPeople(net, peds, options.seed ?? layout.seed, options.city.climate, options.city.transit) : undefined;
    const bigComponents = net.components.map((len, i) => ({ len, i })).filter(c => c.len >= 40);
    const totalLength = bigComponents.reduce((s, c) => s + c.len, 0);
    const wanted = options.count !== undefined ? Math.min(options.count, Math.floor(totalLength / 12)) : Math.min(MAX_PEDS, Math.floor(totalLength / METRES_PER_PERSON));
    const nodesOf = new Map<number, number[]>(), poisOf = new Map<number, PointOfInterest[]>();
    const reservedSeats = new Set<number>();
    const seatKey = (bench: Extract<PointOfInterest, { kind: 'bench' }>) => bench.node * 3 + (bench.seat ?? 2);
    const traits = seededRandom((options.seed ?? layout.seed) ^ 0x734e21);
    const mix = Math.floor(traits() * 20);
    net.nodes.forEach((n, i) => { if (!n.benchAccess) (nodesOf.get(n.component) ?? nodesOf.set(n.component, []).get(n.component)!).push(i); });
    for (const p of net.pois) {
        if (city && (p.kind === 'school' || p.kind === 'shop' || p.kind === 'gas' || p.kind === 'play')) continue;
        const c = net.nodes[p.node].component; (poisOf.get(c) ?? poisOf.set(c, []).get(c)!).push(p);
    }
    const free = (node: number) => net.nodes[node].adj.every(e => e.crossing < 0);

    // A crossing near a traffic light obeys it: people step out only while the cars of the road they cross are held on red.
    const gates: Array<{ signal: Signal; group: number } | null> = net.crossings.map(crossing => {
        const head = crossingSignalHead(crossing, options.signals?.heads ?? []);
        const signal = head && options.signals?.signals.find(s => s.node === head.node);
        return head && signal ? { signal, group: head.group } : null;
    });
    // Red now and still red for the time it takes to cross (and the all-red gap that follows covers the stragglers).
    const lightRed = (crossing: number, duration: number) => {
        const g = gates[crossing];
        return !g || (options.signals!.stateOfGroup(g.signal, g.group) === 'red' && options.signals!.stateAfter(g.signal, g.group, duration) === 'red');
    };

    function setPath(ped: Pedestrian, path: number[]) {
        ped.path = path;
        ped.edges = [];
        for (let k = 0; k + 1 < path.length; k++) ped.edges.push(net.nodes[path[k]].adj.find(e => e.to === path[k + 1])!);
    }

    function plan(ped: Pedestrian, from: number) {
        if (ped.goal?.kind === 'bench') reservedSeats.delete(seatKey(ped.goal));
        ped.pose = 'idle';
        const component = net.nodes[from].component, pool = poisOf.get(component) ?? [], nodes = nodesOf.get(component) ?? [];
        const planned = city?.goal(ped, from, bench => !reservedSeats.has(seatKey(bench)));
        for (let tries = 0; tries < 6; tries++) {
            let goal: PointOfInterest | null = null, node: number;
            if (tries === 0 && planned) {
                goal = planned; node = goal.node;
                if (node === from) {
                    ped.goal = goal; setPath(ped, [from]); ped.i = ped.u = 0;
                    arrive(ped); return;
                }
            } else if (pool.length && random() < .8) {
                // Of a few places the nearest: people go to what is close more often than to what is far.
                let best = Infinity;
                for (let k = 0; k < 4; k++) {
                    const c = pool[Math.floor(random() * pool.length)], d = (c.x - ped.x) * (c.x - ped.x) + (c.y - ped.y) * (c.y - ped.y);
                    if (c.kind === 'bench' && reservedSeats.has(seatKey(c))) continue;
                    if (goal?.kind === 'bench' && ped.stroller && c.kind !== 'bench') continue;
                    if (c.node !== from && d < best) { best = d; goal = c; }
                }
                if (!goal) continue;
                node = goal.node;
            }
            else { node = nodes[Math.floor(random() * nodes.length)]; if (!free(node)) continue; }
            if (node === from) continue;
            const path = route(net, from, node, ped.avoid);
            if (!path || path.length < 2) continue;
            if (goal?.kind === 'bench') reservedSeats.add(seatKey(goal));
            setPath(ped, path); ped.i = 0; ped.u = 0; ped.goal = goal; ped.state = 'walk'; ped.permit = -1;
            return;
        }
        // Nowhere to go from here: stand a while.
        setPath(ped, [from]); ped.i = 0; ped.u = 0; ped.goal = null; ped.state = 'dwell'; ped.timer = 3 + random() * 4;
    }

    function cartBlocked(ped: Pedestrian, at: WheeledPose, vehicles: readonly Vehicle[] = []): boolean {
        for (const solid of net.nearbySolids?.(at.x, at.y) ?? []) {
            if (strollerHitsSolid(at, solid)) return true;
        }
        for (const other of peds) {
            if (other !== ped && other.visible && strollerHitsCircle(at, other.x, other.y, other.size.radius + .026)) return true;
        }
        for (const other of strollers) {
            if (other !== ped && other.visible && other.stroller &&
                strollerHitsCircle(at, other.stroller.x, other.stroller.y, .57)) return true;
        }
        for (const v of vehicles) {
            const length = (v.length ?? 4.2) / 2, width = (v.width ?? 1.9) / 2;
            const dx = at.x - v.x, dy = at.y - v.y;
            if (Math.abs(dx) > length + 1 || Math.abs(dy) > length + 1) continue;
            const c = Math.cos(v.heading), s = Math.sin(v.heading);
            if (Math.abs(dx * c + dy * s) < length + .56 && Math.abs(-dx * s + dy * c) < width + .56) return true;
        }
        return false;
    }

    function insideOtherCart(ped: Pedestrian, x: number, y: number): boolean {
        return strollers.some(other => other !== ped && other.visible && other.stroller &&
            strollerHitsCircle(other.stroller, x, y, ped.size.radius + .007));
    }

    function updateCart(ped: Pedestrian, to: WheeledPose, vehicles: readonly Vehicle[]): boolean {
        const from = ped.stroller!;
        if (from.x === to.x && from.y === to.y && from.heading === to.heading) return true;
        if (!strollerSweep(from, to, p => cartBlocked(ped, p, vehicles), options.ground)) return false;
        ped.strollerTravel += dist(from, to);
        ped.stroller = to;
        return true;
    }

    // Spawn: along the footpaths in proportion to their length, never on a crossing and never on top of each other.
    for (let tries = 0; peds.length < wanted && tries < wanted * 40; tries++) {
        let pick = random() * totalLength, comp = bigComponents[0].i;
        for (const c of bigComponents) { pick -= c.len; if (pick <= 0) { comp = c.i; break; } }
        const nodes = nodesOf.get(comp)!, start = nodes[Math.floor(random() * nodes.length)];
        if (!free(start)) continue;
        const at = net.nodes[start];
        if (peds.some(o => dist(o, at) < 3)) continue;
        // A rotated twenty-person distribution keeps small crowds close to the intended mix.
        const slot = (peds.length * 7 + mix) % 20;
        const child = slot < 3, elder = slot >= 3 && slot < 7;
        const profile = child ? 'Child' : elder ? 'Elder' : city && (slot === 10 || slot === 11) ? 'Schoolkid' :
            city && (slot === 12 || slot === 13) ? 'Teen' : 'Adult';
        const running = random() < .08;
        const adultPace = WALK_MIN + random() * (WALK_MAX - WALK_MIN);
        const style = traits();
        const stroller = slot === 7;
        const bags = slot === 8 || slot === 9;
        const stride: Stride = profile === 'Schoolkid' ? 'school' : profile === 'Teen' ? 'teen' : child ? (style < .27 ? 'skip' : 'child') : elder ? 'elder'
            : stroller ? 'stroller' : bags ? 'bags' : running ? 'jog' : 'adult';
        const accessory: Accessory | undefined = stroller ? 'Stroller' : bags ? 'ShoppingBag' : child
            ? (style < .60 ? 'Ball' : undefined) : elder
                ? (style < .50 ? 'Cane' : style < .72 ? 'ShoppingTrolley' : undefined) : undefined;
        const size = personSize(profile);
        const ped: Pedestrian = { id: peds.length, x: at.x, y: at.y, heading: random() * Math.PI * 2, speed: 0, state: 'walk', pose: 'idle', visible: true,
            jogger: stride === 'jog' || stride === 'skip', onCrossing: false, profile, stride, size, accessory,
            distance: 0, strollerTravel: 0, strollerWait: 0, rearCrossing: -1, cadence: 0, nextStep: 0,
            goal: null, stalled: 0, carHold: 0, asleep: false, path: [start], edges: [], i: 0, u: 0, ox: 0, oy: 0, shift: 0, pace: 0,
            wanted: stride === 'adult' ? adultPace : STRIDES[stride].speed,
            timer: 0, permit: -1, avoid: -1, waited: 0, lag: 0, recheck: 0 };
        if (stroller && city) ped.stroller = strollerAhead(ped.x, ped.y, ped.heading);
        city?.attach(ped, start);
        const companion = !city && child && style < .8 ? peds.find(other => other.profile === 'Adult' && !other.accessory &&
            other.path.length > 2 && other.goal?.kind !== 'bench' &&
            net.nodes[other.path[0]].component === at.component &&
            !peds.some(p => p.profile === 'Child' && dist(p, other) < 2)) : undefined;
        if (companion) {
            const c = Math.cos(companion.heading), v = Math.sin(companion.heading);
            const x = companion.x + c * .65 + v * .18, y = companion.y + v * .65 - c * .18;
            if (companion.edges[0].length > 1.1 && companion.edges[0].crossing < 0 && !peds.some(p => Math.hypot(p.x - x, p.y - y) < .60)) {
                setPath(ped, companion.path); ped.goal = companion.goal;
                ped.u = .65; ped.ox = v * .18; ped.oy = -c * .18; ped.x = x; ped.y = y;
            }
        }
        if (ped.path.length === 1) plan(ped, start);
        if (ped.path.length > 1) { const b = net.nodes[ped.path[1]], a = net.nodes[ped.path[0]]; ped.heading = Math.atan2(b.y - a.y, b.x - a.x); }
        if (stroller) {
            ped.stroller = strollerAhead(ped.x, ped.y, ped.heading);
            if (cartBlocked(ped, ped.stroller)) {
                if (ped.goal?.kind === 'bench') reservedSeats.delete(seatKey(ped.goal));
                continue;
            }
            strollers.push(ped);
        }
        peds.push(ped);
    }
    city?.formParties();

    const cell = 2;
    // Buckets by cell; two cells may share a bucket (the distance tests sort that out), so no map and no allocation per frame.
    const BUCKETS = 4096;
    const buckets: Pedestrian[][] = Array.from({ length: BUCKETS }, () => []);
    const key = (cx: number, cy: number) => ((Math.imul(cx, 73856093)) ^ Math.imul(cy, 19349663)) & (BUCKETS - 1);
    const active: Pedestrian[][] = [];
    const reindex = () => {
        for (let i = 0; i < active.length; i++) active[i].length = 0;
        active.length = 0;
        for (const p of peds) if (p.visible && !p.asleep) {
            const bucket = buckets[key(Math.floor(p.x / cell), Math.floor(p.y / cell))];
            if (!bucket.length) active.push(bucket);
            bucket.push(p);
        }
    };
    const edgeOf = (ped: Pedestrian, i: number) => ped.edges[i];

    function step(ped: Pedestrian, dt: number, vehicles: ReadonlyArray<Vehicle>) {
        ped.onCrossing = false;
        if (city?.local(ped, dt)) return;
        if (ped.state === 'inside') {
            ped.timer -= dt; ped.speed = 0;
            if (ped.timer <= 0) {
                // Comes out of the door once nobody stands in it.
                const door = net.nodes[ped.path[ped.path.length - 1]];
                if (peds.some(o => o !== ped && o.visible && !o.asleep && (o.x - door.x) * (o.x - door.x) + (o.y - door.y) * (o.y - door.y) < 1.2)) { ped.timer = .5; return; }
                ped.visible = true; plan(ped, ped.path[ped.path.length - 1]);
            }
            return;
        }
        if (ped.state === 'dwell') {
            if (ped.parked && ped.timer <= 0 && ped.pickup) {
                ped.pose = 'idle';
                const pickup = ped.pickup, distance = dist(ped, pickup);
                if (distance > .7 * dt) {
                    ped.x += (pickup.x - ped.x) * .7 * dt / distance;
                    ped.y += (pickup.y - ped.y) * .7 * dt / distance;
                    return;
                }
                ped.turnGoal = pickup.heading;
                ped.heading = turnToward(ped.heading, pickup.heading, dt, TURN);
                if (Math.abs(angleDiff(ped.heading, pickup.heading)) > .04) return;
                const from = ped.path[ped.path.length - 1];
                ped.stroller = ped.parked;
                ped.parked = ped.pickup = undefined;
                ped.ox = ped.x - net.nodes[from].x; ped.oy = ped.y - net.nodes[from].y;
                plan(ped, from);
                return;
            }
            ped.timer -= dt; ped.speed = Math.max(0, ped.speed - DECEL * dt);
            ped.pace = Math.max(0, ped.pace - DECEL * dt);
            ped.pose = 'idle';
            if (ped.goal?.kind === 'bench') {
                const seat = ped.goal;
                const dx = seat.x - ped.x, dy = seat.y - ped.y, distance = Math.hypot(dx, dy);
                if (distance > .8 * dt) {
                    ped.x += dx / distance * .8 * dt;
                    ped.y += dy / distance * .8 * dt;
                } else {
                    ped.x = seat.x; ped.y = seat.y;
                    ped.turnGoal = seat.heading;
                    ped.heading = turnToward(ped.heading, seat.heading, dt, TURN);
                    if (ped.speed === 0 && Math.abs(angleDiff(ped.heading, seat.heading)) < .1) {
                        ped.pose = 'sit'; ped.pace = 0;
                    }
                }
            }
            if (ped.timer <= 0 && !ped.parked) {
                const from = ped.path[ped.path.length - 1];
                if (city) { ped.ox = ped.x - net.nodes[from].x; ped.oy = ped.y - net.nodes[from].y; }
                plan(ped, from);
            }
            return;
        }
        if (ped.i >= ped.path.length - 1) { arrive(ped); return; }

        const edge = edgeOf(ped, ped.i)!;
        const a = net.nodes[ped.path[ped.i]], b = net.nodes[ped.path[ped.i + 1]];
        const length = edge.length || 1;
        const dx = edge.dx ?? (b.x - a.x) / length, dy = edge.dy ?? (b.y - a.y) / length;
        let top = ped.wanted;
        let blocked = false;

        // The kerb: before the next stretch of carriageway wait for a gap (or, at the very start, here and now).
        const here = edge.crossing, next = edgeOf(ped, ped.i + 1);
        if (city) top = city.pace(ped, here >= 0, !!next && next.crossing >= 0 && length - ped.u < 2.4);
        let gateIndex = ped.i + 1, toKerb = length - ped.u;
        let gateEdge = next;
        if (ped.stroller && here < 0) while (gateEdge && gateEdge.crossing < 0 && toKerb < 4) {
            toKerb += gateEdge.length;
            gateEdge = edgeOf(ped, ++gateIndex);
        }
        let gate = gateEdge && gateEdge.crossing !== here && ped.permit !== gateEdge.crossing ? gateEdge.crossing : -1;
        if (here >= 0 && ped.permit !== here && ped.u < .05) {
            gate = here; gateIndex = ped.i; toKerb = 0;
        }
        if (gate >= 0) {
            if (toKerb < 5) {
                ped.recheck -= dt;
                if (ped.recheck <= 0) {
                    ped.recheck = .2;
                    // The stretch about to be crossed: up to 14 m of the route from the kerb.
                    let ahead = false, run = 0;
                    for (let k = gateIndex; k < ped.path.length - 1 && run < 14; k++) {
                        const e = edgeOf(ped, k)!;
                        if (e.crossing < 0) break;
                        if (crossingThreatened(net.nodes[ped.path[k]], net.nodes[ped.path[k + 1]], vehicles)) { ahead = true; break; }
                        run += e.length;
                    }
                    // A narrow entrance cannot pass an oncoming stroller. Its current pedestrian phase owns the crossing
                    // until the cart is out, including the short approach after permission is granted.
                    const occupied = !ahead && (ped.stroller ? peds : strollers).some(other =>
                        other !== ped && other.visible && (other.permit === gate || other.rearCrossing === gate));
                    const linked = !!ped.day?.party || !!ped.day?.gear;
                    const needed = ped.stroller || linked ? Math.max(9, (run + (linked ? 2.6 : 1.2)) / Math.max(1.45, ped.wanted) + 2) : 9;
                    if (!ahead && !occupied && lightRed(gate, needed)) {
                        ped.permit = gate;
                        city?.admit(ped, gate);
                    }
                }
                if (ped.permit !== gate) {
                    blocked = true;
                    const occupiedByCart = !ped.stroller && strollers.some(o => o.permit === gate || o.rearCrossing === gate);
                    const setback = ped.stroller ? STROLLER_KERB_SETBACK : occupiedByCart ? 1.12 : KERB_SETBACK;
                    top = Math.min(top, Math.sqrt(2 * DECEL * .8 * Math.max(0, toKerb - setback)));
                }
            }
        }
        if (blocked) { ped.state = 'wait'; ped.waited += dt; ped.pose = 'idle'; } else { ped.state = 'walk'; ped.waited = 0; }
        if (ped.waited > WAIT_GIVE_UP) {
            // Too long at this kerb: turn round and go somewhere else (walking back along the link, never jumping).
            const u = ped.u, back = ped.path[ped.i], ahead = ped.path[ped.i + 1];
            ped.avoid = gate; ped.waited = 0;
            plan(ped, back);
            if (ped.path.length > 1) { setPath(ped, [ahead, ...ped.path]); ped.i = 0; ped.u = Math.max(0, length - u); ped.permit = -1; }
            return;
        }
        // On a crossing, keep going.
        if (here >= 0 && ped.permit === here) {
            top = Math.max(top, 1.45); ped.onCrossing = true;
            if (ped.stroller && (ped.rearCrossing !== here || next?.crossing !== here)) {
                ped.rearCrossing = here;
                ped.crossingExit = { x: b.x, y: b.y, dx, dy };
            }
        }
        // On the carriageway a car standing in the way (a queue that rolled onto a wide crossing) is not walked into: wait for it,
        // and if it does not move within 3 s (it waits for us in turn), turn round and take another way.
        let carInWay = false;
        if (here >= 0) for (const v of vehicles) {
            const vx = ped.x + dx * .9 - v.x, vy = ped.y + dy * .9 - v.y;
            if (vx > 9 || vx < -9 || vy > 9 || vy < -9) continue;
            const cs = Math.cos(v.heading), sn = Math.sin(v.heading);
            if (Math.abs(vx * cs + vy * sn) - (v.length ?? 4.2) / 2 < .6 && Math.abs(-vx * sn + vy * cs) - (v.width ?? 1.9) / 2 < .6) { carInWay = true; break; }
        }
        ped.carHold = carInWay ? ped.carHold + dt : 0;
        if (carInWay) {
            top = 0;
            if (ped.carHold > 3) {
                const u = ped.u, back = ped.path[ped.i], ahead = ped.path[ped.i + 1];
                ped.avoid = here; ped.carHold = 0;
                plan(ped, back);
                if (ped.path.length > 1) { setPath(ped, [ahead, ...ped.path]); ped.i = 0; ped.u = Math.max(0, length - u); ped.permit = here; }
                return;
            }
        }

        // Look out for the others. "Ahead" is along the path (the smoothed heading lags in a corner). The one in front and
        // slower, or standing, is followed; at a crossing of paths or an oncoming one the person with the higher number waits
        // for the one with the lower number (so exactly one of two gives way), and nobody walks into someone close by.
        const cx = Math.floor(ped.x / cell), cy = Math.floor(ped.y / cell);
        let wantShift = 0;
        for (let gx = cx - 1; gx <= cx + 1; gx++) for (let gy = cy - 1; gy <= cy + 1; gy++) for (const o of buckets[key(gx, gy)]) {
            if (o === ped) continue;
            const rx = o.x - ped.x, ry = o.y - ped.y, fwd = rx * dx + ry * dy, side = Math.abs(rx * dy - ry * dx);
            if (o.id < ped.id && fwd > -.3 && rx * rx + ry * ry < .3) { top = Math.min(top, .05); continue; }
            // Someone standing in the way: step round, as far as the path allows.
            if (o.speed < .15 && fwd > -.5 && fwd < 2 && side < .7) wantShift = (rx * dy - ry * dx) > 0 ? -.5 : .5;
            if (fwd <= 0 || fwd > 1.6 || side > .4) continue;
            if (ped.onCrossing && o.state === 'wait' && !o.onCrossing && side > .31) continue;
            const sameWay = Math.cos(o.heading - ped.heading) > .5, standing = o.speed < .15 && o.state !== 'walk';
            if (sameWay) { if (standing || o.speed < ped.speed || o.id < ped.id) top = Math.min(top, o.speed + Math.max(0, fwd - .65) * 1.5); }
            else if (standing || o.id < ped.id) top = Math.min(top, Math.max(0, fwd - .7) * 1.5);
        }
        for (const o of strollers) {
            if (o === ped || !o.visible || !o.stroller) continue;
            const x = o.stroller.x - ped.x, y = o.stroller.y - ped.y;
            if (Math.abs(x) > 2.1 || Math.abs(y) > 2.1) continue;
            const forward = x * dx + y * dy, side = x * dy - y * dx;
            if (forward > -.6 && forward < 2.1 && Math.abs(side) < .85) {
                wantShift = side < -.12 ? .65 : -.65;
                if (forward > 0 && Math.abs(side) < .48) top = Math.min(top, Math.max(0, forward - .75));
            }
        }
        ped.shift = wantShift;
        // Corners are taken slowly.
        if (next && length - ped.u < 2) {
            const c = net.nodes[ped.path[ped.i + 2]];
            const turn = Math.abs(angleDiff(edge.heading ?? Math.atan2(dy, dx), next.heading ?? Math.atan2(c.y - b.y, c.x - b.x)));
            if (turn > .6) top = Math.min(top, ped.stroller ? .60 : 1);
        }
        // The end of the route: stop on it.
        if (ped.i === ped.path.length - 2) top = Math.min(top, Math.sqrt(2 * DECEL * .8 * Math.max(0, length - ped.u)) + .05);
        top = Math.max(0, top);
        ped.speed += Math.max(-DECEL * dt, Math.min(ACCEL * dt, top - ped.speed));
        if (ped.speed < .02 && top < .02) ped.speed = 0;
        const advance = ped.u + ped.speed * dt;
        if (next && next.crossing >= 0 && next.crossing !== here && ped.permit !== next.crossing && advance >= length) {
            // A coarse far-away tick may reach a boundary before its deceleration finishes.
            ped.u = Math.max(ped.u, length - .035);
            ped.speed = 0;
        } else ped.u = advance;
        while (ped.u >= length && ped.i < ped.path.length - 1) {
            ped.u -= length; ped.i++;
            if (ped.i >= ped.path.length - 1) { ped.u = 0; break; }
            const entering = edgeOf(ped, ped.i).crossing;
            if (here >= 0 && entering < 0) ped.permit = -1;
            if (entering >= 0 && ped.permit === entering) {
                // Traffic sees the very first frame on the crossing, including a coarse tick that
                // already advanced several centimetres onto the zebra.
                ped.onCrossing = true;
                if (ped.stroller && ped.rearCrossing !== entering) {
                    ped.rearCrossing = entering;
                    const start = net.nodes[ped.path[ped.i]], end = net.nodes[ped.path[ped.i + 1]];
                    const span = dist(start, end) || 1;
                    ped.crossingExit = { x: end.x, y: end.y, dx: (end.x - start.x) / span, dy: (end.y - start.y) / span };
                }
            }
            return place(ped, dt);
        }
        place(ped, dt);
    }

    /**
     * Position on the current link plus an offset to its right that eases (at most 0.8 m/s) towards the lane, or towards the
     * edge of the path when the goal is near. The offset is a vector of its own, so neither a corner nor a turn on the spot
     * can make the figure jump; `pace` is the speed over the ground that the legs follow.
     */
    function place(ped: Pedestrian, dt: number) {
        if (ped.i >= ped.path.length - 1) { ped.pace = 0; arrive(ped); return; }
        const a = net.nodes[ped.path[ped.i]], b = net.nodes[ped.path[ped.i + 1]], edge = edgeOf(ped, ped.i);
        const length = edge.length || 1, dx = edge.dx ?? (b.x - a.x) / length, dy = edge.dy ?? (b.y - a.y) / length;
        ped.turnGoal = edge.heading ?? Math.atan2(dy, dx);
        ped.heading = turnToward(ped.heading, ped.turnGoal, dt, ped.speed > .05 ? TURN : TURN * .5);
        const atGoal = ped.i === ped.path.length - 2 && ped.goal !== null && length - ped.u < 2.5;
        const room = Math.max(0, Math.min(a.half, b.half) - (ped.stroller ? .34 : ped.size.radius));
        const party = ped.day?.party;
        const next = edgeOf(ped, ped.i + 1);
        const narrowAhead = next && length - ped.u < 2.4 &&
            (next.crossing >= 0 || net.nodes[next.to].half - ped.size.radius < .73);
        const groupLane = party && edge.crossing < 0 && !narrowAhead && !atGoal && room >= .73 &&
            party.members.some(other => other !== ped && dist(other, ped) < 2.2)
            ? (party.members.indexOf(ped) - (party.members.length - 1) / 2) * .72 : undefined;
        const lat = Math.max(-room, Math.min(room, (groupLane ?? (atGoal ? SIDE : LANE)) + ped.shift));
        let mx = dy * lat - ped.ox, my = -dx * lat - ped.oy;
        const k = Math.sqrt(mx * mx + my * my), cap = .8 * dt;
        if (k > cap) { mx *= cap / k; my *= cap / k; }
        ped.ox += mx; ped.oy += my;
        const nx = a.x + dx * ped.u + ped.ox, ny = a.y + dy * ped.u + ped.oy;
        const moved = Math.sqrt((nx - ped.x) * (nx - ped.x) + (ny - ped.y) * (ny - ped.y)) / dt;
        ped.pace += (moved - ped.pace) * Math.min(1, dt * 12);
        ped.x = nx; ped.y = ny;
    }

    function arrive(ped: Pedestrian) {
        const last = ped.path[ped.path.length - 1];
        const goal = ped.goal;
        if (goal?.kind === 'home' && !ped.stroller && (!city || !goal.door)) {
            // Goes in at the door for a while.
            ped.state = 'inside'; ped.speed = 0; ped.pace = 0; ped.visible = false; ped.timer = 6 + random() * 14; setPath(ped, [last]); ped.i = 0;
            return;
        }
        ped.state = 'dwell'; ped.pose = 'idle'; setPath(ped, [last]); ped.i = 0; ped.u = 0;
        if (goal?.kind === 'bench') ped.ox = ped.oy = 0;
        ped.timer = goal ? (goal.kind === 'stop' ? 8 : goal.kind === 'bench' ? 10 : 6) + random() * 12 : 2 + random() * 6;
        city?.arrive(ped, goal);
    }

    function retreat(p: Pedestrian) {
        if (p.goal?.kind === 'bench') reservedSeats.delete(seatKey(p.goal));
        const from = p.path[p.i], ahead = p.path[p.i + 1], remaining = p.edges[p.i].length - p.u;
        setPath(p, [ahead, from]);
        p.i = 0; p.u = Math.max(0, remaining); p.goal = null;
        p.waited = 0; p.stalled = 0; p.strollerWait = 0; p.permit = -1;
    }

    function move(p: Pedestrian, dt: number, vehicles: readonly Vehicle[]) {
        const x = p.x, y = p.y, heading = p.heading;
        p.turnGoal = undefined;
        if (!p.stroller) {
            const i = p.i, u = p.u, ox = p.ox, oy = p.oy, path = p.path;
            step(p, dt, vehicles);
            const gear = p.day?.gearPose;
            if (isDog(p.day?.gear) && gear && p.visible && p.path === path) {
                const reach = p.day!.gear === 'DogSmall' ? .91 : 1.16;
                const before = Math.hypot(x - gear.x, y - gear.y), after = dist(p, gear);
                if (after > reach && after > before) {
                    p.x = x; p.y = y; p.i = i; p.u = u; p.ox = ox; p.oy = oy; p.pace = 0;
                }
            }
            for (const other of strollers) {
                if (!other.visible || !other.stroller || !strollerHitsCircle(other.stroller, p.x, p.y, p.size.radius + .007)) continue;
                const dx = p.ox - ox, dy = p.oy - oy;
                if (path !== p.path) {
                    p.ox += x - p.x; p.oy += y - p.y;
                    p.x = x; p.y = y; p.pace = 0;
                    break;
                }
                const canSidestep = !insideOtherCart(p, x + dx, y + dy);
                p.i = i; p.u = u;
                p.x = canSidestep ? x + dx : x; p.y = canSidestep ? y + dy : y;
                p.ox = ox + p.x - x; p.oy = oy + p.y - y;
                p.pace = canSidestep ? Math.hypot(dx, dy) / dt : 0;
                break;
            }
        } else if (p.parked) {
            const parking = p.parked;
            const dx = parking.x - p.stroller.x, dy = parking.y - p.stroller.y, turn = angleDiff(p.stroller.heading, parking.heading);
            if (p.stroller === parking) step(p, dt, vehicles);
            else {
                p.speed = Math.max(0, p.speed - DECEL * dt);
                const amount = Math.min(1, dt * .65 / Math.max(Math.hypot(dx, dy), .60 * Math.abs(turn), .001));
                if (updateCart(p, amount === 1 ? parking : {
                    x: p.stroller.x + dx * amount, y: p.stroller.y + dy * amount, heading: p.stroller.heading + turn * amount,
                }, vehicles)) {
                    p.turnGoal = parking.heading;
                    p.heading = p.stroller.heading;
                    p.x = p.stroller.x - STROLLER_OFFSET * Math.cos(p.heading);
                    p.y = p.stroller.y - STROLLER_OFFSET * Math.sin(p.heading);
                }
            }
        } else {
            const i = p.i, u = p.u, ox = p.ox, oy = p.oy, path = p.path, edges = p.edges, goal = p.goal;
            const speed = p.speed, state = p.state, permit = p.permit, onCrossing = p.onCrossing;
            const rear = p.rearCrossing, previousExit = p.crossingExit;
            step(p, dt, vehicles);
            const bench = p.goal?.kind === 'bench' ? p.goal : null;
            const cart = strollerAhead(p.x, p.y, p.heading);
            const link = p.edges[p.i], nextLink = p.edges[p.i + 1];
            const nearRoad = p.rearCrossing >= 0 || link?.crossing >= 0 ||
                (nextLink?.crossing >= 0 && link.length - p.u < 2);
            if (bench && dist(p, bench) < 1.75) {
                const c = Math.cos(bench.heading), s = Math.sin(bench.heading);
                const center = bench.bench ?? bench;
                for (const side of bench.seat === undefined ? [-1, 1] : [bench.seat === 0 ? -1 : 1]) {
                    const at = { x: center.x + .93 * c - side * 1.40 * s, y: center.y + .93 * s + side * 1.40 * c, heading: bench.heading };
                    if (!strollerSweep(p.stroller, at, q => cartBlocked(p, q, vehicles), options.ground)) continue;
                    p.pickup = { x: at.x - STROLLER_OFFSET * c, y: at.y - STROLLER_OFFSET * s, heading: at.heading };
                    p.parked = at;
                    p.state = 'dwell'; p.timer = 16;
                    setPath(p, [bench.node]); p.i = 0; p.u = 0;
                    city?.arrive(p, bench);
                    break;
                }
            }
            if (p.parked || updateCart(p, cart, nearRoad ? vehicles : NO_VEHICLES)) {
                p.strollerWait = 0;
            } else {
                const elapsed = p.strollerWait + dt;
                Object.assign(p, { x, y, heading, i, u, ox, oy, path, edges, goal, permit, onCrossing, rearCrossing: rear, crossingExit: previousExit,
                    state: onCrossing ? state : 'wait', strollerWait: elapsed, turnGoal: undefined,
                    speed: Math.max(0, speed - DECEL * dt), pace: 0, pose: 'idle' });
                if (elapsed >= 3 && !onCrossing && i + 1 < path.length && edges[i].crossing < 0) retreat(p);
            }
            const exit = p.crossingExit;
            if (exit && p.rearCrossing >= 0 && p.edges[p.i]?.crossing !== p.rearCrossing) {
                const c = Math.cos(p.stroller.heading), s = Math.sin(p.stroller.heading);
                const extent = Math.abs(exit.dx * c + exit.dy * s) * STROLLER_HALF_LENGTH
                    + Math.abs(-exit.dx * s + exit.dy * c) * STROLLER_HALF_WIDTH;
                if ((p.stroller.x - exit.x) * exit.dx + (p.stroller.y - exit.y) * exit.dy > extent) {
                    p.rearCrossing = -1;
                    p.crossingExit = undefined;
                }
            }
        }
        p.distance += Math.hypot(p.x - x, p.y - y);
        if (p.state === 'dwell' && p.pose !== 'sit') {
            const speed = Math.hypot(p.x - x, p.y - y) / dt;
            p.pace += (speed - p.pace) * Math.min(1, dt * 12);
        }
        city?.afterMove(p, dt);
    }

    function cancelRoute(p: Pedestrian) {
        if (!p.day || p.day.bus !== undefined) return;
        if (p.onCrossing || p.rearCrossing >= 0 || p.edges[p.i]?.crossing >= 0) { p.day.cancel = true; return; }
        p.day.cancel = false;
        city!.cancel(p);
        if (p.goal?.kind === 'bench') reservedSeats.delete(seatKey(p.goal));
        if (p.parked) { p.timer = 0; return; }
        if (p.edges[p.i]) retreat(p);
        else { p.goal = null; p.timer = 1; p.state = 'dwell'; }
    }

    return {
        net, peds, city, cancelRoute(id) { const p = peds[id]; if (p) cancelRoute(p); },
        update(dt, vehicles = [], focus = null) {
            dt = Math.min(dt, .1);
            if (dt <= 0) return;
            city?.begin(dt);
            for (const p of peds) {
                const d2 = focus ? (p.x - focus.x) ** 2 + (p.y - focus.y) ** 2 : 0;
                if (p.asleep && d2 <= LOD_FAR * LOD_FAR) p.lag = 0;
                p.asleep = d2 > LOD_FAR * LOD_FAR;
                const trafficActive = p.onCrossing || p.rearCrossing >= 0;
                const cadence = p.asleep && !trafficActive ? LOD_STEP : trafficActive || d2 < NEAR * NEAR ? 0 :
                    d2 < MIDDLE * MIDDLE ? 1 / 30 : d2 < FAR_POSE * FAR_POSE ? 1 / 15 : 1 / 8;
                if (p.cadence !== cadence) {
                    p.nextStep = cadence * ((p.id % 15 + 1) / 15);
                    p.cadence = cadence;
                }
            }
            reindex();
            for (const p of peds) {
                p.lag += dt;
                if (p.lag + 1e-8 < p.nextStep) continue;
                const elapsed = p.lag; p.lag = 0; p.nextStep = p.cadence;
                const before = p.state === 'walk' ? p.speed : 1;
                if (p.day?.cancel && !p.onCrossing && p.rearCrossing < 0 && !(p.edges[p.i]?.crossing >= 0)) cancelRoute(p);
                move(p, elapsed, vehicles);
                // "Stalled": walking but not moving although nothing explains it.
                if (p.visible && p.state === 'walk' && before < .02 && p.speed < .02) p.stalled += elapsed; else p.stalled = 0;
                if (p.stalled > 6 && p.edges[p.i]?.crossing === -1) retreat(p);
            }
            // Backstop: two people never share a spot. Whatever the rules above missed, a pair that is too close is eased apart
            // (a few centimetres a frame, on the lateral offsets, so nobody jumps).
            for (const p of peds) {
                if (!p.visible || p.asleep) continue;
                const cx = Math.floor(p.x / cell), cy = Math.floor(p.y / cell);
                for (let gx = cx - 1; gx <= cx + 1; gx++) for (let gy = cy - 1; gy <= cy + 1; gy++) for (const o of buckets[key(gx, gy)]) {
                    if (o.id <= p.id || !o.visible || o.stroller || p.stroller) continue;
                    const dx = o.x - p.x, dy = o.y - p.y, d2 = dx * dx + dy * dy;
                    if (d2 >= .0484) continue;
                    const d = Math.sqrt(d2), push = Math.min(.03, (.22 - d) / 2);
                    const ux = d > 1e-4 ? dx / d : 1, uy = d > 1e-4 ? dy / d : 0;
                    if ((p.state !== 'dwell' || p.goal?.kind !== 'bench') && !insideOtherCart(p, p.x - ux * push, p.y - uy * push)) {
                        p.x -= ux * push; p.y -= uy * push; p.ox -= ux * push; p.oy -= uy * push; p.distance += push;
                    }
                    if ((o.state !== 'dwell' || o.goal?.kind !== 'bench') && !insideOtherCart(o, o.x + ux * push, o.y + uy * push)) {
                        o.x += ux * push; o.y += uy * push; o.ox += ux * push; o.oy += uy * push; o.distance += push;
                    }
                }
            }
        },
        signalState(crossing) { const g = gates[crossing]; return g ? options.signals!.stateOfGroup(g.signal, g.group) : null; },
        onRoad() {
            const out: Point2[] = [];
            for (const p of peds) if (p.visible) {
                if (p.onCrossing) out.push({ x: p.x, y: p.y });
                const approaching = p.permit >= 0 && p.edges[p.i + 1]?.crossing === p.permit && p.edges[p.i].length - p.u < 1.10;
                if (p.stroller && (p.rearCrossing >= 0 || approaching)) {
                    const cart = p.stroller, c = Math.cos(cart.heading), s = Math.sin(cart.heading);
                    out.push(cart, { x: cart.x + .43 * c, y: cart.y + .43 * s },
                        { x: cart.x - .40 * c - .258 * s, y: cart.y - .40 * s + .258 * c },
                        { x: cart.x - .40 * c + .258 * s, y: cart.y - .40 * s - .258 * c });
                }
            }
            city?.onRoad(out);
            return out;
        }
    };
}

// ------------------------------------------------------------------------------------------------- view

export type CrowdView = { group: THREE.Group; update(dt: number, focus?: Point2 | null): void; dispose(): void };

type TurnStep = PedestrianTurn & { start: number; duration: number };

/** Figures for the crowd, walking in step with the ground. */
export function createCrowdView(crowd: Crowd, ground: (x: number, y: number) => number,
    load = typeof WebGLRenderingContext !== 'undefined' ? loadAnimatedPedestrian : undefined): CrowdView {
    const group = new THREE.Group();
    group.name = 'Пешеходы'; group.userData = { collidable: false, label: 'Пешеходы' };
    const instances = crowdSilhouettes(group, crowd.peds.length);
    const bakedCrowd = createBakedCrowd(group, crowd.peds.length);
    const near: Array<{ i: number; distance: number }> = [];
    const owed: number[] = crowd.peds.map(() => 0);
    let season = crowd.city?.climate.season;
    const outfitFor = (ped: Pedestrian, seed: number, sex: CivilianSex) =>
        civilianOutfit(ped.profile, seed, season, ped.day?.routine === 'school', !!ped.stroller, sex);
    const people = crowd.peds.map(ped => {
        const seed = ped.id + 11;
        const sex = ped.stroller && ped.profile === 'Adult' ? 'female' : civilianSex(ped.profile, seed);
        const person = createPerson('civilian', seed, {
            profile: ped.profile, stride: ped.stride, scale: 1, outfit: outfitFor(ped, seed, sex), sex, silhouetteOnly: true,
        });
        const accessory = ped.accessory ? new PersonAccessory(ped.accessory, seed) : undefined;
        if (accessory) group.add(accessory.root);
        const gear = ped.day?.gear ? new MobileEquipment(ped.day.gear) : undefined;
        if (gear) group.add(gear.root);
        person.root.visible = false;
        group.add(person.root);
        return { person, gait: new Gait(person), seed, frames: undefined as ReturnType<typeof prepareSilhouettes> | undefined, accessory, gear,
            breadth: person.root.scale.y, seat: undefined as ReturnType<typeof createBenchSeat>,
            extra: ped.day ? new Map<Accessory, PersonAccessory>() : undefined, level: -1,
            swing: undefined as ((angle: number) => void) | undefined,
            batch: null as THREE.InstancedMesh | null,
            basePhase: person.phase, distance: 0, wheelTravel: 0, facing: ped.heading, turn: undefined as TurnStep | undefined,
            animation: pedestrianAnimationSlot() };
    });
    const full = new Set<number>(), animatedSlots = new Set<number>();
    const useCatalog = load === loadAnimatedPedestrian;
    // The six-person fallback cast has no seated clips or prop contacts. The full catalogue covers all activities.
    const legacyCompatible = (ped: Pedestrian, view: typeof people[number]) =>
        pedestrianCastVariant(view.person.appearance!) !== undefined && !view.accessory && !view.gear && !ped.stroller &&
        !ped.day?.bag && !(ped.day?.phone && ped.pace < .08) &&
        !(ped.day?.umbrella && crowd.city?.climate.weather === 'rain') &&
        !ped.day?.gesture && !ped.day?.ball && !ped.day?.activity &&
        (ped.pose === 'idle' || ped.pose === 'walk' || ped.pose === 'run');
    const hand = new THREE.Vector3();
    let disposed = false;
    const selectAnimation = (view: typeof people[number], wanted: boolean, item?: CityPedestrianItem) => {
        if (!wanted && !view.animation.instance && !view.animation.pending) return;
        const appearance = view.person.appearance!;
        const variant = pedestrianCastVariant(appearance);
        view.animation.update(view.person.root, wanted && (item !== undefined || variant !== undefined),
            () => item ? loadCityPedestrian(item, view.person.scale, appearance)
                : load!(appearance.sex, pedestrianCastHeight(appearance.sex, variant!) * view.person.scale, variant!, appearance),
            () => { view.person.body.visible = false; view.seat = undefined; }, item?.id);
        const actor = view.animation.instance;
        if (!actor) view.seat = undefined;
        return actor;
    };
    const hide = (view: typeof people[number]) => {
        view.person.root.visible = false;
        delete view.person.root.userData.cityPedestrianId;
        delete view.person.root.userData.renderLevel;
        if (view.accessory) view.accessory.root.visible = false;
        if (view.gear) view.gear.root.visible = false;
        if (view.extra) for (const prop of view.extra.values()) prop.root.visible = false;
        view.swing?.(0); view.swing = undefined;
        view.level = -1;
    };
    const usesUmbrella = (ped: Pedestrian) => crowd.city?.climate.weather === 'rain' && ped.day?.umbrella &&
        !ped.stroller && !ped.day.gear && !ped.day.activity && !ped.day.bag && !ped.accessory;
    const onPhone = (ped: Pedestrian) => ped.day?.phone && !ped.accessory && !ped.day.gear &&
        !ped.day.activity && !ped.day.bag && ped.pace < .08 && !usesUmbrella(ped);
    // The simulation owns the route and the cart. A separate view clock eases the body between those
    // headings, so a low-frequency navigation tick or a change of camera detail cannot skip a step.
    const face = (view: typeof people[number], ped: Pedestrian, dt: number, seated: boolean) => {
        if ((!view.turn && (view.level < 0 || seated)) || ped.day?.mounted) {
            view.facing = ped.heading;
            view.turn = undefined;
            return;
        }
        if (dt <= 0 || (!view.turn && view.facing === ped.heading)) return;
        const target = ped.turnGoal ?? ped.heading;
        const delta = angleDiff(view.facing, ped.heading), angle = angleDiff(view.facing, target);
        const pushing = ped.stroller && ped.stroller !== ped.parked;
        if (view.turn && (ped.pace > .52 || Math.abs(angleDiff(view.turn.start + view.turn.angle, target)) > .04))
            view.turn = undefined;
        if (!view.turn && ped.pace < .35 && Math.abs(angle) > .30 && Math.abs(delta) > 1e-5) {
            view.turn = { start: view.facing, angle, progress: 0, duration: Math.max(.34, Math.abs(angle) * .31) };
        }
        const turn = view.turn;
        if (!turn) {
            view.facing = pushing ? ped.heading : turnToward(view.facing, ped.heading, dt);
            return;
        }
        const remaining = Math.abs(angleDiff(ped.heading, turn.start + turn.angle) / turn.angle);
        const fraction = remaining < .001 ? 1 : THREE.MathUtils.clamp(1 - remaining, 0, 1);
        // When both hands are on the handle, invert smoothstep instead of letting the body lag behind it.
        const progress = pushing ? .5 - Math.sin(Math.asin(1 - 2 * fraction) / 3) :
            Math.min(fraction, turn.progress + dt / turn.duration);
        view.basePhase += Math.PI * turnSteps(turn.angle) * (progress - turn.progress);
        turn.progress = progress;
        view.facing = turn.start + turn.angle * easeTurn(progress);
        if (progress >= 1 - 1e-6) view.turn = undefined;
    };
    const seatAnchor = new THREE.Vector3();
    const poseCity = (view: typeof people[number], ped: Pedestrian, dt: number, phase: number,
        item: CityPedestrianItem, mode: 'walk' | 'run' | 'idle' | 'sit', seatHeight?: number) => {
        const { person } = view, model = view.animation.instance!;
        const rig = bindPedestrianRig(person, model, item.height * person.scale)!;
        view.seat?.restore();
        model.root.position.set(0, 0, 0);
        const day = ped.day;
        const clip = view.turn ? 'idle' : mode !== 'idle' ? mode : onPhone(ped) ? 'phone' : day?.gesture ? 'talk' : ped.state === 'wait' ? 'wait' : 'idle';
        const gesture = !view.turn && day?.gesture && mode === 'walk' ? { side: 1 as const, weight: day.gesture } : undefined;
        const moving = clip === 'walk' || clip === 'run';
        model.update(clip, ped.pace, mode === 'sit' ? 0 : dt, day?.look, gesture,
            { phase: moving ? phase / (2 * Math.PI) : (crowd.city?.time ?? person.motion.clock) * .43 + view.seed * .18,
                turn: view.turn });
        if (mode === 'sit') {
            const bench = ped.goal?.kind === 'bench' && ped.state === 'dwell';
            if (bench) {
                view.seat ??= createBenchSeat(model, rig);
                view.seat?.align(0, seatHeight);
            }
            if (!bench || !view.seat) {
                // Swings, slides and bicycle saddles have their own height and move independently of the feet.
                const pelvis = model.root.getObjectByName('pelvis');
                if (pelvis) {
                    person.root.worldToLocal(pelvis.getWorldPosition(seatAnchor));
                    model.root.position.z += (seatHeight ?? .16) + person.size.seatOffset - seatAnchor.z;
                }
            }
        }
        person.motion.clock += dt;
        person.mode = mode;
        person.phase = phase;
    };
    const updateEquipment = (ped: Pedestrian, view: typeof people[number], level: number, parked: boolean) => {
        const { accessory, person, gear, extra } = view;
        const day = ped.day;
        const play = day?.activity;
        const swing = play?.site.playground.activities[play.index];
        const animate = person.mode === 'sit' && swing?.kind === 'swing-seat' ? swing.animateSwing : undefined;
        if (view.swing !== animate) { view.swing?.(0); view.swing = animate; }
        if (animate) animate(day?.swing ?? 0);
        if (level === 0 && day) {
            person.head.rotation.z = day.look;
            if (day.gesture) person.elbows[1].rotation.y = -.22 - day.gesture;
            if (swing?.kind === 'swing-seat' && person.mode === 'sit') {
                for (const [i, side] of [-1, 1].entries()) reach(person, i, person.root.localToWorld(
                    hand.set(.10, side * .28, (day.playZ ?? swing.z) + .42)));
            }
        }
        if (accessory && (!play || accessory.kind !== 'Ball')) {
            accessory.update(person, ground, ped.stroller, parked, level, ped.pace > .08,
                ped.stroller ? ped.strollerTravel - view.wheelTravel : undefined);
        } else if (accessory) accessory.root.visible = false;
        if (gear) gear.update(person, ped, ground, level);
        if (day && extra) {
            for (const prop of extra.values()) prop.root.visible = false;
            const use = (kind: Accessory) => {
                let prop = extra.get(kind);
                if (!prop) { prop = new PersonAccessory(kind); group.add(prop.root); extra.set(kind, prop); }
                prop.update(person, ground, kind === 'Ball' && day.ball ? { ...day.ball, heading: ped.heading } : undefined, false, level, false);
            };
            if (day.bag && accessory?.kind !== 'ShoppingBag') use('ShoppingBag');
            if (day.ball) use('Ball');
            if (usesUmbrella(ped)) use('Umbrella');
            else if (onPhone(ped)) use('Phone');
        }
        view.wheelTravel = ped.strollerTravel;
    };

    return {
        group,
        update(dt, focus = null) {
            if (disposed) return;
            const inView = (ped: Pedestrian) => ped.visible && (!ped.asleep || !!focus &&
                (ped.x - focus.x) ** 2 + (ped.y - focus.y) ** 2 <= LOD_FAR ** 2);
            if (useCatalog && crowd.peds.some(inView)) prepareVisibleCityPeople();
            const catalog = useCatalog ? currentCityPeopleCatalog() : undefined;
            const readyToLoad = !useCatalog || catalog || cityPeopleCatalogUnavailable();
            instances.begin();
            bakedCrowd.begin();
            const nextSeason = crowd.city?.climate.season;
            if (nextSeason !== season) {
                season = nextSeason;
                for (let i = 0; i < people.length; i++) {
                    const view = people[i], outfit = outfitFor(crowd.peds[i], view.seed, view.person.appearance!.sex);
                    if (outfit === view.person.outfit) continue;
                    // Rebuild detailed seasonal clothing only when this resident is seen up close.
                    view.person.silhouetteOnly = true;
                    dressPerson(view.person, outfit);
                    view.frames = undefined;
                    view.batch = null;
                    view.level = -1;
                }
            }
            near.length = 0;
            full.clear();
            animatedSlots.clear();
            for (let i = 0; i < crowd.peds.length; i++) {
                const p = crowd.peds[i], d2 = focus ? (p.x - focus.x) ** 2 + (p.y - focus.y) ** 2 : 0;
                if (inView(p) && d2 < NEAR * NEAR) {
                    const articulated = p.pose === 'sit' || p.day?.mounted || p.stroller;
                    near.push({ i, distance: catalog && articulated ? d2 * .65 : d2 });
                }
            }
            if (near.length > 12 || load) near.sort((a, b) => a.distance - b.distance);
            if (load) for (const { i } of near) {
                if (animatedSlots.size >= 8) break;
                if (catalog ? hasCityPedestrianProfile(catalog, people[i].person.appearance!) :
                    readyToLoad && legacyCompatible(crowd.peds[i], people[i])) animatedSlots.add(i);
            }
            for (let i = 0; i < Math.min(12, near.length); i++) full.add(near[i].i);
            let promotions = 2;
            for (let i = 0; i < crowd.peds.length; i++) {
                const ped = crowd.peds[i], view = people[i], { person, gait, accessory } = view;
                if (!inView(ped) || !readyToLoad) {
                    view.turn = undefined;
                    if (view.level < 0 && !view.animation.instance && !view.animation.pending) continue;
                    selectAnimation(view, false);
                    bindPedestrianRig(person);
                    hide(view);
                    continue;
                }
                person.root.visible = true;
                const d2 = focus ? (ped.x - focus.x) ** 2 + (ped.y - focus.y) ** 2 : 0;
                let level: 0 | 1 | 2 | 3 = !focus || full.has(i) ? 0 : d2 < MIDDLE * MIDDLE ? 1 : d2 < FAR_POSE * FAR_POSE ? 2 : 3;
                const look = person.appearance!;
                const item = catalog && resolveCityPedestrian(catalog, {
                    profile: look.profile, sex: look.sex, identity: trainingPedestrianIdentity(view.seed, look.index),
                    season, profession: cityPedestrianProfession(ped.day?.routine)
                });
                const animated = selectAnimation(view, animatedSlots.has(i), item);
                person.root.scale.y = item ? 1 : view.breadth;
                if (!animated || !item) bindPedestrianRig(person);
                if (animated) level = 0;
                else if (item && level === 0) level = 1;
                if (level === 0 && !animated && person.silhouetteOnly) {
                    if (promotions > 0) { promoteCivilian(person); promotions--; }
                    else level = 1; // Keep the resident's coloured pose until the detailed mesh is ready.
                }
                const changed = view.level !== level;
                const interval = level === 0 ? 0 : level === 1 ? 1 / 30 : level === 2 ? 1 / 15 : 1 / 8;
                const bench = ped.state === 'dwell' && ped.goal?.kind === 'bench' ? ped.goal : null;
                const parked = !!ped.parked && ped.stroller === ped.parked;
                const riding = ped.day?.mounted && ped.day.gear === 'Bicycle';
                const wantsSeat = riding || ped.pose === 'sit' || (!!item && ped.pose === 'crouch');
                const wasTurning = !!view.turn;
                face(view, ped, dt, wantsSeat);
                const seated = wantsSeat && !view.turn;
                const phase = view.basePhase + ped.distance * Math.PI / person.strideLength;
                if (ped.day) {
                    const stride = ped.day.bag ? 'bags' : ped.stride;
                    if (person.stride !== stride) {
                        person.stride = stride;
                        person.strideLength = stepLength(person.size, stride, person.scale);
                        view.basePhase = phase - ped.distance * Math.PI / person.strideLength;
                        view.frames = undefined;
                        view.batch = null;
                    }
                }
                const play = ped.day?.activity, equipment = play?.site.playground.activities[play.index];
                const swing = equipment?.kind === 'swing-seat';
                const seatHeight = riding ? .562 : swing && seated ? ped.day?.playZ :
                    ped.pose === 'crouch' ? .23 : bench?.seatHeight ?? (play && seated ? .16 : undefined);
                const courtZ = play ? play.site.playground.elevation + (!swing ? ped.day?.playZ ?? 0 : 0) : undefined;
                const mode = seated ? 'sit' : view.turn ? 'walk' : ped.pace <= .08 || ped.day?.mounted ? 'idle' : ped.pose === 'run' || ped.pace > 2.3 ? 'run' : 'walk';
                if (level === 0) placePerson(person, ped.x, ped.y, courtZ ?? ground(ped.x, ped.y), view.facing);
                owed[i] += dt;
                if (level !== 0) {
                    const refresh = changed || wasTurning || !!view.turn || owed[i] + 1e-8 >= interval;
                    if (refresh) {
                        placePerson(person, ped.x, ped.y, courtZ ?? ground(ped.x, ped.y), view.facing);
                        person.phase = phase;
                        person.mode = mode;
                    }
                    person.body.visible = false;
                    let tier: 'mid' | 'far' = level === 1 ? 'mid' : 'far';
                    const addBaked = (detail: 'mid' | 'far') =>
                        bakedCrowd.add(look, person.root, person.scale, view.turn ? 'turn' : mode, phase, detail, item, seatHeight);
                    let baked = (item || legacyCompatible(ped, view)) && addBaked(tier);
                    if (!baked && item) {
                        // Keep the same model on a camera cut, and try the other detail level on a failed request.
                        const sibling = tier === 'mid' ? 'far' : 'mid', pending = bakedCrowd.cityPending(item, tier);
                        if ((!pending || person.root.userData.cityPedestrianId === item.id) && addBaked(sibling)) {
                            tier = sibling;
                            baked = true;
                        } else if (pending || bakedCrowd.cityPending(item, sibling) || view.animation.pending) {
                            hide(view);
                            continue;
                        }
                    }
                    if (baked && item) person.root.userData.cityPedestrianId = item.id;
                    else delete person.root.userData.cityPedestrianId;
                    person.root.userData.renderLevel = baked ? tier : 'fallback';
                    if (!baked) {
                        if (refresh || !view.batch) {
                            view.frames ??= prepareSilhouettes(person, view.seed);
                            view.batch = instances.select(view.frames, level, phase, mode === 'walk' || mode === 'run', seated, briskWalk(person.stride, ped.pace));
                        }
                        instances.add(view.batch, person);
                    }
                    if (refresh) {
                        if (accessory || ped.day) updateEquipment(ped, view, level, parked);
                        owed[i] = 0;
                    }
                } else {
                    if (animated && item) person.root.userData.cityPedestrianId = item.id;
                    else delete person.root.userData.cityPedestrianId;
                    person.root.userData.renderLevel = animated ? 'hero' : 'fallback';
                    person.body.visible = !animated;
                    if (changed || owed[i] >= interval) {
                        const covered = changed ? 0 : ped.distance - view.distance;
                        person.phase = phase - covered * Math.PI / person.strideLength;
                        if (changed) person.motion.vs = ped.pace;
                        if (animated && item) poseCity(view, ped, dt, phase, item, mode, seatHeight);
                        else if (animated && view.turn) animated.update('idle', 0, dt, ped.day?.look, undefined,
                            { phase: phase / (2 * Math.PI), turn: view.turn });
                        else if (animated) animated.update(mode, ped.pace, dt, ped.day?.look);
                        else gait.update(owed[i], riding ? 0 : ped.pace, riding ? 'sit' : ped.pose, false, seatHeight, covered);
                        view.distance = ped.distance;
                        if (accessory || ped.day) updateEquipment(ped, view, level, parked);
                        owed[i] = 0;
                    }
                }
                view.level = level;
            }
            instances.end();
            bakedCrowd.end();
        },
        dispose() {
            if (disposed) return;
            disposed = true;
            instances.dispose();
            bakedCrowd.dispose();
            for (const view of people) {
                bindPedestrianRig(view.person);
                view.animation.clear(view.person.root);
                view.gear?.dispose();
                view.swing?.(0);
            }
            group.removeFromParent();
            group.clear();
            people.length = near.length = owed.length = 0;
            full.clear(); animatedSlots.clear();
        }
    };
}
