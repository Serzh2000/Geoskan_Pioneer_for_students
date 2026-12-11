import { ObjectIndex, seededRandom, type Point2 } from '../training/geography.js';
import { ALL_RED_S, GREEN_S, YELLOW_S } from '../../world/signals.js';
import { VEHICLES } from '../../world/vehicle-kinds.js';
import { advanceStation, clamp, EPSILON, findCrossingConflict, nearestStation, overlapsSweep,
    prepareTrack, segmentAt, towards, trackPoint, type Motion, type Station, type Track } from './behavior-geometry.js';
import type { PilotRoute, PilotSite } from './behavior-site.js';
import type { XY } from './spatial.js';
import rules from './behavior-pilot.json';
import { easeTurn, type PedestrianTurn } from '../../world/pedestrian-turn.js';

export type PilotActivity = keyof typeof rules.activities;
export type PilotState = 'moving' | 'idle' | 'waiting' | 'crossing' | 'look_up' | 'yielding';
export type PilotClip = 'walk' | 'run' | 'idle' | 'talk' | 'phone' | 'sit' | 'look_up';
export type PilotProp = 'dog' | 'parcel' | 'tools' | 'phone';
export type DronePoint = Point2 & { z: number };
type Pose = DronePoint & { heading: number };

export type PersonPose = Pose & {
    turn?: PedestrianTurn;
    id: number; activity: PilotActivity; state: PilotState; clip: PilotClip; phase: number; routeId: string;
    speed: number; radius: number; lookPitch: number; lookYaw?: number; identity: number;
    groupId?: number; groupMember?: number; prop?: PilotProp; dog?: Pose & { phase: number };
};
export type VehiclePose = Pose & {
    id: number; kind: 'hatchback' | 'sedan'; visible: boolean; speed: number; length: number; width: number;
};
export type BehaviorSignal = { vehicle: 'green' | 'amber' | 'red'; pedestrian: 'walk' | 'wait' };
export type BehaviorMetrics = {
    crossingsStarted: number; crossingsCompleted: number; carsStopped: number; carsPassed: number;
    blockedSteps: number; recoveries: number; maxUnplannedWait: number;
    droneReactions: number; droneYields: number; benchVisits: number; benchDenials: number; queueAdvances: number;
};
export type BehaviorFrame = {
    time: number; people: readonly PersonPose[]; vehicles: readonly VehiclePose[];
    signal: BehaviorSignal; metrics: Readonly<BehaviorMetrics>;
};

export const PILOT_STEP_SECONDS = 1 / 30;
const DT = PILOT_STEP_SECONDS, WALK_Z = .025, ROAD_Z = .012;
const { movement, queue, traffic, recovery } = rules;
const PHASE_SECONDS = [GREEN_S, YELLOW_S, ALL_RED_S, rules.pedestrianSignal.walkSeconds, rules.pedestrianSignal.clearanceSeconds];
const ROAD_OPEN = 0, ROAD_AMBER = 1, ROAD_CLEARANCE = 2, PEOPLE_OPEN = 3, PEOPLE_CLEARANCE = 4;
const activities = Object.entries(rules.activities) as [PilotActivity, ActivityRule][];
const seconds = (ticks: number) => ticks * DT;
const ticksFor = (duration: number) => Math.ceil(duration / DT);
const choose = (range: readonly number[], random: () => number) => range[0] + (range[1] - range[0]) * random();
const angleDelta = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

type ActivityRule = { count: number; speed: number[]; dwell: number[]; clip: PilotClip; prop?: PilotProp };
type Goal = Station & { clip: PilotClip; heading?: number };
type Landing = { track: Track; s: number; outward: number; available: number };
type CrossingTrip = { stage: 'queue' | 'entry' | 'across' | 'exit' | 'rest'; side: number; ticket: number };
type BusTrip = { stage: 'queue' | 'leave' | 'rest'; ticket: number; slot: number };
type Person = Motion & {
    turn?: PedestrianTurn & { start: number };
    id: number; activity: PilotActivity; rule: ActivityRule; identity: number; random: () => number;
    track: Track; s: number; offset: number; nextS: number; nextOffset: number; heading: number; targetHeading: number;
    goals: [Goal, Goal]; goal: Goal; leg: 0 | 1; arrived: number; dwellUntil: number;
    pace: number; speed: number; phase: number; state: PilotState; clip: PilotClip;
    waitingTicks: number; nextRecovery: number; retreat?: Goal;
    droneRange: number; droneSeen: boolean; reactionUntil: number; yieldOffset: number | null; lookPitch: number;
    trip?: CrossingTrip; bus?: BusTrip; party?: { id: number; member: number; partner: number };
    benchTrip?: 'approach' | 'seated' | 'return';
};
type Car = VehiclePose & Motion & { s: number; target: number; hiddenUntil: number; waitCounted: boolean };

