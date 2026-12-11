import { readFileSync } from 'node:fs';
import { jest } from '@jest/globals';
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { TrainingLayout } from '../public/modules/environment/training/layout.js';
import { createPerson, type Person } from '../public/modules/world/actors.js';
import type { AnimatedPedestrian } from '../public/modules/world/animated-pedestrian.js';
import { bindPedestrianRig, PersonAccessory, reach, strollerAhead, worldGrip } from '../public/modules/world/person-accessories.js';
import { createCrowd, createCrowdView } from '../public/modules/world/pedestrians.js';
import type { WalkNet } from '../public/modules/world/walknet.js';
import { peopleGrips } from '../public/modules/world/person-model.js';
import { doorAccess } from '../public/modules/world/people-places.js';

function residents() {
    const nodes: WalkNet['nodes'] = Array.from({ length: 36 }, (_, i) =>
        ({ x: i * 5, y: 0, half: 1.2, component: 0, adj: [] }));
    for (let i = 1; i < nodes.length; i++) {
        nodes[i].adj.push({ to: i - 1, length: 5, crossing: -1 });
        nodes[i - 1].adj.push({ to: i, length: 5, crossing: -1 });
    }
    const net: WalkNet = { nodes, crossings: [], pois: [], components: [175],
        distanceTo: () => ({ distance: 0, half: 1.2, crossing: false }) };
    const crowd = createCrowd({ seed: 4 } as TrainingLayout, { count: 12, net, city: {
        climate: () => ({ season: 'spring', hour: 12, mode: 'theme', weather: 'clear' })
    } });
    crowd.peds.forEach((ped, i) => {
        Object.assign(ped, { x: i, y: 0, visible: true, asleep: false, accessory: undefined, stroller: undefined,
            profile: i === 1 ? 'Child' : 'Adult', pace: 1, pose: 'walk', heading: 0 });
        Object.assign(ped.day!, { gear: undefined, activity: undefined, phone: false, bag: false, gesture: 0 });
    });
    Object.assign(crowd.peds[0], { accessory: 'Stroller', stroller: { x: .7, y: 0, heading: 0 } });
    crowd.peds[1].accessory = 'Ball';
    crowd.peds[2].day!.bag = true;
    Object.assign(crowd.peds[3].day!, { gear: 'DogSmall', gearPose: { x: 3.2, y: -.4, heading: 0, distance: 1 } });
    crowd.peds[4].day!.phone = true;
    crowd.peds[4].pace = 0;
    Object.assign(crowd.peds[5], { pace: 0, pose: 'sit', state: 'dwell', goal: { kind: 'bench', seatHeight: .49 } });
    Object.assign(crowd.peds[6].day!, { gear: 'Bicycle', mounted: true, gearPose: { x: 6, y: 0, heading: 0, distance: 3 } });
    crowd.peds[7].day!.gesture = .3;
    return crowd;
}

