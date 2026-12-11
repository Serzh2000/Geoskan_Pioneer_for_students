import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { createBehaviorPilot, PILOT_STEP_SECONDS, type BehaviorFrame, type PersonPose, type VehiclePose } from '../public/modules/environment/kudrovo/behavior-pilot.js';
import { loadBehaviorSite, type PilotSite } from '../public/modules/environment/kudrovo/behavior-site.js';
import { START, type Plan } from '../public/modules/environment/kudrovo/plan.js';
import { extent, inside, type Rings, type XY } from '../public/modules/environment/kudrovo/spatial.js';
import { distanceToSegment, segmentCrossing, type Point2 } from '../public/modules/environment/training/geography.js';

const modelSeconds = 600;
const duration = modelSeconds / PILOT_STEP_SECONDS;
const plan = JSON.parse(readFileSync(new URL('../public/assets/maps/kudrovo/kudrovo-plan.json', import.meta.url), 'utf8')) as Plan;
const realSite = loadBehaviorSite(plan);
const distance = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
const carRadius = (car: VehiclePose) => Math.hypot(car.length, car.width) / 2;

function hazard(id: string, rings: Rings, width = 0) {
    const [x0, y0, x1, y1] = extent(rings), [x, y] = realSite.center, half = width / 2;
    if (x0 - half > x + 74 || x1 + half < x - 74 || y0 - half > y + 74 || y1 + half < y - 74) return [];
    const lines = rings.flatMap(ring => ring.slice(1).map(([x, y], i) => [{ x: ring[i][0], y: ring[i][1] }, { x, y }] as const));
    return [{ id, x0, y0, x1, y1, lines, half, rings }];
}

const buildingsAndFences = [...plan.buildings, ...plan.parts.filter(p => (p.minHeight ?? 0) < 2.1), ...plan.zones.filter(z => z.fence)]
    .flatMap(feature => hazard(feature.id, feature.rings));
const carriageways = plan.roads.filter(r => !r.path && !r.layer && !r.bridge).flatMap(r => hazard(r.id, r.lines, r.width));
const controlledStreet = new Set(['w406326672', 'w770598511', 'w78502052']);

function sweptRoadOrSolid(a: Point2, b: Point2, r: number, feature: ReturnType<typeof hazard>[number]) {
    const radius = r + feature.half;
    if (Math.max(a.x, b.x) < feature.x0 - radius || Math.min(a.x, b.x) > feature.x1 + radius ||
        Math.max(a.y, b.y) < feature.y0 - radius || Math.min(a.y, b.y) > feature.y1 + radius) return false;
    if (!feature.half && (inside(feature.rings, a.x, a.y) || inside(feature.rings, b.x, b.y))) return true;
    return feature.lines.some(([p, q]) => segmentCrossing(a, b, p, q) ||
        Math.min(distanceToSegment(p, a, b), distanceToSegment(q, a, b),
            distanceToSegment(a, p, q), distanceToSegment(b, p, q)) < radius - 1e-6);
}

function verifyMappedClearance(before: BehaviorFrame, after: BehaviorFrame) {
    for (const [i, p] of after.people.entries()) {
        const prior = before.people[i], crossing = p.routeId === realSite.crossing.id || prior.routeId === realSite.crossing.id;
        function check(a: Point2, b: Point2, radius: number) {
            const hit = buildingsAndFences.find(feature => sweptRoadOrSolid(a, b, radius, feature)) ??
                carriageways.find(feature => !(crossing && controlledStreet.has(feature.id)) && sweptRoadOrSolid(a, b, radius, feature));
            if (hit) throw new Error(`Map contact at ${after.time}s, person ${p.id}, route ${p.routeId}, OSM ${hit.id}`);
        }
        check(prior, p, p.radius);
        if (prior.dog && p.dog) check(prior.dog, p.dog, .19);
    }
}

function separation(fromA: PersonPose | VehiclePose, toA: PersonPose | VehiclePose,
    fromB: PersonPose | VehiclePose, toB: PersonPose | VehiclePose, required: number, time: number) {
    if (Math.abs(fromA.x - fromB.x) > required + .55 || Math.abs(fromA.y - fromB.y) > required + .55) return;
    const startX = fromA.x - fromB.x, startY = fromA.y - fromB.y;
    const travelX = toA.x - toB.x - startX, travelY = toA.y - toB.y - startY;
    const length = travelX ** 2 + travelY ** 2;
    const u = length ? Math.min(1, Math.max(0, -(startX * travelX + startY * travelY) / length)) : 0;
    const d = Math.hypot(startX + u * travelX, startY + u * travelY);
    if (d < required - 1e-6) throw new Error(`Contact at ${time.toFixed(3)} s between ${fromA.id} and ${fromB.id}: ${d} < ${required}`);
}

