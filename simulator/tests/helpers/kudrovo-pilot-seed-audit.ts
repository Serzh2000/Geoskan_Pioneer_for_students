import { readFileSync } from 'node:fs';
import { findCrossingConflict, nearestStation, prepareTrack, trackPoint } from '../../public/modules/environment/kudrovo/behavior-geometry.js';
import { createBehaviorPilot, PILOT_STEP_SECONDS, type BehaviorFrame, type VehiclePose } from '../../public/modules/environment/kudrovo/behavior-pilot.js';
import { loadBehaviorSite } from '../../public/modules/environment/kudrovo/behavior-site.js';
import type { Plan } from '../../public/modules/environment/kudrovo/plan.js';
import { extent, inside, type Rings } from '../../public/modules/environment/kudrovo/spatial.js';
import { distanceToSegment, segmentCrossing, type Point2 } from '../../public/modules/environment/training/geography.js';
import { VEHICLES } from '../../public/modules/world/vehicle-kinds.js';

const plan = JSON.parse(readFileSync(new URL('../../public/assets/maps/kudrovo/kudrovo-plan.json', import.meta.url), 'utf8')) as Plan;
const site = loadBehaviorSite(plan);
const controlledRoads = new Set([site.vehicle.id, 'w406326672', 'w770598511']);
const vehicleRadius = (car: Pick<VehiclePose, 'length' | 'width'>) => Math.hypot(car.length, car.width) / 2;
const road = prepareTrack(site.vehicle);
const lane = prepareTrack({ ...site.vehicle, points: road.metres.map(s => {
    const point = trackPoint(road, s, -Math.min(2.8, road.width / 4));
    return [point.x, point.y];
}) });
const gate = findCrossingConflict(lane, prepareTrack(site.crossing), vehicleRadius(VEHICLES.sedan)).stop;

function obstacles(id: string, rings: Rings, width = 0) {
    const [x0, y0, x1, y1] = extent(rings), [x, y] = site.center, halfWidth = width / 2;
    if (x0 - halfWidth > x + 74 || x1 + halfWidth < x - 74 || y0 - halfWidth > y + 74 || y1 + halfWidth < y - 74) return [];
    const edges = rings.flatMap(ring => ring.slice(1).map(([x, y], i) => [{ x: ring[i][0], y: ring[i][1] }, { x, y }] as const));
    return [{ id, x0, y0, x1, y1, halfWidth, edges, rings }];
}

const buildingsAndFences = [...plan.buildings, ...plan.parts.filter(p => (p.minHeight ?? 0) < 2.1), ...plan.zones.filter(zone => zone.fence)]
    .flatMap(feature => obstacles(feature.id, feature.rings));
const roadEdges = plan.roads.filter(route => !route.path && !route.layer && !route.bridge).flatMap(route => obstacles(route.id, route.lines, route.width));

function touchesMap(start: Point2, end: Point2, radius: number, shape: ReturnType<typeof obstacles>[number]) {
    const r = radius + shape.halfWidth;
    if (Math.max(start.x, end.x) < shape.x0 - r || Math.min(start.x, end.x) > shape.x1 + r ||
        Math.max(start.y, end.y) < shape.y0 - r || Math.min(start.y, end.y) > shape.y1 + r) return false;
    if (!shape.halfWidth && (inside(shape.rings, start.x, start.y) || inside(shape.rings, end.x, end.y))) return true;
    return shape.edges.some(([a, b]) => segmentCrossing(start, end, a, b) ||
        Math.min(distanceToSegment(start, a, b), distanceToSegment(end, a, b),
            distanceToSegment(a, start, end), distanceToSegment(b, start, end)) < r - 1e-6);
}

function touchesActor(a0: Point2, a1: Point2, b0: Point2, b1: Point2, required: number) {
    const x = a0.x - b0.x, y = a0.y - b0.y;
    if (Math.abs(x) > required + .55 || Math.abs(y) > required + .55) return false;
    const vx = (a1.x - b1.x) - x, vy = (a1.y - b1.y) - y;
    const speedSquared = vx * vx + vy * vy;
    const t = speedSquared ? Math.max(0, Math.min(1, -(x * vx + y * vy) / speedSquared)) : 0;
    return (x + vx * t) ** 2 + (y + vy * t) ** 2 < (required - 1e-6) ** 2;
}

function mapContact(start: Point2, end: Point2, radius: number, crossing: boolean) {
    return buildingsAndFences.find(shape => touchesMap(start, end, radius, shape)) ??
        roadEdges.find(shape => !(crossing && controlledRoads.has(shape.id)) && touchesMap(start, end, radius, shape));
}

