import * as THREE from 'three';
import { createPerson, dressPerson } from '../public/modules/world/actors.js';
import { civilianOutfit } from '../public/modules/world/person-model.js';
import { createCrowd, createCrowdView, type Pedestrian, type Vehicle } from '../public/modules/world/pedestrians.js';
import type { CityClimate } from '../public/modules/world/people-routines.js';
import { doorAccess, readPlaygrounds, type Playground } from '../public/modules/world/people-places.js';
import { MobileEquipment, leashSag } from '../public/modules/world/people-equipment.js';
import { buildWalkNet, transitStopsOf, type PointOfInterest, type WalkNet } from '../public/modules/world/walknet.js';
import { createTraffic } from '../public/modules/world/traffic.js';
import { Transit } from '../public/modules/world/transit.js';
import { generateTrainingLayout, type TrainingLayout } from '../public/modules/environment/training/layout.js';
import { insidePolygon } from '../public/modules/environment/training/geography.js';
import { quad } from '../public/modules/environment/training/decal-geometry.js';
import { analyzeRoads } from '../public/modules/world/roads.js';
import { roadGeometry } from '../public/modules/world/junctions.js';

const dt = 1 / 30;
const ground = () => 0;
const climate = (): CityClimate => ({ season: 'summer', weather: 'clear', mode: 'theme', hour: 12 });
const dummy = { seed: 71, paths: [], objects: [] } as unknown as TrainingLayout;
const fixtureNet = (): WalkNet => {
    const nodes: WalkNet['nodes'] = Array.from({ length: 50 }, (_, i) => ({ x: i * 4, y: 0, adj: [], component: 0, half: 1.5 }));
    for (let i = 1; i < nodes.length; i++) {
        nodes[i - 1].adj.push({ to: i, length: 4, crossing: -1 });
        nodes[i].adj.push({ to: i - 1, length: 4, crossing: -1 });
    }
    return { nodes, crossings: [], pois: [], components: [196], distanceTo: () => ({ distance: 0, half: 1.5, crossing: false }) };
};

