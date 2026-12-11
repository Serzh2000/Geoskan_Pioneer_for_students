import { readFileSync } from 'node:fs';
import { jest } from '@jest/globals';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { blockedByScene, collectSceneTruth, detectObjects, detectPoses, type Sensor } from '../public/modules/python/pioneer-rknn-scene.js';
import { createPerson, placePerson, poseNow } from '../public/modules/world/actors.js';
import { instantiatePedestrian, preparePedestrianRig } from '../public/modules/world/animated-pedestrian.js';
import { createBakedCrowd } from '../public/modules/world/pedestrian-crowd-lod.js';

const city = 'public/assets/models/people/city/';
const item = { id: 'C096', height: 1.68 };
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).register(() => ({
    name: 'geometry-only', loadMaterial: async () => new THREE.MeshBasicMaterial(),
}));
const asset = (file: string) => loader.parseAsync(Uint8Array.from(readFileSync(city + file)).buffer, '');
const rig = asset(item.id + '.glb').then(preparePedestrianRig);

function street() {
    const env = new THREE.Group(), terrain = new THREE.Group(), walkers = new THREE.Group();
    env.add(terrain);
    terrain.add(walkers);
    terrain.position.set(1, -1, .15);
    terrain.rotation.z = Math.PI / 2;
    const person = createPerson('civilian', 3, { silhouetteOnly: true });
    person.body.visible = false;
    person.root.scale.setScalar(1);
    placePerson(person, 1, -6, 0, Math.PI / 2);
    walkers.add(person.root);
    const camera = new THREE.PerspectiveCamera(72, 640 / 360, .05, 500);
    camera.up.set(0, 0, 1);
    camera.position.set(0, 0, 1.35);
    camera.lookAt(10, 0, 1.35);
    camera.updateMatrixWorld(true);
    const sensor: Sensor = { camera, width: 640, height: 360, rng: () => .5,
        occluded: target => blockedByScene(env, camera.position, target) };
    return { env, terrain, walkers, person, sensor };
}

test('city hero reports the actual animated arm, a single phone hand and a seated box in environment coordinates', async () => {
    const { env, person, sensor } = street();
    const hero = instantiatePedestrian(await rig, item.height);
    person.root.add(hero.root);
    hero.root.userData.cityPedestrianId = item.id;
    person.root.userData.animatedPedestrian = true;
    try {
        hero.update('phone', 0, 0, 0, undefined, { phase: .5 });
        const truth = collectSceneTruth(env);
        expect(truth.people).toHaveLength(1);
        const [target] = truth.people;
        const wrist = hero.root.getObjectByName('hand_r')!.getWorldPosition(new THREE.Vector3());
        expect(target.joints![10].distanceTo(wrist)).toBeLessThan(.001);
        const [pose] = detectPoses(truth, sensor);
        expect(pose.keypoints[10][1]).toBeLessThan(pose.keypoints[6][1]);
        expect(pose.keypoints[9][1]).toBeGreaterThan(pose.keypoints[5][1]);
        hero.update('sit', 0, 0, 0, undefined, { phase: .5 });
        const [seated] = collectSceneTruth(env).people;
        const top = (points: THREE.Vector3[]) => Math.max(...points.map(point => point.z));
        expect(top(seated.points)).toBeLessThan(top(target.points) - .2);
        expect(top(seated.points)).toBeCloseTo(new THREE.Box3().setFromObject(hero.root, true).max.z, 2);
    } finally {
        hero.dispose();
    }
});

