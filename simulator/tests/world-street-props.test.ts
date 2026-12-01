import * as THREE from 'three';
import { createLandscapeAsset } from '../public/modules/environment/training/landscape-assets.js';
import { setRepairTruckOutriggers, streetKit } from '../public/modules/environment/obstacles/street-ru.js';
import { createRoadMarks } from '../public/modules/world/road-marks.js';
import { createTraffic } from '../public/modules/world/traffic.js';
import { generateTrainingLayout } from '../public/modules/environment/training/layout.js';
import { GREEN_S, YELLOW_S, stateAt } from '../public/modules/world/signals.js';
import { roadSurfaceOf } from '../public/modules/world/roads.js';
import { buildWalkNet } from '../public/modules/world/walknet.js';
import { distanceToSegment } from '../public/modules/environment/training/geography.js';
import type { WorldPath } from '../public/modules/environment/training/world-plan.js';
import { planWorldDetails } from '../public/modules/environment/training/world-details.js';
import { createDecalPlan } from '../public/modules/environment/training/decal-plan.js';
import { terrainSurface } from '../public/modules/environment/training/terrain-mesh.js';

const size = (name: Parameters<typeof createLandscapeAsset>[0]) => new THREE.Box3().setFromObject(createLandscapeAsset(name)).getSize(new THREE.Vector3());

describe('street props have a real-world size', () => {
    it('uses the 8.49 m lamp with its lens in front of the pole', () => {
        const lamp = createLandscapeAsset('StreetLamp');
        const bounds = new THREE.Box3().setFromObject(lamp);
        expect(bounds.max.z).toBeCloseTo(8.49);
        expect(bounds.min.y).toBeCloseTo(-1.74);
        expect(lamp.children.some(node => node instanceof THREE.Mesh && node.material.name === 'LampLens')).toBe(true);
    });
    it('puts batched lamp lenses over the carriageway from both kerbs', () => {
        const layout = generateTrainingLayout({ profile: 'markers', size: 240 });
        layout.objects = [];
        layout.paths = [{ id: 'straight', label: 'Straight', kind: 'road', width: 6, points: [{ x: 25, y: 25 }, { x: 105, y: 25 }] }];
        const detail = new THREE.Group();
        const plan = createDecalPlan(layout, terrainSurface(new THREE.Mesh(new THREE.PlaneGeometry(240, 240))));
        planWorldDetails(detail, layout, plan);
        plan.finish(); plan.render();
        const lenses = detail.getObjectsByProperty('isMesh', true).find((node): node is THREE.Mesh =>
            node instanceof THREE.Mesh && [node.material].flat().some(material => material.name === 'LampLens'))!;
        const positions = lenses.geometry.getAttribute('position');
        const sides = new Set<number>();
        for (let i = 0; i < positions.count; i++) {
            const offset = positions.getY(i) - 25;
            sides.add(Math.sign(offset));
            expect(Math.abs(offset)).toBeLessThan(layout.paths[0].width / 2);
        }
        expect(sides).toEqual(new Set([-1, 1]));
    });
    it('a bus stop shelter is 2 to 3.5 m tall and a bench about half a metre to a metre', () => {
        const s = size('BusStop').z, b = size('Bench').z;
        expect(s).toBeGreaterThanOrEqual(2); expect(s).toBeLessThanOrEqual(3.5);
        expect(b).toBeGreaterThanOrEqual(.5); expect(b).toBeLessThanOrEqual(1.1);
    });
    it('uses a separate 2.7 m kerbside sign facing the approaching lane', () => {
        const sign = createLandscapeAsset('BusStop').getObjectByName('SignBusStop')!;
        const bounds = new THREE.Box3().setFromObject(sign);
        expect(bounds.max.z).toBeCloseTo(2.7);
        expect(bounds.min.z).toBeCloseTo(0);
        expect(sign.position.y).toBeLessThan(-1.025);
        expect(new THREE.Vector3(0, -1, 0).applyQuaternion(sign.quaternion).x).toBeCloseTo(1);
    });
    it('moves both repair truck outriggers out and down to the work pose, then retracts them', () => {
        const truck = createLandscapeAsset('RepairTruck');
        const legs = ['R', 'L'].map(side => truck.getObjectByName(`RepairTruck_Outrigger_${side}`)!);
        const stowed = legs.map(node => node.position.clone());
        setRepairTruckOutriggers(truck, true);
        setRepairTruckOutriggers(truck, true);
        legs.forEach((node, i) => {
            const delta = node.position.clone().sub(stowed[i]);
            expect(delta.x).toBeCloseTo(0);
            expect(delta.y).toBeCloseTo(i === 0 ? -.76 : .76);
            expect(delta.z).toBeCloseTo(-.31);
            const bounds = new THREE.Box3().setFromObject(node);
            expect(bounds.min.z).toBeCloseTo(0);
            expect(i === 0 ? bounds.min.y : bounds.max.y).toBeCloseTo(i === 0 ? -2 : 2);
        });
        setRepairTruckOutriggers(truck, false);
        expect(legs.map(node => node.position)).toEqual(stowed);
    });
});