it('keeps every generated resident on the city cast through loading, over-budget crowds and a paused camera change', async () => {
    const webgl = Object.getOwnPropertyDescriptor(globalThis, 'WebGLRenderingContext');
    const folder = 'public/assets/models/people/city/';
    const catalog = readFileSync(folder + 'catalog.json', 'utf8');
    const request = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(catalog));
    const parser = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).register(source => ({
        name: 'geometry-only', loadMaterial: async i => new THREE.MeshBasicMaterial({ name: source.json.materials[i].name }),
    }));
    const requests: Promise<GLTF>[] = [];
    const loader = jest.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(url => {
        const file = url.split('/city/')[1];
        if (!file) return Promise.reject(new Error('Unexpected legacy model: ' + url));
        const asset = parser.parseAsync(Uint8Array.from(readFileSync(folder + file)).buffer, '');
        requests.push(asset);
        return asset;
    });
    const now = Date.now(), clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    Object.defineProperty(globalThis, 'WebGLRenderingContext', { configurable: true, value: class {} });
    const crowd = residents();
    const view = createCrowdView(crowd, () => 0);
    const people: Person[] = view.group.children.filter(node => node.userData.person).map(node => node.userData.personRef);
    const tick = async (x: number) => {
        view.update(0, { x, y: 0 });
        await Promise.all(requests.splice(0));
        await new Promise(resolve => setImmediate(resolve));
    };
    try {
        expect(people).toHaveLength(12);
        await tick(0);
        expect(request).toHaveBeenCalledTimes(1);
        expect(loader).not.toHaveBeenCalled();
        expect(people.every(p => !p.root.visible)).toBe(true);
        await tick(0);
        await tick(0);
        expect(people.filter(p => p.root.userData.animatedPedestrian)).toHaveLength(8);
        expect(people.slice(0, 8).every(p => p.root.children.some(child => child.userData.cityPedestrianId))).toBe(true);
        expect(people.slice(8).every(p => p.root.userData.cityLodTier === 'mid')).toBe(true);
        expect(people.every(p => !p.body.visible)).toBe(true);
        expect(people[5].mode).toBe('sit');
        const pelvis = people[5].root.getObjectByName('pelvis')!;
        const hip = people[5].root.worldToLocal(pelvis.getWorldPosition(new THREE.Vector3()));
        expect(hip.z).toBeGreaterThan(.49);
        expect(hip.z).toBeLessThan(.64);
        const phone = view.group.getObjectByName('Phone')!;
        expect(phone.visible).toBe(true);
        expect(phone.localToWorld(new THREE.Vector3().fromArray(peopleGrips.Phone.hand.position))
            .distanceTo(worldGrip(people[4], 0, new THREE.Vector3()))).toBeLessThan(.04);
        const identity = people.map(p => p.root.userData.cityPedestrianId);
        loader.mockRejectedValueOnce(new Error('offline'));
        await tick(85);
        await tick(85);
        expect(people[0].root.userData).toMatchObject({ cityLodId: identity[0], cityLodTier: 'mid' });
        expect(people.map(p => p.root.userData.cityLodId)).toEqual(identity);
        clock.mockReturnValue(now + 16_000);
        await tick(85);
        await tick(85);
        expect(people.map(p => p.root.userData.cityLodId)).toEqual(identity);
        expect(people.every(p => !p.body.visible && p.root.userData.cityLodTier === 'far')).toBe(true);
        const walker = people[7], start = walker.phase;
        Object.assign(crowd.peds[7], { pace: 0, pose: 'idle', heading: Math.PI, turnGoal: Math.PI });
        for (let i = 0; i < 5; i++) view.update(.05, { x: 85, y: 0 });
        expect(walker.mode).toBe('walk');
        expect(walker.phase).toBeGreaterThan(start);
        const angle = walker.root.rotation.z, phase = walker.phase;
        expect(angle).toBeGreaterThan(0);
        expect(angle).toBeLessThan(Math.PI / 2);
        crowd.peds[0].asleep = true;
        await tick(0);
        await tick(0);
        expect(walker.root.rotation.z).toBeCloseTo(angle, 8);
        expect(walker.phase).toBeCloseTo(phase, 8);
        expect(walker.root.userData.renderLevel).toBe('hero');
        const foot = walker.root.getObjectByName('foot_r')!, support = walker.root.getObjectByName('foot_l')!;
        const before = foot.getWorldPosition(new THREE.Vector3());
        const planted = support.getWorldPosition(new THREE.Vector3());
        for (let i = 0; i < 2; i++) view.update(.05, { x: 0, y: 0 });
        expect(foot.getWorldPosition(new THREE.Vector3()).z - before.z).toBeGreaterThan(.03);
        expect(support.getWorldPosition(new THREE.Vector3()).distanceTo(planted)).toBeLessThan(.015);
        for (let i = 0; i < 14; i++) view.update(.05, { x: 0, y: 0 });
        expect(walker.phase - start).toBeCloseTo(4 * Math.PI, 6);
        expect(walker.root.rotation.z).toBeCloseTo(Math.PI, 6);
        expect(walker.mode).toBe('idle');
        expect(people[0].root.visible).toBe(true);
        expect(people[0].root.userData.animatedPedestrian).toBe(true);
        expect(loader.mock.calls.every(([url]) => /\/city\/(lod\/)?C\d{3}(_mid|_far)?\.glb$/.test(url))).toBe(true);
    } finally {
        view.dispose();
        clock.mockRestore();
        loader.mockRestore();
        request.mockRestore();
        if (webgl) Object.defineProperty(globalThis, 'WebGLRenderingContext', webgl);
        else Reflect.deleteProperty(globalThis, 'WebGLRenderingContext');
    }
}, 30_000);