function verifySweeps(before: BehaviorFrame, after: BehaviorFrame) {
    for (const [i, a] of after.people.entries()) {
        if (distance(a, before.people[i]) > .14) throw new Error(`Teleported person ${a.id} at ${after.time} s`);
        if (a.dog) {
            if (distance(a, a.dog) > a.radius - .2) throw new Error(`Dog left its leash at ${after.time} s`);
            if (distance(a.dog, before.people[i].dog!) > .16) throw new Error(`Teleported dog at ${after.time} s`);
        }
        for (let j = 0; j < i; j++) separation(before.people[i], a, before.people[j], after.people[j], a.radius + after.people[j].radius, after.time);
        for (const [j, car] of after.vehicles.entries()) {
            if (car.visible && before.vehicles[j].visible) separation(before.people[i], a, before.vehicles[j], car, a.radius + carRadius(car), after.time);
        }
    }
    for (const [i, a] of after.vehicles.entries()) {
        if (!a.visible || !before.vehicles[i].visible) continue;
        if (distance(a, before.vehicles[i]) > .24) throw new Error(`Teleported vehicle ${a.id} at ${after.time} s`);
        for (let j = 0; j < i; j++) if (after.vehicles[j].visible && before.vehicles[j].visible) {
            separation(before.vehicles[i], a, before.vehicles[j], after.vehicles[j], carRadius(a) + carRadius(after.vehicles[j]), after.time);
        }
    }
}

test('the mapped pilot has 30 residents and stays clear through ten minutes of approaching, passing and signal changes', () => {
    const pilot = createBehaviorPilot(realSite);
    expect(pilot.frame.people).toHaveLength(30);
    expect(new Set(pilot.frame.people.map(p => p.activity)).size).toBe(10);
    const crossing = realSite.crossing.id;
    let continuedOnWait = false, crossedInFrontOfStoppedCar = false;
    const activeClips = new Set<string>();
    const crossed = new Set<number>();
    const timing: number[] = [];
    for (let n = 0; n < duration; n++) {
        const before = pilot.frame;
        const start = performance.now();
        const after = pilot.step(PILOT_STEP_SECONDS);
        if (n >= 300) timing.push(performance.now() - start);
        verifySweeps(before, after);
        verifyMappedClearance(before, after);
        for (const [i, p] of after.people.entries()) {
            activeClips.add(p.clip);
            if (p.routeId !== crossing) continue;
            if (after.signal.vehicle !== 'red') throw new Error(`Car signal open during a crossing at ${after.time}s`);
            if (before.people[i].routeId !== crossing) {
                if (after.signal.pedestrian !== 'walk') throw new Error(`Crossing started against the signal at ${after.time} s`);
                crossed.add(p.id);
            }
            if (after.vehicles.some(v => v.visible && v.speed < .02)) crossedInFrontOfStoppedCar = true;
            if (after.signal.pedestrian === 'wait' && p.speed > .8) continuedOnWait = true;
        }
    }
    const frame = pilot.frame;
    expect(frame.time).toBeCloseTo(modelSeconds, 9);
    expect(crossed.size).toBe(4);
    expect(frame.metrics.crossingsCompleted).toBeGreaterThan(10);
    expect(frame.metrics.carsPassed).toBeGreaterThan(10);
    expect(frame.metrics.carsStopped).toBeGreaterThan(5);
    expect(frame.metrics.queueAdvances).toBeGreaterThan(5);
    expect(frame.metrics.blockedSteps).toBeGreaterThan(0);
    expect(frame.metrics.maxUnplannedWait).toBeLessThan(10);
    expect(continuedOnWait).toBe(true);
    expect(crossedInFrontOfStoppedCar).toBe(true);
    expect([...activeClips]).toEqual(expect.arrayContaining(['walk', 'run', 'idle', 'talk', 'phone', 'sit']));
    timing.sort((a, b) => a - b);
    expect(timing[Math.floor(timing.length * .95)]).toBeLessThan(2);
}, 30000);

test('equal seed and elapsed time replay the full schedule with different frame spacing', () => {
    const regular = createBehaviorPilot(realSite, { seed: 34 });
    const bundled = createBehaviorPilot(realSite, { seed: 34 });
    const variant = createBehaviorPilot(realSite, { seed: 35 });
    for (let at = 0; at < modelSeconds; at += 5) {
        for (let n = 0; n < 150; n++) regular.step(PILOT_STEP_SECONDS);
        expect(bundled.step(5)).toEqual(regular.frame);
        variant.step(5);
    }
    expect(variant.frame.people).not.toEqual(regular.frame.people);
    expect(regular.frame.time).toBe(modelSeconds);
    expect(variant.frame.time).toBe(modelSeconds);
}, 30000);