describe('junction markings and signs', () => {
    const layout = generateTrainingLayout({ profile: 'markers', size: 240 });
    const path = (id: string, kind: WorldPath['kind'], width: number, ...pts: Array<[number, number]>): WorldPath =>
        ({ id, kind, label: id, width, points: pts.map(([x, y]) => ({ x, y })) });
    layout.paths = [
        path('a', 'road', 6, [-110, 0], [110, 0]), path('b', 'road', 6, [0, -110], [0, 110]),
        path('sidewalk', 'footpath', 2, [-20, -6], [-20, 6])
    ];
    const traffic = createTraffic(layout.paths, { seed: 3 });
    const heads = traffic.signals.heads, net = buildWalkNet(layout);
    const surface = roadSurfaceOf(layout.paths, layout.bridges);

    it('draws the pedestrian and zebra on a white triangle inside the blue sign face', () => {
        const marks = createRoadMarks(heads, net.crossings, () => 0, surface);
        const signs = marks.group.children.find(c => c.name.startsWith('Знаки')) as THREE.InstancedMesh;
        const face = new THREE.Mesh(signs.geometry, signs.material);
        const colors = signs.geometry.getAttribute('color');
        const read = (x: number, y: number) => {
            const ray = new THREE.Raycaster(new THREE.Vector3(-1, -x, 2.4 + y), new THREE.Vector3(1, 0, 0));
            const hit = ray.intersectObject(face)[0];
            expect(hit).toBeDefined();
            const vertex = hit.face!.a;
            return new THREE.Color(colors.getX(vertex), colors.getY(vertex), colors.getZ(vertex)).getHex();
        };
        const hex = (name: 'sign_blue' | 'sign_white' | 'ink') => new THREE.Color().fromArray(streetKit.materials[name].color).getHex();
        expect(read(-.2, .18)).toBe(hex('sign_blue'));
        expect(read(0, .19)).toBe(hex('sign_white'));
        expect(read(.008, .122)).toBe(hex('ink'));
        expect(read(-.02, .045)).toBe(hex('ink'));
        expect(read(.06, -.17)).toBe(hex('ink'));
        marks.dispose();
    });

    it('draws a stop line per approach and one stripe pattern on each walkable crossing', () => {
        const marks = createRoadMarks(heads, net.crossings, () => 0, surface);
        expect(marks.stopLines).toBe(heads.length);
        expect(net.crossings).toHaveLength(1);
        expect(marks.zebraStripes).toBe(net.crossings[0].stripes.length);
        expect(marks.zebraStripes).toBeGreaterThanOrEqual(heads.length);
        const paint = marks.group.children[0] as THREE.InstancedMesh, m = new THREE.Matrix4(), p = new THREE.Vector3();
        expect(paint.count).toBe(marks.stopLines + marks.zebraStripes);
        const seen = new Set<string>();
        for (let i = marks.stopLines; i < paint.count; i++) {
            paint.getMatrixAt(i, m); p.setFromMatrixPosition(m);
            expect(net.nodes.some(a => a.adj.some(e => e.crossing === 0 && distanceToSegment(p, a, net.nodes[e.to]) < 1e-5))).toBe(true);
            seen.add(`${p.x},${p.y}`);
        }
        expect(seen.size).toBe(marks.zebraStripes);
        // Every instance lies a hair above the road (flat paint) and within the junction mouth region.
        for (let i = 0; i < paint.count; i++) { paint.getMatrixAt(i, m); p.setFromMatrixPosition(m); expect(p.z).toBeGreaterThan(.03); expect(p.z).toBeLessThan(.1); }
        marks.dispose();
    });

    it('stands each sign at a height of about 2.5 m on the kerb side of its approach, plate turned to the cars', () => {
        const marks = createRoadMarks(heads, net.crossings, () => 1, surface);
        const signs = marks.group.children.find(c => c.name.startsWith('Знаки')) as THREE.InstancedMesh;
        expect(signs.count).toBe(1);
        expect(signs.count).toBe(marks.signs);
        signs.geometry.computeBoundingBox();
        const h = signs.geometry.boundingBox!.max.z;
        expect(h).toBeGreaterThanOrEqual(2.3); expect(h).toBeLessThanOrEqual(3);
        const plate = new THREE.Vector3();
        const m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
        // The face with the pictogram looks to -X in the sign's own frame: opposite to the direction of travel.
        signs.getMatrixAt(0, m); m.decompose(p, q, s);
        plate.set(-1, 0, 0).applyQuaternion(q);
        const crossing = net.crossings[0];
        const head = heads.find(hd => hd.approachId === crossing.approachId)!;
        expect(p.x).toBeCloseTo(crossing.sign!.x, 5);
        expect(p.y).toBeCloseTo(crossing.sign!.y, 5);
        expect(plate.x * Math.cos(head.heading) + plate.y * Math.sin(head.heading)).toBeLessThan(-.99);
        expect(p.z).toBeCloseTo(1, 6);
        marks.dispose();
    });
});

