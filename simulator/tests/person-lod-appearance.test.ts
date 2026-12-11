import { jest } from '@jest/globals';
import * as THREE from 'three';
import { createPerson, promoteCivilian } from '../public/modules/world/actors.js';
import { crowdSilhouettes, prepareSilhouettes, silhouetteFrame } from '../public/modules/world/person-lod.js';
import { bakedPersonSegment } from '../public/modules/world/person-lod-geometry.js';
import { ell, peopleGeometry, personSize, simplifiedSegment } from '../public/modules/world/person-model.js';
import { createCrowd, createCrowdView } from '../public/modules/world/pedestrians.js';
import people from '../public/assets/models/props/people-ru-v2.mesh.json';
import type { TrainingLayout } from '../public/modules/environment/training/layout.js';
import type { WalkNet } from '../public/modules/world/walknet.js';

describe('civilian distance geometry', () => {
    it('fits the upper thigh and the leg stance through detail promotion and instanced distances', () => {
        const outfit = 'Adult_JacketCap', segment = 'thigh_L', name = `${outfit}_${segment}` as const;
        const [part] = people.assets[name];
        const raw = new THREE.BufferGeometry();
        raw.setAttribute('position', new THREE.Float32BufferAttribute(part.position, 3));
        const box = new THREE.Box3().setFromArray(part.position);
        const size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3());
        const farPrimitive = ell(size.x / 2, size.y / 2, size.z / 2, center.x, center.y, center.z, 0, 4, 2);
        const hipOutline = (geometry: THREE.BufferGeometry, lowest: number) => {
            const position = geometry.getAttribute('position');
            let side = 0, rear = 0;
            for (let i = 0; i < position.count; i++) {
                if (position.getZ(i) < lowest) continue;
                side = Math.max(side, Math.abs(position.getY(i)));
                rear = Math.max(rear, -position.getX(i));
            }
            return { side, rear };
        };
        const original = [raw, bakedPersonSegment(name, 1), bakedPersonSegment(name, 2), farPrimitive];
        const fitted = [peopleGeometry(name), ...([1, 2, 3] as const).map(lod => simplifiedSegment(outfit, segment, lod))];
        for (const [level, previous] of original.entries()) {
            const lowest = level === 3 ? center.z - .001 : -.085;
            const before = hipOutline(previous, lowest), after = hipOutline(fitted[level], lowest);
            expect(after.side).toBeLessThan(before.side * .97);
            expect(after.rear).toBeLessThan(before.rear * .94);
            previous.dispose();
        }
        const person = createPerson('civilian', 2, { outfit, silhouetteOnly: true, scale: 1 });
        const stance = person.legs[0].position.distanceTo(person.legs[1].position);
        expect(stance).toBeLessThan(personSize('Adult').hipY * 2);
        promoteCivilian(person);
        expect(person.silhouetteOnly).toBe(false);
        expect(person.legs[0].position.distanceTo(person.legs[1].position)).toBe(stance);
    });

    it('parcel carriers share baked poses while ordinary walkers retain their own arm swing', () => {
        const make = (identity: number) => createPerson('civilian', identity,
            { outfit: 'Adult_JacketCap', silhouetteOnly: true, identity });
        const a = make(2), b = make(6);
        const ordinary = prepareSilhouettes(a, 2), parcelA = prepareSilhouettes(a, 2, 'parcel'),
            parcelB = prepareSilhouettes(b, 6, 'parcel');
        for (const lod of [1, 2, 3] as const) {
            const phase = Math.PI / 2;
            const frame = silhouetteFrame(parcelA, lod, phase, true);
            const other = silhouetteFrame(parcelB, lod, phase, true);
            const walker = silhouetteFrame(ordinary, lod, phase, true);
            expect(frame.getAttribute('position')).toBe(other.getAttribute('position'));
            expect(frame.index).toBe(walker.index);
            expect(frame.getAttribute('color')).toBe(walker.getAttribute('color'));
            expect(frame.getAttribute('position').array).not.toEqual(walker.getAttribute('position').array);
        }
    });

    it('retains the brisk arm swing, running stride and shared topology at every instanced distance', () => {
        const p = createPerson('civilian', 11, { outfit: 'Adult_JacketCap', silhouetteOnly: true });
        const normal = prepareSilhouettes(p, 11);
        const runner = createPerson('civilian', 11, { outfit: 'Adult_JacketCap', stride: 'jog', silhouetteOnly: true });
        const running = prepareSilhouettes(runner, 11);
        for (const lod of [1, 2, 3] as const) {
            const walking = silhouetteFrame(normal, lod, Math.PI / 2, true);
            const brisk = silhouetteFrame(normal, lod, Math.PI / 2, true, false, true);
            const jog = silhouetteFrame(running, lod, Math.PI / 2, true);
            const position = walking.getAttribute('position');
            for (const variant of [brisk, jog]) {
                expect(variant.index).toBe(walking.index);
                const other = variant.getAttribute('position');
                let displacement = 0;
                for (let i = 0; i < position.count; i++) {
                    displacement = Math.max(displacement, Math.abs(position.getX(i) - other.getX(i)));
                }
                expect(displacement).toBeGreaterThan(.025);
            }
            expect(silhouetteFrame(normal, lod, -1.5 * Math.PI, true, false, true)).toBe(brisk);
            expect(silhouetteFrame(normal, lod, 0, false, true, true)).toBe(silhouetteFrame(normal, lod, 0, false, true));
        }
    });

    it('shares each visible pose across ten identities and keeps the skin and hair palette of each resident', () => {
        const people = Array.from({ length: 10 }, (_, identity) => createPerson('civilian', identity, {
            outfit: 'Adult_SummerDress', identity, silhouetteOnly: true,
        }));
        const posing = jest.spyOn(THREE.BufferGeometry.prototype, 'applyMatrix4');
        try {
            const looks = people.map((p, i) => prepareSilhouettes(p, i));
            expect(posing).not.toHaveBeenCalled();
            const poses = looks.map(look => silhouetteFrame(look, 1, 0, true));
            const colours = poses.map(geo => geo.getAttribute('color'));
            expect(new Set(poses).size).toBe(10);
            expect(new Set(colours.map(attr => attr.array.join(','))).size).toBe(10);
            expect(new Set(poses.map(geo => geo.index)).size).toBe(1);
            expect(new Set(poses.map(geo => geo.getAttribute('position'))).size).toBe(1);
            expect(new Set(poses.map(geo => geo.getAttribute('normal'))).size).toBe(1);
            expect(posing).toHaveBeenCalledTimes(12);
            const variant = people.findIndex(p => p.appearance!.wardrobe !== 0);
            const seated = silhouetteFrame(looks[variant], 1, 0, false, true);
            expect(seated.getAttribute('color')).toBe(colours[variant]);
            expect(seated.getAttribute('position')).not.toBe(poses[variant].getAttribute('position'));
            expect(posing).toHaveBeenCalledTimes(24);
            // Preparing a different gait does not duplicate its palette.
            people[variant].stride = 'bags';
            const bags = prepareSilhouettes(people[variant], 4);
            expect(silhouetteFrame(bags, 1, 0, true).getAttribute('color')).toBe(colours[variant]);
            for (const lod of [1, 2] as const) {
                for (const [i, look] of looks.entries()) {
                    const rgb = silhouetteFrame(look, lod, 0, true).getAttribute('color');
                    const target = new THREE.Color(people[i].appearance!.skin);
                    let error = Infinity;
                    for (let j = 0; j < rgb.count; j++) {
                        error = Math.min(error, Math.abs(rgb.getX(j) - target.r) +
                            Math.abs(rgb.getY(j) - target.g) + Math.abs(rgb.getZ(j) - target.b));
                    }
                    expect(error).toBeLessThan(.015);
                }
            }
            const distant = looks.map(look => silhouetteFrame(look, 3, 0, true));
            expect(new Set(distant).size).toBe(4);
            expect(new Set(distant.map(geo => geo.getAttribute('position'))).size).toBe(1);
            expect(people.every(p => p.silhouetteOnly)).toBe(true);
        } finally {
            posing.mockRestore();
        }
    });

    it('shows residents immediately and promotes two detailed rigs at a time when the camera approaches', () => {
        const nodes: WalkNet['nodes'] = Array.from({ length: 16 }, (_, i) =>
            ({ x: i * 10, y: 0, half: 1.2, component: 0, adj: [] }));
        for (let i = 1; i < nodes.length; i++) {
            nodes[i].adj.push({ to: i - 1, length: 10, crossing: -1 });
            nodes[i-1].adj.push({ to: i, length: 10, crossing: -1 });
        }
        const net: WalkNet = {
            nodes, crossings: [], pois: [], components: [150],
            distanceTo: () => ({ distance: 0, half: 1.2, crossing: false }),
        };
        const crowd = createCrowd({ seed: 4 } as TrainingLayout, { count: 6, net });
        const view = createCrowdView(crowd, () => 0);
        const residents = view.group.children.filter(child => child.userData.person).map(child => child.userData.personRef);
        expect(residents).toHaveLength(6);
        crowd.peds.forEach(p => { p.x = p.y = 0; p.visible = true; p.asleep = false; });
        view.update(1 / 60, { x: 0, y: 85 });
        expect(residents.every(p => p.silhouetteOnly && p.root.visible)).toBe(true);
        for (const near of [2, 4, 6]) {
            view.update(1 / 60, { x: 0, y: 0 });
            expect(residents.filter(p => !p.silhouetteOnly)).toHaveLength(near);
            expect(residents.filter(p => p.body.visible)).toHaveLength(near);
            const pending = view.group.children.filter(obj => obj instanceof THREE.InstancedMesh && obj.visible)
                .reduce((count, obj) => count + (obj as THREE.InstancedMesh).count, 0);
            expect(pending).toBe(6 - near);
        }
        view.dispose();
        view.dispose();
        view.update(1 / 60, { x: 0, y: 0 });
        expect(view.group.children).toHaveLength(0);
    });

    it('gives animated adults a separate quota past the closest procedural residents', async () => {
        const nodes: WalkNet['nodes'] = Array.from({ length: 16 }, (_, i) =>
            ({ x: i * 10, y: 0, half: 1.2, component: 0, adj: [] }));
        for (let i = 1; i < nodes.length; i++) {
            nodes[i].adj.push({ to: i - 1, length: 10, crossing: -1 });
            nodes[i - 1].adj.push({ to: i, length: 10, crossing: -1 });
        }
        const net: WalkNet = { nodes, crossings: [], pois: [], components: [150],
            distanceTo: () => ({ distance: 0, half: 1.2, crossing: false }) };
        const crowd = createCrowd({ seed: 4 } as TrainingLayout, { count: 24, net });
        Object.assign(crowd, { peds: Array.from({ length: 22 }, (_, i) => {
            const profile = i < 12 ? 'Child' : 'Adult';
            const source = crowd.peds[0];
            // This deliberately places the 12 ineligible residents closer than any adult.
            return { ...source, id: i, profile, x: i / 2, y: 0, visible: true, asleep: false, pose: 'walk',
                pace: 1.3, accessory: undefined, day: undefined, stroller: undefined };
        }) });
        const load = jest.fn(async () => ({ root: new THREE.Group(), update: jest.fn(), dispose: jest.fn() }));
        const view = createCrowdView(crowd, () => 0, load);
        view.update(1 / 60, { x: 0, y: 0 });
        await Promise.resolve();
        view.update(1 / 60, { x: 0, y: 0 });
        expect(load).toHaveBeenCalledTimes(8);
        const actors = view.group.children.filter(node => node.userData.animatedPedestrian);
        expect(actors).toHaveLength(8);
        expect(actors.every(actor => actor.position.x >= 6)).toBe(true);
        view.dispose();
    });

    it('removes disposed instance buffers from their scene while the shared poses remain reusable', () => {
        const group = new THREE.Group(), instances = crowdSilhouettes(group, 1);
        const person = createPerson('civilian', 71, { outfit: 'Adult_JacketCap', silhouetteOnly: true });
        const frames = prepareSilhouettes(person, 71);
        const batch = instances.select(frames, 2, 0, true, false);
        instances.begin();
        instances.add(batch, person);
        instances.end();
        expect(batch.count).toBe(1);
        instances.dispose();
        expect(group.children).toHaveLength(0);
        expect(frames[1][0]).toBe(batch.geometry);
    });
});