test('a real GPU resident survives mid, far, promotion and removal without duplicates or stale targets', async () => {
    const { env, terrain, walkers, person, sensor } = street();
    const webgl = Object.getOwnPropertyDescriptor(globalThis, 'WebGLRenderingContext');
    Object.defineProperty(globalThis, 'WebGLRenderingContext', { configurable: true, value: class {} });
    const request = jest.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(url => asset(url.split('/city/')[1]));
    const batch = createBakedCrowd(walkers, 1);
    const hero = instantiatePedestrian(await rig, item.height);
    const render = async (tier: 'mid' | 'far', mode: 'walk' | 'sit', phase: number) => {
        const draw = () => batch.add(person.appearance!, person.root, 1, mode, phase, tier, item, .49);
        batch.begin();
        if (!draw()) {
            await request.mock.results.at(-1)!.value;
            await new Promise(resolve => setImmediate(resolve));
            expect(draw()).toBe(true);
        }
        batch.end();
        return collectSceneTruth(env);
    };
    try {
        const mid = await render('mid', 'walk', 0);
        expect(mid.people).toHaveLength(1);
        expect(mid.objects).toHaveLength(1);
        expect(detectObjects(mid, sensor)).toHaveLength(1);
        expect(detectPoses(mid, sensor)[0].keypoints).toHaveLength(17);
        expect(mid.people[0].center.x).toBeCloseTo(7, 0);
        const far = await render('far', 'walk', Math.PI);
        expect(far.people).toHaveLength(1);
        expect(far.people[0].id).toBe(mid.people[0].id);
        expect(far.people[0].joints![16].distanceTo(mid.people[0].joints![16])).toBeGreaterThan(.2);
        const seated = await render('far', 'sit', 0);
        // Compare the shared low-detail motion to C096's own rig. The approximation
        // is only for the joints (7 cm tolerance). Bounds use the actual posed mesh.
        const source = (await asset('lod/C096_far.glb')).scene.children[0] as THREE.Mesh;
        source.morphTargetInfluences![12] = 1;
        const lift = .49 - source.userData.seatHeight;
        const top = new THREE.Box3().setFromObject(source, true).max.y + lift + terrain.position.z;
        expect(Math.max(...seated.people[0].points.map(p => p.z))).toBeCloseTo(top, 4);
        hero.root.position.z = lift;
        person.root.add(hero.root);
        hero.update('sit', 0, 0, 0, undefined, { phase: .5 });
        for (const [index, name] of [[5, 'upperarm_l'], [9, 'hand_l'], [11, 'thigh_l'], [16, 'foot_r']] as const) {
            const joint = hero.root.getObjectByName(name)!.getWorldPosition(new THREE.Vector3());
            expect(seated.people[0].joints![index].distanceTo(joint)).toBeLessThan(.07);
        }
        expect(seated.people[0].center.z).toBeLessThan(mid.people[0].center.z - .1);
        terrain.visible = false;
        expect(collectSceneTruth(env).people).toHaveLength(0);
        terrain.visible = true;
        hero.root.position.z = 0;
        person.root.userData.animatedPedestrian = true;
        hero.root.userData.cityPedestrianId = item.id;
        hero.update('phone', 0, 0, 0, undefined, { phase: .5 });
        expect(collectSceneTruth(env).people.map(p => p.id)).toEqual([person.root.uuid]);
        batch.begin();
        batch.end();
        expect(collectSceneTruth(env).people.map(p => p.id)).toEqual([person.root.uuid]);
        hero.root.removeFromParent();
        expect(collectSceneTruth(env).people).toHaveLength(0);
    } finally {
        batch.dispose();
        hero.dispose();
        request.mockRestore();
        if (webgl) Object.defineProperty(globalThis, 'WebGLRenderingContext', webgl);
        else Reflect.deleteProperty(globalThis, 'WebGLRenderingContext');
    }
});

test.each([29, 43])('example-person %i uses the current clothes and face, excluding unused morph shapes', seed => {
    const person = createPerson('civilian', seed);
    poseNow(person, seed === 43 ? 'handsUp' : 'idle', 0);
    const [target] = collectSceneTruth(person.root).people;
    const exact = new THREE.Box3().setFromObject(person.root, true);
    const bounds = new THREE.Box3().setFromPoints(target.points);
    expect(bounds.max.z).toBeLessThan(exact.max.z + .04);
    expect(bounds.min.z).toBeGreaterThan(exact.min.z - .04);
    expect(bounds.max.y).toBeLessThan(exact.max.y + .04);
});

test('empty and occluded scenes return no people, while a visible training gesture still has both arms up', () => {
    const { env, person, sensor } = street();
    expect(detectObjects(collectSceneTruth(env), sensor)).toEqual([]);
    person.body.visible = true;
    for (let i = 0; i < 40; i++) poseNow(person, 'handsUp', .05);
    const truth = collectSceneTruth(env);
    const [pose] = detectPoses(truth, sensor);
    expect(pose.keypoints[9][1]).toBeLessThan(pose.keypoints[5][1]);
    expect(pose.keypoints[10][1]).toBeLessThan(pose.keypoints[6][1]);
    const wall = new THREE.Mesh(new THREE.BoxGeometry(.3, 3, 3));
    wall.position.set(6.45, 0, 1);
    env.add(wall);
    env.updateMatrixWorld(true);
    expect(detectObjects(truth, sensor)).toEqual([]);
    expect(detectPoses(truth, sensor)).toEqual([]);
    wall.visible = false;
    expect(detectPoses(truth, sensor)).toHaveLength(1);
});