describe('traffic light phases', () => {
    it('follows green, yellow, red, and the crossing group is red while the other is green or yellow', () => {
        const order: string[] = [];
        for (let t = 0; t < 76; t += .5) {
            const a = stateAt(t, 0, 2), b = stateAt(t, 1, 2);
            expect(a === 'green' || a === 'yellow' ? b : 'red').toBe('red');
            expect(b === 'green' || b === 'yellow' ? a : 'red').toBe('red');
            if (order[order.length - 1] !== a) order.push(a);
        }
        expect(order.slice(0, 4)).toEqual(['green', 'yellow', 'red', 'green']);
        expect(GREEN_S).toBeGreaterThan(YELLOW_S);
    });

    it('stands every head on the right-hand kerb beside its lane, outside the carriageway', () => {
        const layout = generateTrainingLayout({ profile: 'city', seed: 20261009 });
        const traffic = createTraffic(layout.paths.filter(p => p.kind === 'road'), { seed: layout.seed });
        expect(traffic.signals.heads.length).toBeGreaterThan(20);
        for (const head of traffic.signals.heads) {
            const road = layout.paths.find(p => p.id === head.roadId)!;
            // Right of the direction of travel: cross product of the heading with (head - stop) is negative.
            const dx = head.x - head.stop.x, dy = head.y - head.stop.y;
            expect(Math.cos(head.heading) * dy - Math.sin(head.heading) * dx).toBeLessThan(0);
            expect(Math.hypot(dx, dy)).toBeGreaterThan(road.width / 4 - .01);
        }
    });
});