export function auditPilotSeed(seed: number, duration: number) {
    const pilot = createBehaviorPilot(site, { seed }), roster = pilot.frame.people;
    const activities = new Set(roster.map(person => person.activity));
    if (roster.length !== 30 || activities.size !== 10) throw new Error(`Seed ${seed}: ${roster.length} residents and ${activities.size} activities`);
    const crossed = new Set<number>(), clips = new Set<string>();
    const fail = (frame: BehaviorFrame, reason: string): never => { throw new Error(`Seed ${seed} at ${frame.time.toFixed(3)} s: ${reason}`); };
    let crossedOnClearance = false, queuedCar = false;
    for (let i = 0; i < Math.round(duration / PILOT_STEP_SECONDS); i++) {
        const before = pilot.frame, frame = pilot.step(PILOT_STEP_SECONDS);
        if (frame.people.length !== roster.length) fail(frame, 'resident count changed');
        if (frame.metrics.maxUnplannedWait > 10) fail(frame, `unplanned standstill ${frame.metrics.maxUnplannedWait.toFixed(3)} s`);
        if (frame.signal.vehicle !== 'red' && frame.signal.pedestrian === 'walk') fail(frame, 'both signals permit entry');

        for (const [j, person] of frame.people.entries()) {
            const prior = before.people[j], started = prior.routeId !== site.crossing.id && person.routeId === site.crossing.id;
            clips.add(person.clip);
            if (person.id !== roster[j].id || person.activity !== roster[j].activity) fail(frame, `resident ${j} changed identity or activity`);
            if (Math.hypot(person.x - prior.x, person.y - prior.y) > .14) fail(frame, `resident ${person.id} jumped`);
            const crossing = prior.routeId === site.crossing.id || person.routeId === site.crossing.id;
            const solid = mapContact(prior, person, person.radius, crossing);
            if (solid) fail(frame, `resident ${person.id} touched OSM ${solid.id}`);
            if (person.dog && prior.dog) {
                if (Math.hypot(person.x - person.dog.x, person.y - person.dog.y) > person.radius - .2) fail(frame, `dog ${person.id} left its owner's footprint`);
                if (Math.hypot(person.dog.x - prior.dog.x, person.dog.y - prior.dog.y) > .16) fail(frame, `dog ${person.id} jumped`);
                const obstacle = mapContact(prior.dog, person.dog, .19, crossing);
                if (obstacle) fail(frame, `dog ${person.id} touched OSM ${obstacle.id}`);
            }
            if (person.routeId === site.crossing.id) {
                if (frame.signal.vehicle !== 'red') fail(frame, `resident ${person.id} on crossing during vehicle ${frame.signal.vehicle}`);
                if (started) {
                    if (frame.signal.pedestrian !== 'walk') fail(frame, `resident ${person.id} entered crossing during wait`);
                    crossed.add(person.id);
                }
                if (frame.signal.pedestrian === 'wait' && person.speed > .8) crossedOnClearance = true;
                if (frame.vehicles.some(car => car.visible && car.speed < .02)) queuedCar = true;
            }
            for (let k = 0; k < j; k++) {
                const other = frame.people[k];
                if (touchesActor(prior, person, before.people[k], other, person.radius + other.radius)) {
                    fail(frame, `residents ${person.id} and ${other.id} touched`);
                }
            }
            for (const [k, car] of frame.vehicles.entries()) {
                if (car.visible && touchesActor(prior, person, before.vehicles[k].visible ? before.vehicles[k] : car, car, person.radius + vehicleRadius(car))) {
                    fail(frame, `resident ${person.id} touched vehicle ${car.id}`);
                }
            }
        }
        for (const [j, car] of frame.vehicles.entries()) {
            if (!car.visible) continue;
            const prior = before.vehicles[j].visible ? before.vehicles[j] : car;
            if (Math.hypot(car.x - prior.x, car.y - prior.y) > .24) fail(frame, `vehicle ${car.id} jumped`);
            if (frame.signal.vehicle !== 'green') {
                const s0 = nearestStation(lane, [prior.x, prior.y]).s, s1 = nearestStation(lane, [car.x, car.y]).s;
                if (s0 <= gate + 1e-5 && s1 > gate + 1e-5) fail(frame, `vehicle ${car.id} passed the signal on ${frame.signal.vehicle}`);
            }
            for (let k = 0; k < j; k++) {
                const other = frame.vehicles[k];
                if (other.visible && touchesActor(prior, car, before.vehicles[k].visible ? before.vehicles[k] : other, other, vehicleRadius(car) + vehicleRadius(other))) {
                    fail(frame, `vehicles ${car.id} and ${other.id} touched`);
                }
            }
        }
    }
    return { seed, seconds: pilot.frame.time, people: roster.length, activities: activities.size, clips: [...clips].sort(),
        crossed: crossed.size, crossedOnClearance, queuedCar, ...pilot.frame.metrics };
}