function closest(tracks: readonly Track[], point: XY) {
    return tracks.map(track => ({ track, ...nearestStation(track, point) })).sort((a, b) => a.distance - b.distance)[0];
}

function landingFor(tracks: readonly Track[], point: XY): Landing {
    const adjoining = tracks.flatMap(track => {
        const { s, distance } = nearestStation(track, point);
        if (distance > .65) return [];
        const outward = track.length - s >= s ? 1 : -1;
        return [{ track, s, outward, available: Math.max(track.length - s, s), distance }];
    });
    const landing = adjoining.filter(a => a.available >= 4.5)
        .sort((a, b) => a.distance - b.distance || b.available - a.available)[0];
    if (!landing) throw new Error('Нет проходимого тротуара с подходом к переходу');
    return landing;
}

const outer = (track: Track, radius: number) => Math.max(0, track.width / 2 - radius - .07);
const right = (track: Track, radius: number, direction: number) => -direction * Math.min(.56, outer(track, radius));
const goalAt = (s: number, offset = 0, clip: PilotClip = 'idle'): Goal => ({ s, offset, clip });
const reached = (person: Person, target: Goal) => Math.abs(person.s - target.s) < EPSILON && Math.abs(person.offset - target.offset) < EPSILON;

function stepVehicleLane(route: PilotRoute) {
    // Place the pilots on the outside lane in the mapped driving direction. The route's width is the surveyed street width.
    const road = prepareTrack(route), laneOffset = -Math.min(2.8, road.width / 4);
    return prepareTrack({ ...route, points: road.metres.map(s => {
        const { x, y } = trackPoint(road, s, laneOffset);
        return [x, y];
    }) });
}

