import * as THREE from 'three';
import { createPerson, placePerson, poseNow, type Person } from '../public/modules/world/actors.js';
import { PersonAccessory, strollerAhead, strollerHitsCircle } from '../public/modules/world/person-accessories.js';
import { STRIDES } from '../public/modules/world/person-gait.js';
import { peopleGrips, type BodyProfile } from '../public/modules/world/person-model.js';
import { createCrowd, createCrowdView } from '../public/modules/world/pedestrians.js';
import { pedestrianSolid } from '../public/modules/world/runtime.js';
import { strollerHitsSolid, strollerSweep } from '../public/modules/world/stroller-path.js';
import type { TrainingLayout } from '../public/modules/environment/training/layout.js';
import { quad } from '../public/modules/environment/training/decal-geometry.js';
import type { WalkNet } from '../public/modules/world/walknet.js';

const ground = () => 0;
const bounds = (object: THREE.Object3D) => {
    object.updateWorldMatrix(true, true);
    return new THREE.Box3().setFromObject(object, true);
};
const palm = (person: Person, i: number) => person.elbows[i].localToWorld(
    new THREE.Vector3().fromArray(peopleGrips[person.outfit!][i === 0 ? 'R' : 'L'].position).multiplyScalar(person.scale),
);

describe('Astra stage 1', () => {
    it.each([['Adult', 1.75], ['Child', 1.15], ['Elder', 1.66]] as const)('%s has the authored height, stance and joint sides', (profile: BodyProfile, height: number) => {
        for (const seed of [3, 4, 5, 6]) {
            const person = createPerson('civilian', seed, { profile, scale: 1 });
            expect(bounds(person.root).max.z).toBeCloseTo(height, 4);
            expect(bounds(person.root).min.z).toBeCloseTo(0, 4);
            expect(person.legs[0].position.y).toBeLessThan(0);
            expect(person.legs[1].position.y).toBeGreaterThan(0);
            expect(person.head.parent).toBe(person.upper);
            expect(person.head.children[0].name).toBe('head');
            for (const fps of [30, 60]) {
                const dt = 1 / fps;
                const pace = STRIDES[person.stride].speed;
                let previousX = 0, previousSide = -1, drift = 0, samples = 0;
                for (let i = 0; i < fps; i++) {
                    placePerson(person, person.root.position.x + pace * dt, 0, 0, 0);
                    poseNow(person, 'walk', dt);
                    const sole = Math.min(...person.ankles.map(ankle => bounds(ankle).min.z));
                    expect(Math.abs(sole)).toBeLessThan(.008);
                    const side = (person.phase / Math.PI + .5) % 2 < 1 ? 0 : 1;
                    const x = person.ankles[side].getWorldPosition(new THREE.Vector3()).x;
                    if (side === previousSide && i > fps / 2) {
                        drift += Math.abs(x - previousX);
                        samples++;
                    }
                    previousX = x; previousSide = side;
                }
                expect(samples).toBeGreaterThan(5);
                expect(drift / (samples * dt * pace)).toBeLessThan(.12);
                const phase = person.phase;
                placePerson(person, person.root.position.x + pace * dt, 0, 0, 0);
                poseNow(person, 'walk', dt);
                expect(person.phase - phase).toBeCloseTo(Math.PI * pace * dt / person.strideLength, 8);
            }
            for (let i = 0; i < 120; i++) poseNow(person, 'sit', 1 / 60, 1, .489);
            expect(person.legs[0].position.z + person.body.position.z - person.size.seatOffset).toBeCloseTo(.489, 3);
        }
    });

    it('gives the child a collision volume the size of the child', () => {
        const child = createPerson('civilian', 11, { profile: 'Child', scale: 1 });
        const solid = pedestrianSolid({ x: 2, y: 3, heading: 0, size: child.size }, .25);
        expect(solid).toMatchObject({ x: 2, y: 3, z0: .25, z1: 1.40, round: true });
        expect(solid.halfLength).toBeCloseTo(.165);
        expect(solid.halfWidth).toBe(solid.halfLength);
    });

    it.each([30, 60])('holds both stroller grips within 20 mm and stops the wheels at %i FPS', fps => {
        const dt = 1 / fps;
        const person = createPerson('civilian', 11, { stride: 'stroller', scale: 1 });
        const cart = new PersonAccessory('Stroller');
        let x = 0, y = 0;
        for (let i = 0; i < 5 * fps; i++) {
            const heading = Math.min(Math.PI / 2, Math.max(0, (i / fps - 1) * 1.6));
            if (i < 3 * fps) { x += 1.05 * dt * Math.cos(heading); y += 1.05 * dt * Math.sin(heading); }
            placePerson(person, x, y, 0, heading);
            poseNow(person, i < 3 * fps ? 'walk' : 'idle', dt);
            cart.update(person, ground, strollerAhead(x, y, heading));
            for (let j = 0; j < 2; j++) {
                const handle = new THREE.Vector3().fromArray(peopleGrips.Stroller[j === 0 ? 'R' : 'L'].position);
                expect(palm(person, j).distanceTo(cart.root.localToWorld(handle))).toBeLessThanOrEqual(.020);
            }
        }
        const wheel = cart.root.getObjectByName('Stroller_Rear_L')!;
        const angle = wheel.rotation.y;
        cart.update(person, ground);
        expect(wheel.rotation.y).toBe(angle);
    });

    it.each([30, 60])('keeps the cane tip still for each support phase at %i FPS', fps => {
        const dt = 1 / fps;
        const person = createPerson('civilian', 12, { profile: 'Elder', scale: 1, stride: 'elder' });
        const cane = new PersonAccessory('Cane');
        let samples = 0;
        const tip = new THREE.Vector3();
        for (let i = 0; i < 5 * fps; i++) {
            const supported = cane.planted;
            tip.copy(cane.root.position);
            placePerson(person, .75 * i * dt, 0, 0, 0);
            poseNow(person, 'walk', dt);
            cane.update(person, ground);
            if (supported && cane.planted) {
                expect(cane.root.position.distanceTo(tip)).toBeLessThanOrEqual(.020);
                expect(cane.root.position.z).toBe(0);
                samples++;
            }
        }
        expect(samples).toBeGreaterThan(fps);
    });

    it('sweeps the stroller through a ninety-degree turn, past people and through a narrow opening', () => {
        const at = { x: 0, y: 0, heading: 0 }, turn = { ...at, heading: Math.PI / 2 };
        expect(strollerSweep(at, turn, () => false)).toBe(true);
        const post = { x: .50, y: .05, r: .03 };
        expect(strollerSweep(at, { ...at, heading: -Math.PI / 2 }, p => strollerHitsSolid(p, post))).toBe(false);
        const crowds = [{ x: .37, y: .51 }, { x: -.37, y: -.51 }];
        expect(strollerSweep(at, turn, p => crowds.some(v => strollerHitsCircle(p, v.x, v.y, .18)))).toBe(false);
        const to = { x: 1.2, y: 0, heading: 0 };
        const walls = [-1, 1].map(side => ({
            x: .6, y: side * .50, r: .84,
            points: [{ x: -.2, y: side * .34 }, { x: 1.4, y: side * .34 },
                { x: 1.4, y: side * .66 }, { x: -.2, y: side * .66 }],
        }));
        const blocked = (p: typeof at) => walls.some(wall => strollerHitsSolid(p, wall));
        expect(strollerSweep(at, to, blocked)).toBe(true);
        expect(strollerSweep(at, to, blocked, x => x > .7 ? .09 : 0)).toBe(false);
        expect(strollerSweep(at, to, blocked, x => Math.min(.09, Math.max(0, (x - .5) * .2)))).toBe(true);
    });

    it('parks the stroller beside a reserved bench, sits and retrieves it', () => {
        const nodes: WalkNet['nodes'] = Array.from({ length: 24 }, (_, i) =>
            ({ x: i * 2.5, y: 0, adj: [], component: 0, half: 1.4 }));
        for (let i = 1; i < nodes.length; i++) {
            nodes[i - 1].adj.push({ to: i, length: 2.5, crossing: -1 });
            nodes[i].adj.push({ to: i - 1, length: 2.5, crossing: -1 });
        }
        const bench = { kind: 'bench', node: 23, x: 57.5, y: 0, heading: Math.PI, seatHeight: .489 } as const;
        nodes[23].benchAccess = true;
        const footprint = { x: bench.x, y: bench.y, r: 1.02, points: quad(bench, bench.heading, .28, .98) };
        const net: WalkNet = { nodes, crossings: [], pois: [bench], components: [57.5], nearbySolids: () => [footprint],
            distanceTo: () => ({ distance: 0, half: 1.4, crossing: false }) };
        const layout = { seed: 12 } as TrainingLayout;
        const crowd = Array.from({ length: 20 }, (_, seed) => createCrowd(layout, { count: 4, net, seed, ground }))
            .find(c => c.peds.some(p => p.accessory === 'Stroller'))!;
        const mom = crowd.peds.find(p => p.accessory === 'Stroller')!;
        expect(mom).toBeDefined();
        crowd.peds.splice(0, crowd.peds.length, mom);
        // Drive the real bench route with no intervening destinations.
        mom.path = [22, 23];
        mom.edges = [nodes[22].adj.find(e => e.to === 23)!];
        Object.assign(mom, { x: 55, y: 0, heading: 0, goal: bench, i: 0, u: 0, ox: 0, oy: 0,
            state: 'walk', stroller: strollerAhead(55, 0, 0) });
        const view = createCrowdView(crowd, ground);
        let sat = false, retrieved = false;
        for (let frame = 0; frame < 1000 && !retrieved; frame++) {
            crowd.update(1 / 30);
            view.update(1 / 30);
            expect(strollerHitsSolid(mom.stroller!, footprint)).toBe(false);
            if (mom.pose === 'sit') {
                expect(mom.stroller).toBe(mom.parked);
                expect(Math.abs(mom.stroller!.y - bench.y)).toBeGreaterThan(1);
                sat = true;
            }
            if (sat && !mom.parked && mom.state === 'walk') retrieved = true;
        }
        expect(sat).toBe(true);
        expect(retrieved).toBe(true);
        view.dispose();
    });

    it('marks the flight of a skipping child explicitly, with ground contact for the remaining frames', () => {
        const p = createPerson('civilian', 12, { profile: 'Child', stride: 'skip', scale: 1 });
        let flying = 0, grounded = 0;
        for (let i = 0; i < 240; i++) {
            placePerson(p, STRIDES.skip.speed * i / 60, 0, 0, 0);
            poseNow(p, 'walk', 1 / 60);
            if (i < 60) continue;
            const sole = Math.min(...p.ankles.map(ankle => bounds(ankle).min.z));
            if (p.flight) { expect(sole).toBeGreaterThan(0); flying++; }
            else { expect(Math.abs(sole)).toBeLessThan(.008); grounded++; }
        }
        expect(flying).toBeGreaterThan(20);
        expect(grounded).toBeGreaterThan(100);
    });

    it('switches to a batched silhouette and restores the walking phase after sleep', () => {
        const nodes: WalkNet['nodes'] = [
            { x: 0, y: 0, half: 1.2, component: 0, adj: [{ to: 1, length: 120, crossing: -1 }] },
            { x: 120, y: 0, half: 1.2, component: 0, adj: [{ to: 0, length: 120, crossing: -1 }] },
        ];
        const net: WalkNet = { nodes, crossings: [], pois: [], components: [120],
            distanceTo: () => ({ distance: 0, half: 1.2, crossing: false }) };
        const crowd = createCrowd({ seed: 4 } as TrainingLayout, { count: 1, net });
        const view = createCrowdView(crowd, ground), p = crowd.peds[0];
        const root = view.group.children.find(child => child.userData.person)!;
        const person: Person = root.userData.personRef;
        const initial = person.phase;
        for (const radius of [70, 110, 150, 0]) {
            for (let i = 0; i < 30; i++) {
                const focus = { x: p.x, y: p.y + radius };
                const before = { x: p.x, y: p.y };
                crowd.update(1 / 60, [], focus); view.update(1 / 60, focus);
                if (radius === 0) expect(Math.hypot(p.x - before.x, p.y - before.y)).toBeLessThan(.09);
            }
            expect(root.visible).toBe(radius < 130);
            if (radius === 70 || radius === 110) {
                expect(person.body.visible).toBe(false);
                const batch = view.group.children.find(obj => obj instanceof THREE.InstancedMesh && obj.visible) as THREE.InstancedMesh;
                expect(batch.count).toBe(1);
                expect(batch.geometry.index!.count / 3).toBeLessThanOrEqual(radius === 70 ? 320 : 160);
            }
        }
        expect(person.body.visible).toBe(true);
        expect(person.phase).toBeCloseTo(initial + p.distance * Math.PI / person.strideLength, 6);
        view.dispose();
    });
});