describe('Astra v2 · the city routines', () => {
    it.each([['Schoolkid', 1.45], ['Teen', 1.64]] as const)('uses the %s skeleton and changes season on the same person', (profile, height) => {
        const summer = civilianOutfit(profile, 18, 'summer'), cold = civilianOutfit(profile, 18, 'winter');
        const person = createPerson('civilian', 18, { profile, scale: 1, outfit: summer });
        person.root.updateMatrixWorld(true);
        expect(new THREE.Box3().setFromObject(person.root, true).max.z).toBeCloseTo(height, 4);
        expect(cold).not.toBe(summer);
        const limb = person.legs[0], geometry = person.chest.geometry;
        dressPerson(person, cold);
        expect(person.chest.geometry).not.toBe(geometry);
        expect(person.legs[0]).toBe(limb);
        expect(person.size.height).toBe(height);
        expect(new THREE.Box3().setFromObject(person.root, true).min.z).toBeCloseTo(0, 4);
    });

    it('reads court-local positions, keeps activities inside, reserves swings and waits for a clear slide exit', () => {
        const root = new THREE.Group(), marker = new THREE.Group();
        marker.position.set(8, 4, .03);
        marker.rotation.z = Math.PI / 2;
        marker.userData.activityPoints = [{ kind: 'swing-seat', x: -2, y: 0, z: .565 },
            { kind: 'slide-entry', x: 0, y: 1.8, z: 0 }];
        root.add(marker);
        const [court] = readPlaygrounds(root, dummy);
        expect(court.activities[0].x).toBeCloseTo(8);
        expect(court.activities[0].y).toBeCloseTo(2);
        const playground: Playground = { ...court, polygon: quad(court.center, 0, 5, 4),
            activities: [court.activities[0], { ...court.activities[1], x: 6, y: 3, heading: 0 }] };
        const net = fixtureNet(), play: PointOfInterest = { kind: 'play', node: 2, x: 8, y: 1, playground };
        const crowd = createCrowd(dummy, { net, count: 8, city: { climate } });
        const [first, second, ball, obstacle] = crowd.peds;
        const city = crowd.city!;
        for (const p of [first, second, ball]) Object.assign(p, { x: play.x, y: play.y, state: 'dwell' });
        expect(city.arrive(first, play)).toBe(true);
        expect(city.arrive(second, play)).toBe(true);
        expect(city.arrive(ball, play)).toBe(true);
        expect(first.day!.activity!.index).toBe(0);
        expect(second.day!.activity!.index).toBe(1);
        expect(ball.day!.activity!.index).toBe(2);
        Object.assign(obstacle, { x: 10.4, y: 3, visible: true });
        for (let n = 0; n < 240; n++) {
            for (const p of [first, second, ball]) {
                city.local(p, dt);
                expect(insidePolygon(p, playground.polygon)).toBe(true);
                if (p.day!.ball) expect(insidePolygon(p.day!.ball, playground.polygon)).toBe(true);
            }
        }
        expect(second.day!.activity!.descending).toBeFalsy();
        obstacle.visible = false;
        city.local(second, dt);
        expect(second.day!.activity!.descending).toBe(true);
        city.cancel(first);
        expect(first.day!.activity).toBeUndefined();
        expect(city.arrive(first, play)).toBe(true);
        expect(first.day!.activity!.index).toBe(0);
    });

    it('gives two people different seats at one bench and releases the seat after cancellation', () => {
        const net = fixtureNet();
        const base = { kind: 'bench', node: 11, x: 44, heading: 0, seatHeight: .489 } as const;
        net.pois.push({ ...base, y: -.325, seat: 0 }, { ...base, y: .325, seat: 1 });
        const crowd = createCrowd(dummy, { net, count: 10, city: { climate } });
        const visitors = crowd.peds.filter(p => !p.stroller).slice(0, 2);
        for (const p of crowd.peds) crowd.cancelRoute!(p.id);
        for (const p of crowd.peds) if (!visitors.includes(p)) {
            p.day!.bus = -10; p.state = 'inside'; p.visible = false;
        }
        for (const [i, p] of visitors.entries()) {
            const node = i ? 13 : 9;
            p.day!.routine = 'visit'; p.day!.door = undefined; p.day!.gear = undefined; p.day!.queue = undefined;
            Object.assign(p, { x: net.nodes[node].x, y: 0, heading: 0, path: [node], edges: [], i: 0, u: 0, ox: 0, oy: 0,
                goal: null, visible: true, state: 'dwell', speed: 0, timer: 0 });
        }
        let seated: Pedestrian[] = [];
        for (let i = 0; i < 4500 && seated.length < 2; i++) {
            crowd.update(dt);
            seated = crowd.peds.filter(p => p.pose === 'sit' && p.goal?.kind === 'bench');
        }
        expect(seated).toHaveLength(2);
        expect(Math.hypot(seated[0].x - seated[1].x, seated[0].y - seated[1].y)).toBeCloseTo(.65, 2);
        crowd.cancelRoute!(seated[0].id);
        expect(seated[0].goal).toBeNull();
    });

    it('turns towards a doorway before walking the last steps, even when it is behind the resident', () => {
        const net = fixtureNet();
        const home = { kind: 'home', node: 10, x: 40, y: 0, owner: 53, door: doorAccess({ x: 40, y: 0 }, 0) } as const;
        const crowd = createCrowd(dummy, { net, count: 10, city: { climate } });
        const resident = crowd.peds.find(p => p.profile === 'Adult' && !p.stroller && !p.day?.gear)!;
        crowd.peds.splice(0, crowd.peds.length, resident);
        Object.assign(resident, { x: home.x, y: home.y, heading: 0, visible: true, speed: 0,
            path: [home.node], edges: [], i: 0, u: 0, ox: 0, oy: 0, state: 'dwell', goal: home });
        expect(crowd.city!.arrive(resident, home)).toBe(true);

        let walkingFrames = 0;
        for (let frame = 0; frame < 60 && resident.visible; frame++) {
            const { x, y, heading } = resident;
            crowd.update(dt);
            const change = resident.heading - heading;
            expect(Math.abs(Math.atan2(Math.sin(change), Math.cos(change)))).toBeLessThanOrEqual(5 * dt + 1e-8);
            if (!resident.visible) break;
            const dx = resident.x - x, dy = resident.y - y, moved = Math.hypot(dx, dy);
            if (moved > 1e-6) {
                expect(dx * Math.cos(resident.heading) + dy * Math.sin(resident.heading)).toBeCloseTo(moved, 6);
                walkingFrames++;
            }
        }
        expect(walkingFrames).toBeGreaterThan(0);
        expect(resident.state).toBe('inside');
    });

    it('latches the school departure window and takes the same pupil home after a clock jump', () => {
        const net = fixtureNet();
        const home = { kind: 'home', node: 10, x: 40, y: 0, owner: 53, door: doorAccess({ x: 40, y: 0 }, Math.PI) } as const;
        const school = { kind: 'school', node: 12, x: 48, y: 0, owner: 54, door: doorAccess({ x: 48, y: 0 }, Math.PI) } as const;
        net.pois.push(home, school);
        let now: CityClimate = { ...climate(), mode: 'clock', hour: 7.15 };
        const crowd = createCrowd(dummy, { net, count: 14, city: { climate: () => now } });
        const pupil = crowd.peds.find(p => p.day?.routine === 'school')!;
        expect(pupil).toBeDefined();
        expect(pupil.day!.home).toBe(home);
        expect(pupil.day!.venue).toBe(school);
        // Start at the actual home approach and let crowd ticks move through the portal.
        crowd.peds.splice(0, crowd.peds.length, pupil);
        Object.assign(pupil, { x: home.x, y: home.y, path: [home.node], edges: [], i: 0, u: 0, ox: 0, oy: 0, goal: home, state: 'dwell' });
        crowd.city!.arrive(pupil, home);
        for (let i = 0; i < 750; i++) crowd.update(dt);
        expect(pupil.visible).toBe(false);
        now = { ...now, hour: 7.5 };
        crowd.update(dt);
        now = { ...now, hour: 13 };
        let visitedSchool = false, backHome = false;
        for (let i = 0; i < 2800 && !backHome; i++) {
            crowd.update(dt);
            if (!pupil.visible && pupil.goal === school) visitedSchool = true;
            if (visitedSchool && !pupil.visible && pupil.goal === home) backHome = true;
        }
        expect(visitedSchool).toBe(true);
        expect(backHome).toBe(true);
    });

    it.each(['shop', 'gas'] as const)('reaches the assigned %s entrance and carries purchases back home', kind => {
        const net = fixtureNet();
        const home = { kind: 'home', node: 10, x: 40, y: 0, owner: 90, door: doorAccess({ x: 40, y: 0 }, Math.PI) } as const;
        const market = { kind, node: 12, x: 48, y: 0, owner: 91, door: doorAccess({ x: 48, y: 0 }, Math.PI) } as const;
        net.pois.push(home, market);
        const crowd = createCrowd(dummy, { net, count: 10, city: { climate } });
        const shopper = crowd.peds.find(p => p.profile === 'Adult' && !p.stroller)!;
        crowd.peds.splice(0, crowd.peds.length, shopper);
        const day = shopper.day!;
        Object.assign(day, { routine: kind, home, venue: market, leg: 'home', door: undefined, gear: undefined, gearPose: undefined });
        Object.assign(shopper, { x: home.x, y: home.y, path: [home.node], edges: [], i: 0, u: 0, ox: 0, oy: 0,
            goal: home, state: 'dwell', speed: 0, timer: 0 });
        crowd.city!.arrive(shopper, home);
        let bag = false, delivered = false;
        for (let i = 0; i < 3300 && !delivered; i++) {
            crowd.update(dt);
            if (shopper.visible && shopper.goal === home && day.bag) bag = true;
            if (bag && shopper.goal === home && !shopper.visible) delivered = true;
        }
        expect(bag).toBe(true);
        expect(delivered).toBe(true);
    });

    it('loads a stopped bus through its assigned door, unloads first and frees cancelled queue slots', () => {
        const stops = [0, 1, 2].map(id => ({ id, node: id, x: id * 25, y: 0, platform: { x: id * 25, y: 2 } }));
        const transit = new Transit(stops), bus = transit.addBus(7, 1);
        const events: string[] = [];
        const enqueue = (id: number, from: number, to: number) => transit.join(from, {
            id, to, ready: () => true, board: () => events.push('board' + id), leave: () => events.push('leave' + id),
        });
        expect(enqueue(1, 0, 1)).toBe(true);
        expect(enqueue(1, 0, 2)).toBe(false);
        expect(transit.visit(7, 0, { x: 0, y: 0, heading: 0 }, .2)).toBe(false);
        for (let i = 0; i < 40; i++) transit.dwell(7, .1);
        expect(bus.passengers.size).toBe(0);
        expect(transit.visit(7, 0, { x: 0, y: 0, heading: 0 }, 0)).toBe(true);
        for (let i = 0; i < 40; i++) transit.dwell(7, .1);
        expect(events).toEqual(['board1']);
        expect(bus.passengers.size).toBe(1);
        transit.depart(7);
        expect(enqueue(1, 1, 2)).toBe(false);
        expect(enqueue(5, 1, 2)).toBe(true);
        expect(enqueue(2, 1, 2)).toBe(true);
        transit.cancel(5);
        expect(transit.position(2)).toBe(0);
        transit.visit(7, 1, { x: 25, y: 0, heading: 0 }, 0);
        for (let i = 0; i < 40; i++) transit.dwell(7, .1);
        expect(events).toEqual(['board1', 'leave1', 'board2']);
        expect([...bus.passengers.keys()]).toEqual([2]);
    });

    it('connects a real lane network bus to two platforms and stops at both doors', () => {
        const stops = [-70, 70].map((x, id) => ({ id, node: id, x, y: -4.2, platform: { x, y: -4.7 } }));
        const traffic = createTraffic([{ id: 'main', kind: 'road', width: 8,
            points: [{ x: -370, y: 0 }, { x: 370, y: 0 }] }], { seed: 52, transitStops: stops });
        expect(traffic.transit).toBeDefined();
        const bus = [...traffic.transit!.buses.values()][0], visited = new Set<number>();
        for (let i = 0; i < 4200 && visited.size < 2; i++) {
            traffic.update(.1);
            if (bus.open && bus.stop !== null) {
                visited.add(bus.stop);
                expect(traffic.agents[bus.id].speed).toBeLessThan(.1);
                expect(Math.abs(bus.door!.x - stops[bus.stop].x)).toBeLessThan(.12);
            }
        }
        expect(visited.size).toBe(2);
    });

    it('moves a queued resident through the vehicle door into the manifest and back out at their stop', () => {
        const net = fixtureNet();
        const start = { kind: 'stop', stop: 0, node: 1, x: 4, y: 0, curb: { x: 4, y: -1 } } as const;
        const end = { kind: 'stop', stop: 1, node: 4, x: 16, y: 0, curb: { x: 16, y: -1 } } as const;
        net.pois.push(start, end);
        const transit = new Transit(transitStopsOf(net)), bus = transit.addBus(9);
        const crowd = createCrowd(dummy, { net, count: 8, city: { climate, transit } });
        const passenger = crowd.peds.find(p => p.profile === 'Adult' && !p.stroller)!;
        const city = crowd.city!;
        Object.assign(passenger, { x: start.x, y: start.y, path: [start.node], edges: [], i: 0, u: 0, goal: start, state: 'dwell', timer: 0 });
        passenger.day!.routine = 'bus';
        expect(city.arrive(passenger, start)).toBe(true);
        const board = { x: 4.05, y: -.9, heading: 0 }, alight = { x: 16.05, y: -.9, heading: 0 };
        for (let i = 0; i < 60; i++) { city.local(passenger, dt); transit.dwell(9, dt); }
        expect(passenger.visible).toBe(true);
        expect(bus.passengers.size).toBe(0);
        transit.visit(9, 0, board, 0);
        for (let i = 0; i < 180; i++) { city.local(passenger, dt); transit.dwell(9, dt); }
        expect(passenger.visible).toBe(false);
        expect(passenger.day!.bus).toBe(9);
        expect([...bus.passengers.keys()]).toEqual([passenger.id]);
        transit.depart(9);
        transit.visit(9, 1, alight, 0);
        for (let i = 0; i < 180; i++) { city.local(passenger, dt); transit.dwell(9, dt); }
        expect(passenger.visible).toBe(true);
        expect(passenger.day!.bus).toBeUndefined();
        expect(passenger.path).toEqual([end.node]);
        expect(bus.passengers.size).toBe(0);
    });

    it('keeps the crossing occupied by a cohort until its last person and equipment have cleared', () => {
        const net = fixtureNet();
        net.crossings.push({ id: 0, roadId: 'road', width: 2, nodes: [0, 1], stripes: [], a: { x: 0, y: 0 }, b: { x: 4, y: 0 } });
        net.nodes[0].adj[0].crossing = 0;
        const crowd = createCrowd(dummy, { net, count: 6, city: { climate } }), [a, b] = crowd.peds;
        const city = crowd.city!;
        a.day!.party = b.day!.party = { members: [a, b] };
        for (const p of [a, b]) Object.assign(p, { x: -.3, y: 0, path: [0, 1], edges: [net.nodes[0].adj[0]], i: 0, visible: true });
        city.admit(a, 0);
        expect(b.permit).toBe(0);
        a.x = 2; a.onCrossing = true;
        expect(crowd.onRoad()).toContainEqual({ x: 2, y: 0 });
        a.onCrossing = false; a.i = 1; a.x = 5;
        expect(crowd.onRoad()).toContainEqual({ x: 2, y: 0 });
        b.onCrossing = true; b.x = 3;
        b.day!.gear = 'DogSmall'; b.day!.gearPose = { x: 3, y: -.3, heading: 0, distance: 3 };
        crowd.onRoad();
        b.onCrossing = false; b.i = 1; b.x = 5;
        expect(crowd.onRoad()).toContainEqual({ x: 2, y: 0 });
        b.day!.gearPose.x = 5;
        expect(crowd.onRoad()).toEqual([]);
    });

    it('renders a dog with a bounded leash and reduces the equipment mesh count at distance', () => {
        const net = fixtureNet(), crowd = createCrowd(dummy, { net, count: 6, city: { climate } });
        const p = crowd.peds[0], model = createPerson('civilian', 3, { scale: 1 }), gear = new MobileEquipment('DogSmall');
        p.day!.gear = 'DogSmall'; p.day!.gearPose = { x: .42, y: -.54, heading: 0, distance: 2.2 };
        p.pace = 1.4;
        gear.update(model, p, ground, 0);
        const line = gear.root.children.find(child => child instanceof THREE.Line) as THREE.Line;
        const attr = line.geometry.getAttribute('position');
        let length = 0;
        for (let i = 1; i < attr.count; i++) length += new THREE.Vector3().fromBufferAttribute(attr, i)
            .distanceTo(new THREE.Vector3().fromBufferAttribute(attr, i - 1));
        expect(length).toBeLessThanOrEqual(1.23);
        expect(leashSag(1.2, 1.2)).toBe(0);
        gear.update(model, p, ground, 3);
        expect(line.visible).toBe(false);
        expect(gear.root.children.filter(child => child.visible)).toHaveLength(1);
        gear.dispose();
    });

    it('changes seasonal meshes and opens an umbrella without respawning a resident', () => {
        const net = fixtureNet();
        let now = climate();
        const crowd = createCrowd(dummy, { net, count: 12, city: { climate: () => now } });
        const resident = crowd.peds.find(p => p.profile === 'Adult' && !p.stroller && !p.accessory && !p.day?.gear)!;
        expect(resident).toBeDefined();
        resident.day!.umbrella = true;
        const view = createCrowdView(crowd, ground);
        const person = view.group.children.filter(child => child.userData.person)[resident.id].userData.personRef;
        const outfit = person.outfit, original = person.root;
        now = { ...now, season: 'winter', weather: 'rain' };
        crowd.city!.begin(dt);
        view.update(dt);
        expect(person.outfit).not.toBe(outfit);
        expect(person.root).toBe(original);
        expect(view.group.children.some(child => child.name === 'Umbrella' && child.visible)).toBe(true);
        now = { ...now, weather: 'clear' };
        crowd.city!.begin(dt); view.update(dt);
        expect(view.group.children.every(child => child.name !== 'Umbrella' || !child.visible)).toBe(true);
        view.dispose();
    });

    it.each([7, 20261009])('keeps the city reproducible through clock jumps and camera sleep on seed %i', seed => {
        const layout = generateTrainingLayout({ profile: 'city', seed });
        const net = buildWalkNet(layout, {}), geometry = roadGeometry(analyzeRoads(layout.paths));
        const run = () => {
            let state = { ...climate(), hour: 7.45, mode: 'clock' as const };
            const traffic = createTraffic(layout.paths, { seed }), vehicles: Vehicle[] = [];
            const crowd = createCrowd(layout, { net, count: 46, seed, signals: traffic.signals, city: { climate: () => state } });
            const focus = { x: crowd.peds[0].x, y: crowd.peds[0].y };
            const initial = crowd.peds.map(p => p.day?.gear);
            let outside = 0, overlap = 0, wake = 0, entries = 0;
            const outsideSamples: Array<unknown> = [];
            for (let i = 0; i < 2400; i++) {
                if (i === 110) state = { ...state, hour: 14.2, season: 'autumn', weather: 'rain' };
                const sleeping = i >= 480 && i < 720;
                vehicles.length = 0;
                for (const a of traffic.agents) vehicles.push({ x: a.x, y: a.y, speed: a.speed, heading: a.heading, length: a.length, width: a.modelWidth });
                const before = i === 720 ? crowd.peds.map(p => ({ x: p.x, y: p.y, asleep: p.asleep })) : [];
                crowd.update(dt, vehicles, sleeping ? { x: 1200, y: 1200 } : i < 720 ? focus : null);
                traffic.update(dt, [], crowd.onRoad());
                if (i === 720) for (const [k, p] of crowd.peds.entries()) if (before[k].asleep && p.visible && !p.asleep)
                    wake = Math.max(wake, Math.hypot(p.x - before[k].x, p.y - before[k].y));
                if (i % 9) continue;
                for (const p of crowd.peds) {
                    if (!p.visible) continue;
                    if (p.onCrossing) entries++;
                    if (!p.onCrossing && geometry.carriagewayAt(p) !== undefined &&
                        [[-.25, 0], [.25, 0], [0, -.25], [0, .25]].every(([x, y]) =>
                            geometry.carriagewayAt({ x: p.x + x, y: p.y + y }) !== undefined)) {
                        outside++;
                        if (outsideSamples.length < 4) outsideSamples.push({ i, id: p.id, x: p.x, y: p.y, state: p.state,
                            kind: p.goal?.kind, routine: p.day?.routine, next: p.edges[p.i]?.crossing,
                            u: p.u, offset: [p.ox, p.oy], permit: p.permit, gear: p.day?.gear });
                    }
                    for (const v of vehicles) {
                        const dx = p.x - v.x, dy = p.y - v.y;
                        if (Math.abs(dx) > 7 || Math.abs(dy) > 7) continue;
                        const c = Math.cos(v.heading), s = Math.sin(v.heading);
                        if (Math.abs(dx * c + dy * s) < v.length! / 2 && Math.abs(-dx * s + dy * c) < v.width! / 2) overlap++;
                    }
                }
            }
            expect(crowd.peds.map(p => p.day?.gear)).toEqual(initial);
            return { outside, outsideSamples, overlap, wake, entries, signature: crowd.peds.map(p => [p.x, p.y, p.visible, p.permit, p.day?.leg]) };
        };
        const first = run();
        expect(first.outsideSamples).toEqual([]);
        expect(first.overlap).toBe(0);
        expect(first.wake).toBeLessThan(.14);
        expect(first.entries).toBeGreaterThan(0);
        expect(run()).toEqual(first);
    }, 300000);

    it('updates 100 residents with city routines and equipment within the M7 budget', () => {
        const layout = generateTrainingLayout({ profile: 'city', seed: 20261009 });
        const net = buildWalkNet(layout, {}), traffic = createTraffic(layout.paths, { seed: layout.seed, transitStops: transitStopsOf(net) });
        const kinds = ['home', 'school', 'shop', 'gas'] as const;
        expect(kinds.filter(kind => net.pois.some(p => p.kind === kind && p.door && p.owner !== undefined))).toEqual(kinds);
        expect(traffic.transit?.stops.size ?? 0).toBeGreaterThanOrEqual(2);
        const crowd = createCrowd(layout, { net, count: 100, signals: traffic.signals, city: { climate, transit: traffic.transit } });
        const vehicles = traffic.agents.map(a => ({ x: a.x, y: a.y, heading: a.heading, speed: a.speed, length: a.length, width: a.modelWidth }));
        const view = createCrowdView(crowd, ground);
        const focus = { x: crowd.peds[0].x, y: crowd.peds[0].y };
        const tick = () => { crowd.update(1 / 60, vehicles, focus); view.update(1 / 60, focus); };
        for (let i = 0; i < 600; i++) tick();
        const frames = 500, samples = [];
        for (let rep = 0; rep < 5; rep++) {
            const start = performance.now();
            for (let i = 0; i < frames; i++) tick();
            samples.push((performance.now() - start) / frames * 100 / crowd.peds.length);
        }
        const median = samples.sort((a, b) => a - b)[2];
        console.log(`M7 city v2 · ${median.toFixed(3)} ms wall per 100 residents at focused LOD`);
        view.dispose();
        expect(median).toBeLessThan(process.env.CI ? 2 : 1);
    }, 300000);
});