it('turns with signed steps at a doorway, without moving the path or advancing while paused', async () => {
    const crowd = residents(), ped = crowd.peds[8];
    crowd.peds.splice(0, crowd.peds.length, ped);
    const door = doorAccess({ x: 40, y: 0 }, 0);
    const home = { kind: 'home', node: 8, x: 40, y: 0, owner: 1, door } as const;
    const goal = Math.atan2(door.threshold.y - home.y, door.threshold.x - home.x);
    const heading = goal + Math.PI * .75;
    Object.assign(ped, { x: home.x, y: home.y, heading, pace: 0, speed: 0, pose: 'idle', visible: true,
        path: [home.node], edges: [], i: 0, u: 0, ox: 0, oy: 0, state: 'dwell', goal: home });
    expect(crowd.city!.arrive(ped, home)).toBe(true);
    const update = jest.fn<AnimatedPedestrian['update']>();
    const actor = { root: new THREE.Group(), dispose() {}, update };
    const view = createCrowdView(crowd, () => 0, async () => actor);
    try {
        view.update(0);
        await new Promise(resolve => setImmediate(resolve));
        view.update(0);
        const root = actor.root.parent!;
        const turn = () => update.mock.calls.at(-1)?.[5]?.turn;
        let previous = heading;
        for (let i = 0; i < 12; i++) {
            crowd.update(1 / 30);
            view.update(1 / 30);
            const { angle, progress } = turn()!;
            expect(angle).toBeCloseTo(-Math.PI * .75, 6);
            expect(root.rotation.z).toBeCloseTo(heading + angle * progress ** 2 * (3 - 2 * progress), 6);
            expect(root.rotation.z).toBeLessThan(previous);
            expect(previous - root.rotation.z).toBeLessThanOrEqual(5 / 30);
            expect(ped.x).toBe(home.x);
            expect(ped.y).toBe(home.y);
            previous = root.rotation.z;
            view.update(0);
            expect(turn()!.progress).toBe(progress);
            expect(root.rotation.z).toBe(previous);
        }
        for (let i = 0; i < 90 && ped.visible; i++) { crowd.update(1 / 30); view.update(1 / 30); }
        expect(ped.state).toBe('inside');
    } finally {
        view.dispose();
    }
});

it('finishes a half-turn before taking the bench and keeps the caregiver aligned with the stroller', () => {
    const crowd = residents(), caregiver = crowd.peds[0], visitor = crowd.peds[8];
    crowd.peds.splice(0, crowd.peds.length, caregiver, visitor);
    const bench = { kind: 'bench', node: 8, x: 40, y: 0, heading: Math.PI, seatHeight: .489 } as const;
    Object.assign(visitor, { x: bench.x, y: bench.y, heading: 0, pace: 0, speed: 0, pose: 'idle', timer: 5,
        path: [bench.node], edges: [], i: 0, u: 0, ox: 0, oy: 0, state: 'dwell', goal: bench });
    Object.assign(caregiver, { x: 0, y: 0, speed: 0, pace: 0, pose: 'idle', goal: null, state: 'dwell', timer: 5 });
    const view = createCrowdView(crowd, () => 0);
    const [pusher, sitter]: Person[] = view.group.children.filter(n => n.userData.person).map(n => n.userData.personRef);
    const focus = { x: 20, y: 25 };
    try {
        view.update(0, focus);
        const start = pusher.phase;
        let previous = 0;
        for (let frame = 1; frame <= 36; frame++) {
            crowd.update(1 / 30);
            const heading = Math.min(frame / 20, 1) * Math.PI / 2;
            Object.assign(caregiver, { turnGoal: Math.PI / 2, heading, stroller: strollerAhead(0, 0, heading) });
            view.update(1 / 30, focus);
            expect(pusher.root.rotation.z).toBeCloseTo(heading, 6);
            expect(Math.abs(sitter.root.rotation.z - previous)).toBeLessThanOrEqual(5 / 30);
            previous = sitter.root.rotation.z;
            if (sitter.mode === 'sit') expect(previous).toBeCloseTo(Math.PI, 6);
        }
        expect(sitter.mode).toBe('sit');
        expect(pusher.phase - start).toBeCloseTo(2 * Math.PI, 5);
    } finally {
        view.dispose();
    }
});

it('pins carried bags to the animated palm and restores its clip before the next frame', () => {
    const person = createPerson('civilian', 9, { silhouetteOnly: true });
    const group = new THREE.Group(), actor = new THREE.Group(), bag = new PersonAccessory('ShoppingBag');
    group.position.set(4, 2, 1);
    group.rotation.z = .4;
    group.add(person.root, bag.root);
    person.root.scale.setScalar(1);
    person.root.add(actor);
    const arm = new THREE.Bone(), elbow = new THREE.Bone(), hand = new THREE.Bone();
    arm.position.set(0, -.18, 1.34);
    elbow.position.y = .31;
    hand.position.y = .29;
    actor.add(arm); arm.add(elbow); elbow.add(hand);
    const model = { root: actor, getHand: () => hand, update() {}, dispose() {} };
    bindPedestrianRig(person, model);
    const target = person.root.localToWorld(new THREE.Vector3(.23, -.23, 1.11));
    reach(person, 0, target);
    expect(worldGrip(person, 0, new THREE.Vector3()).distanceTo(target)).toBeLessThan(1e-5);
    bag.update(person, () => 0);
    const location = bag.root.localToWorld(new THREE.Vector3().fromArray(peopleGrips.ShoppingBag.handle.position));
    expect(location.distanceTo(target)).toBeLessThan(1e-5);
    bindPedestrianRig(person, model);
    expect(hand.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(1e-5);
    bindPedestrianRig(person);
});