test('changing from snapshot coordinates to the scene origin preserves the pilot and signal phases', () => {
    const point = ([x, y]: XY): XY => [x - START[0], y - START[1]];
    const path = (route: PilotSite['crossing']) => ({ ...route, points: route.points.map(point) });
    const localSite: PilotSite = {
        ...realSite, routes: realSite.routes.map(path), crossing: path(realSite.crossing), vehicle: path(realSite.vehicle),
        signal: point(realSite.signal), center: point(realSite.center), stop: point(realSite.stop),
        bench: realSite.bench && point(realSite.bench), benchAccess: realSite.benchAccess && path(realSite.benchAccess),
        parcel: realSite.parcel && point(realSite.parcel), work: realSite.work && point(realSite.work),
    };
    const source = createBehaviorPilot(realSite), shifted = createBehaviorPilot(localSite);
    for (let n = 0; n < 8; n++) {
        const before = source.step(5), after = shifted.step(5);
        expect(after.signal).toEqual(before.signal);
        for (const [i, person] of before.people.entries()) {
            const other = after.people[i];
            expect(other.routeId).toBe(person.routeId);
            expect(other.clip).toBe(person.clip);
            expect(other.x).toBeCloseTo(person.x - START[0], 6);
            expect(other.y).toBeCloseTo(person.y - START[1], 6);
        }
    }
});

const practiceSite: PilotSite = {
    routes: [
        { id: 'west', points: [[-8, 0], [-40, 0]], width: 2 },
        { id: 'east', points: [[8, 0], [40, 0]], width: 2 },
        { id: 'yard', points: [[-21, 0], [-21, 34], [-42, 36]], width: 2.05 },
        { id: 'square', points: [[22, 0], [22, 35], [50, 35]], width: 3 },
    ],
    crossing: { id: 'crosswalk', points: [[-8, 0], [8, 0]], width: 2 },
    vehicle: { id: 'street', points: [[0, -52], [0, 52]], width: 8 },
    center: [0, 0], signal: [0, -12], stop: [-31, .4], parcel: [22, 10.5],
    bench: [24.5, 24], benchAccess: { id: 'bench-access', points: [[22, 24], [24.5, 24]], width: .85 },
};

test('the mapped seat cannot be claimed by two arrivals and resolves the queue without jumping', () => {
    const pilot = createBehaviorPilot(practiceSite, { seed: 3 });
    let observedSeat = false;
    for (let n = 0; n < 4200; n++) {
        const before = pilot.frame, after = pilot.step(PILOT_STEP_SECONDS);
        verifySweeps(before, after);
        const seated = after.people.filter(p => p.clip === 'sit');
        if (seated.length > 1) throw new Error('Two people have the same seat');
        if (seated.length) {
            observedSeat = true;
            expect(seated[0].routeId).toBe('bench-access');
            expect(distance(seated[0], { x: 24.5, y: 24 })).toBeLessThan(.001);
            expect(Math.cos(seated[0].heading)).toBeLessThan(-.99);
        }
    }
    expect(observedSeat).toBe(true);
    expect(pilot.frame.metrics.benchVisits).toBeGreaterThan(0);
    expect(pilot.frame.metrics.benchDenials).toBeGreaterThan(0);
    expect(pilot.frame.metrics.recoveries).toBeGreaterThan(0);
}, 15000);

test('a nearby virtual drone can draw a look or make a resident give way on the sidewalk, then continue', () => {
    const pilot = createBehaviorPilot(realSite), baseline = createBehaviorPilot(realSite);
    const initial = pilot.frame.people.find(p => p.activity === 'phone')!;
    const drone = { x: initial.x, y: initial.y, z: 3.4 };
    let observed = false, displaced = false;
    for (let n = 0; n < 30; n++) {
        const before = pilot.frame, after = pilot.step(PILOT_STEP_SECONDS, drone);
        const p = after.people[initial.id];
        verifySweeps(before, after);
        observed ||= p.lookPitch > 0 && (p.state === 'yielding' || p.state === 'look_up');
        displaced ||= p.state === 'yielding' && distance(p, initial) > .08;
        expect(p.routeId).toBe(initial.routeId);
    }
    expect(observed).toBe(true);
    expect(displaced).toBe(true);
    expect(pilot.frame.metrics.droneReactions).toBeGreaterThan(0);
    expect(pilot.frame.metrics.droneYields).toBeGreaterThan(0);
    pilot.step(6);
    baseline.step(7, { ...drone, z: 30 });
    expect(pilot.frame.people[initial.id].lookPitch).toBe(0);
    expect(baseline.frame.metrics.droneReactions).toBe(0);
    const resumed = pilot.frame.people[initial.id];
    pilot.step(20);
    expect(distance(pilot.frame.people[initial.id], resumed)).toBeGreaterThan(.5);

    const onCrossing = baseline.step(17).people.find(p => p.state === 'crossing')!;
    expect(onCrossing).toBeDefined();
    const next = baseline.step(1, { x: onCrossing.x, y: onCrossing.y, z: 3.4 }).people[onCrossing.id];
    expect(next.state).toBe('crossing');
    expect(next.lookPitch).toBe(0);
});
