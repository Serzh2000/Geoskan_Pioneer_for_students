import * as THREE from 'three';
import { DEFAULT_ATMOSPHERE, type AtmosphereState } from '../public/modules/world/atmosphere-model.js';
import { createTrafficOnRoadPlan } from '../public/modules/world/traffic.js';
import { createStreetTraffic, trafficAtHour } from '../public/modules/environment/kudrovo/traffic.js';
import { trafficRoads } from '../public/modules/environment/kudrovo/traffic-roads.js';
import type { Road } from '../public/modules/environment/kudrovo/plan.js';
import type { XY } from '../public/modules/environment/kudrovo/spatial.js';

const street = (id: string, ...points: XY[]): Road => ({ id, kind: 'residential', carTraffic: true, path: false, width: 7, lines: [points] });
const rows = Array.from({ length: 14 }, (_, i) => street('street-' + i, [-170, i * 10 - 65], [170, i * 10 - 65]));

test('only mapped shared nodes connect public ground streets', () => {
    const east = street('e', [-80, 0], [0, 0], [80, 0]);
    const north = street('n', [0, 0], [0, 80]);
    const parallel = street('p', [-80, 8], [80, 8]);
    const skipped = [{ carTraffic: undefined }, { path: true }, { layer: -1 }, { covered: true }, { bridge: true }, { width: 4.5 }, { surfaceLines: east.lines }];
    const plan = trafficRoads([east, north, parallel, ...skipped.map(flags => ({ ...east, ...flags }))]);
    expect(plan.roads).toHaveLength(4);
    expect(plan.junctions.map(n => [n.x, n.y, n.degree])).toEqual([[0, 0, 3]]);
});

test('vehicles occupy right-hand lanes and keep distinct continuous motion; inactive cars release lane occupancy', () => {
    const traffic = createTrafficOnRoadPlan(trafficRoads([street('road', [-800, 0], [800, 0])]), { count: 10, seed: 1, passengerOnly: true });
    expect(traffic.agents.length).toBeGreaterThan(5);
    for (const car of traffic.agents) expect(car.y * Math.cos(car.heading)).toBeLessThan(0);
    const car = traffic.agents[2];
    expect(traffic.setActive(car, false)).toBe(true);
    expect(car.seg.occ).not.toContain(car);
    expect(traffic.setActive(car, true)).toBe(true);
    expect(car.seg.occ.filter(other => other === car)).toHaveLength(1);
    for (let frame = 0; frame < 180; frame++) {
        const x = car.x, speed = car.speed;
        traffic.update(1 / 60);
        expect(Math.abs(car.x - x)).toBeLessThan(.24);
        expect(Math.abs(car.speed - speed)).toBeLessThan(.08);
    }
    expect(new Set(traffic.agents.map(other => Math.round(other.speed * 10))).size).toBeGreaterThan(2);
});

test('density changes outside the view and instanced geometry obeys each tier budget', () => {
    const root = new THREE.Group(), eye = new THREE.Vector3(0, 0, 3);
    const climate: AtmosphereState = { ...DEFAULT_ATMOSPHERE, mode: 'clock', hour: 12 };
    const traffic = createStreetTraffic(root, rows, () => climate);
    traffic.render(eye);
    const stats = root.userData.streetTraffic;
    expect(stats.active).toBe(stats.fleet);
    expect(stats.visible).toBe(12);
    expect(stats.draws).toBeLessThanOrEqual(8);
    expect(stats.triangles).toBeLessThanOrEqual(12 * 900);
    expect(stats.movingNearby).toBe(stats.visible);
    const group = root.getObjectByName('Дорожное движение')!;
    const first = group.children.find(child => child.visible) as THREE.InstancedMesh;
    const initial = first.instanceMatrix.array.slice();
    traffic.render(eye);
    expect(first.instanceMatrix.array).toEqual(initial);
    traffic.step(.05, [eye]);
    traffic.render(eye);
    expect(first.instanceMatrix.array).not.toEqual(initial);
    climate.hour = 0;
    traffic.step(.05, [eye]);
    traffic.render(eye, 4);
    expect(stats.visible).toBe(6);
    expect(stats.active).toBe(stats.fleet);
    traffic.step(.1, []);
    traffic.render(eye.set(0, 0, 500));
    expect(stats.draws).toBe(0);
    expect(stats.active).toBe(Math.round(stats.fleet * trafficAtHour(0)));
    expect(trafficAtHour(24)).toBeCloseTo(trafficAtHour(0), 12);
    expect(trafficAtHour(13)).toBeGreaterThan(trafficAtHour(19));
});
