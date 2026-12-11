import { readFileSync } from 'node:fs';
import { jest } from '@jest/globals';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { collectSceneTruth, detectObjects, detectPoses, type Sensor } from '../public/modules/python/pioneer-rknn-scene.js';
import {
    createTrainingPedestrian, disposeTrainingPedestrian, ensureTrainingPedestrians, isTrainingPedestrian, trainingPedestrianReady,
} from '../public/modules/world/training-pedestrian.js';

const folder = 'public/assets/models/people/city/';
const catalog: { items: { id: string; height: number; ageGroup: string }[] } =
    JSON.parse(readFileSync(folder + 'catalog.json', 'utf8'));
const parser = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).register(() => ({
    name: 'geometry-only', loadMaterial: async () => new THREE.MeshBasicMaterial(),
}));

beforeEach(() => {
    jest.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(url =>
        parser.parseAsync(Uint8Array.from(readFileSync(folder + url.split('/city/')[1])).buffer, ''));
});
afterEach(() => { jest.restoreAllMocks(); });

test('failure and deletion during loading leave no legacy or phantom body', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() - 60_000);
    const warning = jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.mocked(GLTFLoader.prototype.loadAsync).mockRejectedValueOnce(new Error('offline'));
    const failed = createTrainingPedestrian(43, true);
    expect(await trainingPedestrianReady(failed)).toBe(false);
    expect(warning).toHaveBeenCalledTimes(1);
    expect(failed.children).toHaveLength(0);
    expect(collectSceneTruth(failed).people).toHaveLength(0);
    const env = new THREE.Group();
    env.add(failed);
    await expect(ensureTrainingPedestrians(env)).rejects.toThrow('Не удалось загрузить пешеходов');
    failed.visible = false;
    await expect(ensureTrainingPedestrians(env)).resolves.toBeUndefined();
    disposeTrainingPedestrian(failed);
    const removed = createTrainingPedestrian(29);
    env.add(removed);
    expect(isTrainingPedestrian(removed)).toBe(true);
    const pending = trainingPedestrianReady(removed);
    const waiting = ensureTrainingPedestrians(env);
    disposeTrainingPedestrian(removed);
    await expect(waiting).resolves.toBeUndefined();
    expect(await pending).toBe(false);
    expect(isTrainingPedestrian(removed)).toBe(false);
    expect(removed.children).toHaveLength(0);
});

const front = new THREE.PerspectiveCamera(72, 640 / 360, .05, 500);
front.up.set(0, 0, 1);
front.position.set(0, 0, 1.5);
front.lookAt(0, 8, 1.5);
const sensor: Sensor = { camera: front, width: 640, height: 360, rng: () => .5 };

test.each([
    { scene: 'library', seeds: [29, 43], points: [[-.85, 3.6], [.65, 3.1]] },
    { scene: 'lesson', seeds: [1109, 1110, 1111], points: [[-1.6, 5], [.4, 6.2], [2, 4.4]] },
])('$scene uses distinct adult GLBs, grounded feet and exactly one real two-hand gesture', async ({ seeds, points }) => {
    const env = new THREE.Group();
    const people = seeds.map((seed, i) => createTrainingPedestrian(seed, i === 1));
    try {
        env.add(...people);
        expect(collectSceneTruth(env).people).toHaveLength(0);
        await ensureTrainingPedestrians(env);
        expect((await Promise.all(people.map(trainingPedestrianReady))).every(Boolean)).toBe(true);
        expect(new Set(people.map(p => p.userData.cityPedestrianId)).size).toBe(people.length);
        for (const [i, p] of people.entries()) {
            const item = catalog.items.find(entry => entry.id === p.userData.cityPedestrianId)!;
            expect(item.ageGroup).toBe('adult');
            expect(p.userData).toMatchObject({ person: true, role: 'civilian', animatedPedestrian: true });
            expect(p.children).toHaveLength(1);
            expect(p.children[0].userData.cityPedestrianId).toBe(item.id);
            p.updateMatrixWorld(true);
            const bounds = new THREE.Box3().setFromObject(p, true);
            expect(Math.abs(bounds.min.z)).toBeLessThan(.005);
            expect(bounds.max.z).toBeGreaterThan(item.height - .06);
            expect(bounds.max.z).toBeLessThan(item.height + (i === 1 ? .41 : .05));
            const [target] = collectSceneTruth(p).people;
            expect(target.forward.x).toBeCloseTo(1);
            for (const [index, side] of ['l', 'r'].entries()) {
                const hand = p.getObjectByName('hand_' + side)!;
                const wrist = hand.getWorldPosition(new THREE.Vector3());
                expect(target.joints![9 + index].distanceTo(wrist)).toBeLessThan(1e-5);
                const shoulder = target.joints![5 + index], elbow = target.joints![7 + index];
                if (i === 1) {
                    expect(wrist.z - shoulder.z).toBeGreaterThan(.27);
                    expect(wrist.z - elbow.z).toBeGreaterThan(.2);
                    expect(Math.abs(wrist.y)).toBeGreaterThan(.22);
                    const tip = hand.getObjectByName('middle_04_leaf_' + side)!.getWorldPosition(new THREE.Vector3());
                    expect(tip.z - wrist.z).toBeGreaterThan(.12);
                } else expect(wrist.z - shoulder.z).toBeLessThan(-.3);
            }
            p.position.set(points[i][0], points[i][1], 0);
            p.rotation.z = -Math.PI / 2;
        }
        const truth = collectSceneTruth(env);
        for (const [index, person] of people.entries()) {
            expect(truth.people[index].forward.y).toBeCloseTo(-1);
            const wrist = person.getObjectByName('hand_r')!.getWorldPosition(new THREE.Vector3());
            expect(truth.people[index].joints![10].distanceTo(wrist)).toBeLessThan(.001);
        }
        expect(detectObjects(truth, sensor, .5)).toHaveLength(people.length);
        const poses = detectPoses(truth, sensor, .5);
        expect(poses).toHaveLength(people.length);
        expect(poses.filter(({ keypoints: k }) => k[9][1] < k[5][1] && k[10][1] < k[6][1])).toHaveLength(1);
    } finally {
        people.forEach(disposeTrainingPedestrian);
    }
});

test('parked, copied and deleted subjects have independent skeletons and retain the exact pose', async () => {
    const env = new THREE.Group(), original = createTrainingPedestrian(43, true);
    env.add(original);
    original.userData.value = 'handsUp';
    original.position.set(1, 3, 0);
    original.rotation.z = -Math.PI / 2;
    original.removeFromParent();
    expect(await trainingPedestrianReady(original)).toBe(true);
    env.add(original);
    const copy = original.clone();
    try {
        expect(isTrainingPedestrian(copy)).toBe(true);
        expect(copy.userData.value).toBe('handsUp');
        expect(copy.position.equals(original.position)).toBe(true);
        expect(await trainingPedestrianReady(copy)).toBe(true);
        expect(copy.userData.cityPedestrianId).toBe(original.userData.cityPedestrianId);
        expect(copy.getObjectByName('hand_l')).not.toBe(original.getObjectByName('hand_l'));
        expect(collectSceneTruth(copy).people[0].joints).toEqual(collectSceneTruth(original).people[0].joints);
        disposeTrainingPedestrian(original);
        expect(original.children).toHaveLength(0);
        expect(collectSceneTruth(copy).people).toHaveLength(1);
    } finally {
        disposeTrainingPedestrian(original);
        disposeTrainingPedestrian(copy);
    }
});