export function createBehaviorPilot(site: PilotSite, { seed = rules.seed }: { seed?: number } = {}) {
    // Simulate about the crossing centre so scene-origin translations leave steering and tie-breaking unchanged.
    const [originX, originY] = site.center;
    const metre = (value: number) => Math.round(value * 1e6) / 1e6;
    const local = ([x, y]: XY): XY => [metre(x - originX), metre(y - originY)];
    const localRoute = (route: PilotRoute) => ({ ...route, points: route.points.map(local) });
    const tracks = site.routes.map(route => prepareTrack(localRoute(route)));
    const crossRoute = localRoute(site.crossing);
    const ends = [crossRoute.points[0], crossRoute.points[crossRoute.points.length - 1]];
    const landings = ends.map(point => landingFor(tracks, point));
    const landingPoint = ({ track, s }: Landing): XY => {
        const { x, y } = trackPoint(track, s);
        return [x, y];
    };
    const crossing = prepareTrack({ ...crossRoute, points: [landingPoint(landings[0]), ...crossRoute.points, landingPoint(landings[1])] });
    const lane = stepVehicleLane(localRoute(site.vehicle));
    const vehicleRadius = Math.hypot(VEHICLES.sedan.length / 2, VEHICLES.sedan.width / 2);
    const conflict = findCrossingConflict(lane, crossing, vehicleRadius);
    const stop = closest(tracks.filter(track => track.length >= 6), local(site.stop));
    if (!stop || stop.distance > 4) throw new Error('Нет подхода к автобусной остановке');
    const stopStation = clamp(stop.s, 1.8, stop.track.length - 1.8);
    const stopDirection = stopStation <= stop.track.length / 2 ? 1 : -1;
    const access = site.benchAccess && prepareTrack(localRoute(site.benchAccess));
    const benchPoint = site.benchAccess?.points[0] ?? site.bench;
    const benchApproach = benchPoint && closest(tracks, local(benchPoint));
    const bench = benchApproach && (access ? benchApproach.distance < 2 * EPSILON : benchApproach.distance <= outer(benchApproach.track, .28)) ? benchApproach : undefined;
    const parcel = site.parcel && closest(tracks, local(site.parcel));
    const work = site.work && closest(tracks, local(site.work));
    const walkingTracks = tracks.filter(track => track.length >= 8);
    if (!walkingTracks.length) throw new Error('Нет маршрутов для жителей');
    const interiorTracks = walkingTracks.filter(track => !landings.some(entry => entry.track === track));
    const people: Person[] = [];
    const metrics: BehaviorMetrics = {
        crossingsStarted: 0, crossingsCompleted: 0, carsStopped: 0, carsPassed: 0,
        blockedSteps: 0, recoveries: 0, maxUnplannedWait: 0, droneReactions: 0, droneYields: 0,
        benchVisits: 0, benchDenials: 0, queueAdvances: 0,
    };
    let tick = 0, phase = ROAD_OPEN, phaseTicks = 0, carry = 0, nextTicket = 0;
    let crossingOwner: Person | undefined, benchOwner: Person | undefined;

    function openSignal(): BehaviorSignal {
        return { vehicle: phase === ROAD_OPEN ? 'green' : phase === ROAD_AMBER ? 'amber' : 'red',
            pedestrian: phase === PEOPLE_OPEN ? 'walk' : 'wait' };
    }

    function residentRandom(id: number) {
        return seededRandom(seed ^ Math.imul(id + 1, 0x9e3779b9));
    }

    function addPerson(activity: PilotActivity, rule: ActivityRule, track: Track, spawn: Goal, goals: [Goal, Goal],
        radius: number, random: () => number, atHome = false) {
        const id = people.length, identity = Math.floor(random() * 2 ** 31), point = trackPoint(track, spawn.s, spawn.offset);
        const forward = (atHome ? goals[1].s : goals[0].s) >= spawn.s ? 0 : Math.PI;
        const heading = spawn.heading ?? track.bearings[segmentAt(track, spawn.s)] + forward;
        const start = atHome ? 0 : -1;
        const person: Person = {
            ...point, nextX: point.x, nextY: point.y, radius, id, activity, rule, identity, random,
            track, s: spawn.s, offset: spawn.offset, nextS: spawn.s, nextOffset: spawn.offset, heading, targetHeading: heading,
            goal: goals[0], goals, leg: 0, arrived: start, dwellUntil: atHome ? ticksFor(choose(rule.dwell, random)) : 0,
            pace: choose(rule.speed, random), speed: 0, phase: random(), state: atHome ? 'idle' : 'moving', clip: atHome ? spawn.clip : 'walk',
            waitingTicks: 0, nextRecovery: 0, droneRange: choose(rules.drone.range, random), droneSeen: false,
            reactionUntil: 0, yieldOffset: null, lookPitch: 0,
        };
        people.push(person);
        return person;
    }

    function room(track: Track, target: Station, radius: number) {
        const a = trackPoint(track, target.s, target.offset);
        return people.every(b => Math.hypot(a.x - b.x, a.y - b.y) >= radius + b.radius + .12);
    }

    function crossQueueGoal(side: number, slot: number) {
        const { track, s, outward } = landings[side];
        return goalAt(s + outward * (queue.kerbSetback + slot * queue.spacing), right(track, .28, -outward));
    }

    function busQueueGoal(slot: number) {
        const offset = Math.sign(stop.side || stopDirection) * outer(stop.track, .28) * .82;
        return goalAt(stopStation - stopDirection * slot * queue.spacing, offset);
    }

    function awayFrom(track: Track, from: number, random: () => number) {
        const to = from < track.length / 2 ? track.length - .85 : .85;
        return towards(from, to, choose([7.5, 27], random));
    }

    function chooseSpawn(activity: PilotActivity, radius: number, random: () => number, party: boolean,
        anchor?: { track: Track; s: number; side: number }) {
        const candidates = (interiorTracks.length ? interiorTracks : walkingTracks).filter(track => track.width > 2 * radius + .16);
        // Keep leashed pairs on separate broad pavements when they are available, so they can pass a walker.
        const dogWalks = activity === 'dog' ? candidates.filter(track => track.width >= 2.65 &&
            people.every(person => person.activity !== 'dog' || person.track !== track)) : [];
        const ordered = (dogWalks.length ? dogWalks : candidates).map(track => {
            const assigned = people.filter(person => person.track === track).length;
            const crowding = assigned * (6 / Math.max(track.length, 12) + .055);
            return { track, priority: random() + Math.min(track.length, 55) * .006 + track.width * (party ? .5 : .14) - crowding };
        })
            .sort((a, b) => b.priority - a.priority).map(p => p.track);
        if (anchor) ordered.unshift(anchor.track);
        for (const track of ordered) {
            const margin = 1.05, mid = anchor?.track === track ? clamp(anchor.s, margin, track.length - margin) :
                margin + random() * (track.length - 2 * margin);
            const edge = outer(track, radius) * (anchor?.side && anchor.track === track ? Math.sign(anchor.side) : random() < .5 ? -1 : 1);
            for (const shift of [0, 1.15, -1.15, 2.3, -2.3, 3.45, -3.45, 5.2, -5.2, 7.8, -7.8]) {
                const s = clamp(mid + shift, margin, track.length - margin), offset = edge * .84;
                const a = goalAt(s, activity === 'family' ? -.42 : offset);
                const b = goalAt(activity === 'conversation' ? s + .91 : s, activity === 'family' ? .42 : offset);
                if (party) {
                    if (Math.abs(b.offset) > outer(track, radius) || b.s > track.length - .1 || !room(track, b, radius)) continue;
                    const p = trackPoint(track, a.s, a.offset), q = trackPoint(track, b.s, b.offset);
                    if (Math.hypot(p.x - q.x, p.y - q.y) < 2 * radius + .12) continue;
                }
                if (room(track, a, radius)) return { track, a, b };
            }
        }
        throw new Error(`Нет свободной точки для занятия ${activity}`);
    }

    for (const [activity, rule] of activities) for (let i = 0; i < rule.count; i++) {
        const random = residentRandom(people.length);
        if (activity === 'crossing') {
            const side = i % 2, slot = Math.floor(i / 2), { track } = landings[side], goal = crossQueueGoal(side, slot);
            const person = addPerson(activity, rule, track, goal, [goal, goal], .28, random, true);
            person.trip = { stage: 'queue', side, ticket: nextTicket++ };
            person.state = 'waiting';
            continue;
        }
        if (activity === 'bus_stop') {
            const goal = busQueueGoal(i), person = addPerson(activity, rule, stop.track, goal, [goal, goal], .28, random, true);
            person.bus = { stage: 'queue', ticket: nextTicket++, slot: i };
            person.state = 'waiting';
            continue;
        }
        const isParty = activity === 'conversation' || activity === 'family';
        const radius = activity === 'dog' ? .72 : activity === 'parcel' ? .35 : activity === 'worker' ? .39 : .28;
        const anchor = activity === 'parcel' && parcel && parcel.distance <= 9 ? parcel : activity === 'worker' ? work :
            activity === 'walk' && i < 2 ? bench : undefined;
        const { track, a, b } = chooseSpawn(activity, radius, random, isParty, anchor);
        const away = awayFrom(track, a.s, random);
        const resting = activity !== 'run' && activity !== 'walk' && activity !== 'family';
        const home = { ...a, clip: rule.clip };
        if (activity === 'conversation') home.heading = track.bearings[segmentAt(track, a.s)];
        if (activity === 'walk' && anchor && bench) {
            home.s = bench.s;
            home.offset = bench.side;
            home.clip = 'sit';
            home.heading = access ? access.bearings[access.bearings.length - 1] + Math.PI :
                track.bearings[segmentAt(track, home.s)] - Math.sign(home.offset || 1) * Math.PI / 2;
        }
        const person = addPerson(activity, rule, track, a, [home, goalAt(away, right(track, radius, Math.sign(away - a.s)))], radius, random, resting);
        if (isParty) {
            const otherHome: Goal = { ...b, clip: rule.clip, heading: home.heading === undefined ? undefined : home.heading + Math.PI };
            const separation = b.s - a.s;
            const otherAway = clamp(away + separation, .85, track.length - .85);
            const otherOffset = activity === 'conversation' ? -person.goals[1].offset : b.offset;
            const other = addPerson(activity, rule, track, b, [otherHome, goalAt(otherAway, otherOffset)], radius, residentRandom(people.length), resting);
            person.party = { id: person.id, member: 0, partner: other.id };
            other.party = { id: person.id, member: 1, partner: person.id };
            other.pace = person.pace;
            other.dwellUntil = person.dwellUntil;
            if (activity === 'family') {
                person.goals[1].offset = a.offset;
                person.leg = other.leg = 1;
                person.goal = person.goals[1];
                other.goal = other.goals[1];
            }
            i++;
        } else if (!resting && home.clip !== 'sit') {
            person.leg = 1;
            person.goal = person.goals[1];
        }
    }

    const cars: Car[] = (['hatchback', 'sedan'] as const).map((kind, id) => {
        const spec = VEHICLES[kind], s = id === 0 ? Math.min(8, conflict.stop / 2) : 0;
        const point = trackPoint(lane, s);
        return { ...point, nextX: point.x, nextY: point.y, z: ROAD_Z, heading: lane.bearings[0], id, kind,
            length: spec.length, width: spec.width, radius: Math.hypot(spec.length / 2, spec.width / 2),
            speed: 0, target: traffic.speed - id * .55, s, visible: id === 0, hiddenUntil: ticksFor(id ? 18 : 0), waitCounted: false };
    });

    function arrivedAt(person: Person, goal: Goal, duration = person.rule.dwell) {
        if (!reached(person, goal)) { person.arrived = -1; return false; }
        if (person.arrived < 0) { person.arrived = tick; person.dwellUntil = tick + ticksFor(choose(duration, person.random)); }
        return true;
    }

    function aim(person: Person, goal: Goal) {
        if (person.goal.s !== goal.s || person.goal.offset !== goal.offset) person.arrived = -1;
        person.goal = goal;
    }

    function enterTrack(person: Person, track: Track, s: number) {
        person.track = track;
        person.s = person.nextS = s;
        person.offset = person.nextOffset = 0;
        person.arrived = -1;
    }

    function tickSignal() {
        phaseTicks++;
        if (phaseTicks < ticksFor(PHASE_SECONDS[phase])) return;
        if (phase === ROAD_CLEARANCE && cars.some(car => car.visible && car.s > conflict.stop + EPSILON && car.s < conflict.clear)) return;
        if (phase === PEOPLE_CLEARANCE && crossingOwner) return;
        phase = (phase + 1) % PHASE_SECONDS.length;
        phaseTicks = 0;
    }

    function stepCars() {
        // Front vehicles reserve their movements before followers choose whether they can move.
        const ordered = cars.slice().sort((a, b) => Number(b.visible) - Number(a.visible) || b.s - a.s);
        for (const car of ordered) {
            car.nextX = car.x;
            car.nextY = car.y;
            if (!car.visible) {
                if (tick < car.hiddenUntil || cars.some(other => other.visible && other.s < 8)) continue;
                car.s = 0;
                car.x = car.nextX = lane.points[0].x;
                car.y = car.nextY = lane.points[0].y;
                car.heading = lane.bearings[0];
                car.waitCounted = false;
                car.visible = true;
                continue;
            }
            if (car.s >= lane.length - EPSILON) {
                car.speed = 0;
                car.visible = false;
                car.hiddenUntil = tick + ticksFor(11 + car.id * 4);
                continue;
            }
            const stopping = (phase !== ROAD_OPEN || crossingOwner) && car.s <= conflict.stop + EPSILON;
            let limit = stopping ? conflict.stop : lane.length;
            for (const other of cars) if (other.visible && other.s > car.s && other !== car) {
                limit = Math.min(limit, other.s - other.radius - car.radius - 1.1);
            }
            const room = Math.max(0, limit - car.s);
            const target = Math.min(car.target, Math.sqrt(2 * traffic.braking * room));
            const speed = towards(car.speed, target, (car.speed < target ? traffic.acceleration : traffic.braking) * DT);
            const s = advanceStation(lane, car.s, limit, Math.min(room, speed * DT));
            const next = trackPoint(lane, s);
            if (people.some(person => overlapsSweep(car, next, person)) ||
                cars.some(other => other !== car && other.visible && overlapsSweep(car, next, other))) {
                car.speed = 0;
                continue;
            }
            if (car.s < conflict.clear && s >= conflict.clear) metrics.carsPassed++;
            car.speed = s <= car.s + EPSILON ? 0 : speed;
            if (stopping && !car.waitCounted && room < .12 && car.speed < .25) {
                metrics.carsStopped++;
                car.waitCounted = true;
            }
            car.s = s;
            car.nextX = next.x;
            car.nextY = next.y;
            car.heading = lane.bearings[segmentAt(lane, s)];
        }
    }

    function stepCrossing(person: Person, index: number) {
        const trip = person.trip!, { side } = trip;
        const { track, s, outward, available } = landings[side];
        if (trip.stage === 'queue') {
            aim(person, crossQueueGoal(side, index));
            if (index !== 0 || crossingOwner || phase !== PEOPLE_OPEN || person.reactionUntil > tick || !reached(person, person.goal)) return;
            const toKerb = Math.abs(person.s - s) / person.pace + 1.15;
            if (seconds(ticksFor(PHASE_SECONDS[phase]) - phaseTicks) < toKerb) return;
            // The all-red interval has already kept arrivals behind the limit and allowed any committed car to leave.
            crossingOwner = person;
            trip.stage = 'entry';
            aim(person, goalAt(s));
        } else if (trip.stage === 'entry') {
            if (phase !== PEOPLE_OPEN) {
                crossingOwner = undefined;
                trip.stage = 'queue';
                aim(person, crossQueueGoal(side, 0));
            } else if (reached(person, person.goal)) {
                enterTrack(person, crossing, side ? crossing.length : 0);
                aim(person, goalAt(side ? 0 : crossing.length));
                trip.stage = 'across';
                metrics.crossingsStarted++;
            }
        } else if (trip.stage === 'across' && reached(person, person.goal)) {
            trip.side = 1 - side;
            const exit = landings[trip.side];
            enterTrack(person, exit.track, exit.s);
            aim(person, goalAt(exit.s + exit.outward * Math.min(4.25, exit.available - .15), right(exit.track, person.radius, exit.outward)));
            trip.stage = 'exit';
            metrics.crossingsCompleted++;
        } else if (trip.stage === 'exit') {
            if (crossingOwner === person && Math.abs(person.s - s) >= queue.kerbClearance) crossingOwner = undefined;
            if (arrivedAt(person, person.goal)) trip.stage = 'rest';
        } else if (trip.stage === 'rest' && tick >= person.dwellUntil) {
            trip.stage = 'queue';
            trip.ticket = nextTicket++;
            aim(person, goalAt(s + outward * Math.min(available - .15, queue.kerbSetback + queue.spacing), right(track, person.radius, -outward)));
        }
    }

    function stepStop(person: Person, index: number) {
        const bus = person.bus!;
        if (bus.stage === 'queue') {
            if (index < bus.slot) metrics.queueAdvances++;
            bus.slot = index;
            aim(person, busQueueGoal(index));
            if (!arrivedAt(person, person.goal) || index || tick < person.dwellUntil) return;
            const end = stopDirection > 0 ? stop.track.length - .5 : .5;
            const out = towards(stopStation, end, 6);
            bus.stage = 'leave';
            aim(person, goalAt(out, right(stop.track, person.radius, stopDirection)));
        } else if (bus.stage === 'leave' && arrivedAt(person, person.goal)) {
            bus.stage = 'rest';
        } else if (bus.stage === 'rest' && tick >= person.dwellUntil) {
            bus.stage = 'queue';
            bus.ticket = nextTicket++;
            bus.slot = 1;
        }
    }

    function stepRoutine(person: Person) {
        if (access && bench && person.benchTrip) {
            if (person.benchTrip === 'approach' && arrivedAt(person, person.goal, rules.benchDwell)) {
                metrics.benchVisits++;
                person.benchTrip = 'seated';
            } else if (person.benchTrip === 'seated' && tick >= person.dwellUntil) {
                person.benchTrip = 'return';
                aim(person, goalAt(0));
            } else if (person.benchTrip === 'return' && reached(person, person.goal)) {
                enterTrack(person, bench.track, bench.s);
                benchOwner = undefined;
                person.benchTrip = undefined;
                person.leg = 1;
                aim(person, person.goals[1]);
            }
            return;
        }
        if (person.goal.clip === 'sit' && benchOwner && benchOwner !== person) {
            metrics.benchDenials++;
            person.leg = 1;
            aim(person, person.goals[1]);
            return;
        }
        const dwell = person.goal.clip === 'sit' ? rules.benchDwell : person.activity === 'conversation' && person.leg === 1 ? [1, 4] : undefined;
        if (!arrivedAt(person, person.goal, dwell)) return;
        if (person.goal.clip === 'sit' && !benchOwner) {
            benchOwner = person;
            if (access) {
                const heading = person.goal.heading;
                enterTrack(person, access, 0);
                aim(person, { ...goalAt(access.length, 0, 'sit'), heading });
                person.benchTrip = 'approach';
                return;
            }
            metrics.benchVisits++;
        }
        if (tick < person.dwellUntil) return;
        if (benchOwner === person) benchOwner = undefined;
        person.leg = person.leg === 0 ? 1 : 0;
        aim(person, person.goals[person.leg]);
    }

    function droneReaction(person: Person, drone: DronePoint | null) {
        person.lookPitch = 0;
        if (!drone || person.track === crossing || crossingOwner === person || person.trip?.stage === 'exit') {
            person.droneSeen = false;
            person.reactionUntil = 0;
            return;
        }
        const dx = drone.x - person.x, dy = drone.y - person.y, distance = Math.hypot(dx, dy);
        const inAltitude = drone.z >= rules.drone.minZ && drone.z <= rules.drone.maxZ;
        if (!inAltitude || distance > person.droneRange + 1) person.droneSeen = false;
        if (!person.droneSeen && inAltitude && distance <= person.droneRange) {
            person.droneSeen = true;
            person.reactionUntil = tick + ticksFor(choose(rules.drone.reaction, person.random));
            person.yieldOffset = null;
            metrics.droneReactions++;
            if (distance <= rules.drone.yieldRange && person.clip !== 'sit') {
                const edge = outer(person.track, person.radius), a = trackPoint(person.track, person.s, edge), b = trackPoint(person.track, person.s, -edge);
                const da = Math.hypot(a.x - drone.x, a.y - drone.y), db = Math.hypot(b.x - drone.x, b.y - drone.y);
                if (Math.max(da, db) > distance + .18) {
                    person.yieldOffset = towards(person.offset, da >= db ? edge : -edge, .58);
                    metrics.droneYields++;
                }
            }
        }
        if (inAltitude && tick < person.reactionUntil) {
            person.lookPitch = clamp(Math.atan2(drone.z - WALK_Z - 1.55, distance), .12, 1.22);
            if (distance > .08) person.targetHeading = Math.atan2(dy, dx);
        }
    }

    function reserve(person: Person, s: number, offset: number, neighbours: ObjectIndex<Person>) {
        const point = trackPoint(person.track, s, offset);
        if (neighbours.some(person.x, person.y, 2, other => other !== person && overlapsSweep(person, point, other)) ||
            cars.some(car => car.visible && overlapsSweep(person, point, car))) return false;
        person.nextS = s;
        person.nextOffset = offset;
        person.nextX = point.x;
        person.nextY = point.y;
        return true;
    }

    function clearance(person: Person, point: Point2, neighbours: ObjectIndex<Person>) {
        let gap = Infinity;
        const include = (other: Motion) => {
            if (other !== person) gap = Math.min(gap, Math.hypot(point.x - other.nextX, point.y - other.nextY) - other.radius);
            return false;
        };
        neighbours.some(person.x, person.y, 2, include);
        for (const car of cars) if (car.visible) include(car);
        return gap;
    }

    function move(person: Person, target: Goal, neighbours: ObjectIndex<Person>, direct: boolean, speedLimit: number) {
        const ds = target.s - person.s, side = Math.sign(ds), edge = outer(person.track, person.radius);
        const remaining = Math.abs(ds);
        const speed = Math.min(speedLimit, person.speed + movement.acceleration * DT, Math.sqrt(2 * movement.acceleration * remaining));
        const ease = remaining <= 1.35 ? 1 - remaining / 1.35 : 0;
        const preferred = direct || person.activity === 'family' ? target.offset : right(person.track, person.radius, side) * (1 - ease) + target.offset * ease;
        const lateral = preferred === 0 ? -edge : Math.sign(preferred) * edge;
        const lanes = direct ? [preferred] : [preferred, person.offset, lateral, -lateral];
        for (const factor of [1, .5]) for (const offset of lanes) {
            const s = advanceStation(person.track, person.s, target.s, speed * DT * factor);
            const o = towards(person.offset, offset, movement.lateralSpeed * DT);
            if (Math.abs(s - person.s) + Math.abs(o - person.offset) < EPSILON) continue;
            if (reserve(person, s, o, neighbours)) return;
        }
        if (direct) return;
        // When forward motion is blocked, make room instead of alternating back towards the obstruction.
        const lateralSteps = [-edge, edge].map(offset => towards(person.offset, offset, movement.lateralSpeed * DT));
        const scored = lateralSteps.map(offset => ({ offset, gap: clearance(person, trackPoint(person.track, person.s, offset), neighbours) }));
        scored.sort((a, b) => b.gap - a.gap);
        for (const step of scored) if (Math.abs(step.offset - person.offset) > EPSILON && reserve(person, person.s, step.offset, neighbours)) return;
    }

    function recover(person: Person, target: Goal, neighbours: ObjectIndex<Person>) {
        if (person.waitingTicks < ticksFor(recovery.stallSeconds) || tick < person.nextRecovery ||
            person.track === crossing || person === crossingOwner || person.benchTrip) return;
        metrics.recoveries++;
        const direction = person.s >= target.s ? 1 : -1;
        const landing = person.trip && landings[person.trip.side];
        const lower = landing?.outward === 1 ? landing.s : .15;
        const upper = landing?.outward === -1 ? landing.s : person.track.length - .15;
        // Even a short backward step at the end of a path can open room for a sidestep.
        const s = clamp(person.s + direction * recovery.retreatMetres, lower, upper);
        const edge = outer(person.track, person.radius);
        const rightGap = clearance(person, trackPoint(person.track, person.s, -edge), neighbours);
        const leftGap = clearance(person, trackPoint(person.track, person.s, edge), neighbours);
        person.retreat = goalAt(s, rightGap >= leftGap ? -edge : edge);
        person.nextRecovery = tick + ticksFor(recovery.stallSeconds + recovery.retryDelaySeconds);
    }

    function act(person: Person, neighbours: ObjectIndex<Person>) {
        if (person.lookPitch > 0 && person.yieldOffset !== null) {
            move(person, goalAt(person.s, person.yieldOffset), neighbours, true, .65);
            person.state = 'yielding';
            return;
        }
        if (person.lookPitch > 0) { person.state = 'look_up'; return; }
        if (person.retreat && reached(person, person.retreat)) person.retreat = undefined;
        const target = person.retreat ?? person.goal;
        const waiting = person.trip?.stage === 'queue' || person.bus?.stage === 'queue';
        if (reached(person, target)) {
            person.state = waiting ? 'waiting' : 'idle';
            person.waitingTicks = 0;
            if (target.heading !== undefined) person.targetHeading = target.heading;
            return;
        }
        const direct = person.track === crossing || person.benchTrip !== undefined || person.trip?.stage === 'entry' || Math.abs(target.s - person.s) < EPSILON;
        const partner = person.activity === 'family' && person.party && people[person.party.partner];
        const ahead = partner && partner.leg === person.leg && Math.abs(partner.s - target.s) > Math.abs(person.s - target.s) + 1;
        move(person, target, neighbours, direct, person.pace * (ahead ? .65 : 1));
        const progress = Math.abs(person.nextS - person.s);
        if (progress > EPSILON || waiting || (Math.abs(target.s - person.s) < EPSILON && Math.abs(person.nextOffset - person.offset) > EPSILON)) {
            person.waitingTicks = 0;
        } else {
            person.waitingTicks++;
            metrics.blockedSteps++;
            metrics.maxUnplannedWait = Math.max(metrics.maxUnplannedWait, seconds(person.waitingTicks));
            recover(person, target, neighbours);
        }
        const moved = progress > EPSILON || Math.abs(person.nextOffset - person.offset) > EPSILON;
        person.state = person.track === crossing ? 'crossing' : moved ? 'moving' : 'waiting';
    }

    function commitPerson(person: Person) {
        const dx = person.nextX - person.x, dy = person.nextY - person.y, moved = Math.hypot(dx, dy);
        person.speed = moved / DT;
        if (moved > EPSILON && person.lookPitch === 0) person.targetHeading = Math.atan2(dy, dx);
        if (person.goal.clip === 'sit' && person.goal.heading !== undefined &&
            Math.abs(person.nextS - person.goal.s) < .35 && person.lookPitch === 0) person.targetHeading = person.goal.heading;
        const delta = angleDelta(person.heading, person.targetHeading);
        if (person.speed > .06 || person.clip === 'sit' || (person.turn &&
            Math.abs(angleDelta(person.turn.start + person.turn.angle, person.targetHeading)) > .12)) person.turn = undefined;
        if (!person.turn && person.speed <= .06 && person.clip !== 'sit' && Math.abs(delta) > .35) {
            person.turn = { start: person.heading, angle: delta, progress: 0 };
        }
        if (person.turn) {
            const turn = person.turn;
            turn.progress = Math.min(1, turn.progress + DT / (.44 + .32 * Math.abs(turn.angle)));
            person.heading = turn.start + turn.angle * easeTurn(turn.progress);
            if (turn.progress === 1) person.turn = undefined;
        } else person.heading += clamp(delta, -5 * DT, 5 * DT);
        person.x = person.nextX;
        person.y = person.nextY;
        person.s = person.nextS;
        person.offset = person.nextOffset;
        const aligned = !person.turn && (person.goal.heading === undefined || Math.abs(angleDelta(person.heading,person.goal.heading)) < .10);
        const takingSeat = person.goal.clip === 'sit' &&
            (benchOwner !== person || (access && person.benchTrip !== 'seated') || !aligned);
        const targetClip = takingSeat ? 'idle' : person.goal.clip;
        const partner = person.party ? people[person.party.partner] : undefined;
        const talking = targetClip === 'talk' && partner && reached(partner, partner.goal) && partner.goal.clip === 'talk';
        const running = person.activity === 'run' && person.speed > 1.63;
        person.clip = person.state === 'look_up' ? 'look_up' : person.speed > .06 ? (running ? 'run' : 'walk') :
            person.state === 'idle' && (targetClip !== 'talk' || talking) ? targetClip : 'idle';
        person.phase = (person.phase + (person.speed > .06 ? moved / (running ? 1.85 : 1.22) : DT * .43)) % 1;
    }

    function advance(drone: DronePoint | null) {
        tick++;
        for (const person of people) {
            person.nextS = person.s;
            person.nextOffset = person.offset;
            person.nextX = person.x;
            person.nextY = person.y;
        }
        tickSignal();
        stepCars();
        const crossingLine = [0, 1].map(side => people.filter(p => p.trip?.stage === 'queue' && p.trip.side === side)
            .sort((a, b) => a.trip!.ticket - b.trip!.ticket));
        const stopLine = people.filter(p => p.bus?.stage === 'queue').sort((a, b) => a.bus!.ticket - b.bus!.ticket);
        const neighbours = new ObjectIndex(people, 2);
        for (const person of people) {
            droneReaction(person, drone);
            if (person.trip) stepCrossing(person, crossingLine[person.trip.side].indexOf(person));
            else if (person.bus) stepStop(person, stopLine.indexOf(person));
            else stepRoutine(person);
            act(person, neighbours);
        }
        for (const person of people) commitPerson(person);
        for (const car of cars) { car.x = car.nextX; car.y = car.nextY; }
    }

    function snapshot(): BehaviorFrame {
        return { time: seconds(tick), signal: openSignal(), metrics: { ...metrics },
            people: people.map(person => {
                const { id, heading, phase, activity, state, clip, speed, radius, lookPitch, identity, party } = person;
                const z = person.track === crossing ? ROAD_Z : WALK_Z;
                const lookYaw = lookPitch > 0 ? clamp(angleDelta(heading, person.targetHeading), -.8, .8) : undefined;
                const dogPoint = activity === 'dog' ? trackPoint(person.track, person.s, person.offset + (person.id % 2 ? .44 : -.44)) : undefined;
                const dog = dogPoint && { x: dogPoint.x + originX, y: dogPoint.y + originY, z, heading, phase: (phase * 2) % 1 };
                return { id, x: person.x + originX, y: person.y + originY, z, heading, phase, activity, state, clip, speed, radius, lookPitch, lookYaw, identity, dog,
                    turn: person.turn && { angle: person.turn.angle, progress: person.turn.progress },
                    routeId: person.track.id, prop: person.rule.prop, groupId: party?.id, groupMember: party?.member };
            }),
            vehicles: cars.map(({ id, x, y, z, heading, speed, kind, visible, length, width }) =>
                ({ id, x: x + originX, y: y + originY, z, heading, speed, kind, visible, length, width })),
        };
    }

    let frame = snapshot();
    return {
        get frame() { return frame; },
        step(elapsed: number, drone: DronePoint | null = null) {
            if (!Number.isFinite(elapsed) || elapsed <= 0) return frame;
            carry += elapsed;
            const steps = Math.floor((carry + 1e-9) / DT);
            if (steps === 0) return frame;
            carry = Math.max(0, carry - steps * DT);
            const observedDrone = drone && { x: drone.x - originX, y: drone.y - originY, z: drone.z };
            for (let i = 0; i < steps; i++) advance(observedDrone);
            frame = snapshot();
            return frame;
        },
    };
}
