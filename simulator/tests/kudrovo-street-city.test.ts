import { readFileSync } from 'node:fs';
import { jest } from '@jest/globals';
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { createStreetPedestrians } from '../public/modules/environment/kudrovo/pedestrians.js';
import { outingPose, streetOuting, type Outing } from '../public/modules/environment/kudrovo/street-routines.js';
import type { StreetWalk } from '../public/modules/environment/kudrovo/footpaths.js';
import { DEFAULT_ATMOSPHERE, type AtmosphereState } from '../public/modules/world/atmosphere-model.js';
import { loadCityPeopleCatalog } from '../public/modules/world/city-pedestrian-catalog.js';
import { peopleGrips } from '../public/modules/world/person-model.js';

const climate: AtmosphereState = { ...DEFAULT_ATMOSPHERE, mode: 'clock', hour: 12, season: 'summer' };
const path = (y: number, length = 80): StreetWalk => ({ points: [[0,y],[length,y]], metres: [0,length], length, park: false });
const folder = 'public/assets/models/people/city/';
const catalog = JSON.parse(readFileSync(folder + 'catalog.json', 'utf8'));
const parser = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).register(() => ({
    name: 'geometry-only', loadMaterial: async () => new THREE.MeshBasicMaterial(),
}));
const requests: Promise<GLTF>[] = [];
const urls: string[] = [];
const people = (root: THREE.Group) => root.children.filter(node => node.visible && node.userData.person);

beforeAll(() => {
    Object.defineProperty(globalThis, 'WebGLRenderingContext', { configurable: true, value: class {} });
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(catalog));
    jest.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(url => {
        urls.push(url);
        const file = url.split('/city/')[1];
        if (!file) return Promise.reject(new Error('Unexpected legacy model: ' + url));
        const request = parser.parseAsync(Uint8Array.from(readFileSync(folder + file)).buffer, '');
        requests.push(request);
        return request;
    });
});
afterAll(() => {
    Reflect.deleteProperty(globalThis, 'WebGLRenderingContext');
    jest.restoreAllMocks();
});

async function loaded() {
    await Promise.all(requests.splice(0));
    await new Promise(resolve => setImmediate(resolve));
}

function street(activity: Outing['activity']) {
    const walks: StreetWalk[] = [];
    for (let i = 0; i < 300; i++) {
        const outing = streetOuting(i, false, climate, 'closed')!;
        if (outing.activity !== activity) { walks.push(path((i + 1) * 500)); continue; }
        const root = new THREE.Group();
        root.position.set(41, -26, 2);
        const walk = path(0);
        walks.push(walk);
        const scene = createStreetPedestrians(root, walks, () => climate);
        let time = 0;
        const at = () => outingPose(walk, i, outing, time, 'closed', 0)!;
        while (time < 300 && (outing.stop ? at().attention < .99 : at().speed < .5)) time += .25;
        const pose = at();
        function render(height = 3) {
            scene.render(time, root.localToWorld(new THREE.Vector3(pose.x, pose.y, height)), 4);
            root.updateWorldMatrix(true, true);
            return people(root);
        }
        return { root, render, dispose: scene.dispose, count: outing.members.length };
    }
    throw new Error('No ' + activity);
}

function palm(actor: THREE.Object3D, side: 'l' | 'r') {
    const hand = actor.getObjectByName('hand_' + side)!;
    const grip = hand.getObjectByName('middle_01_' + side)!.position.clone().multiplyScalar(.62);
    grip.x += side === 'r' ? -.014 : .014;
    return hand.localToWorld(grip);
}

test('a cold start never requests a legacy rig or shows a stroller before its caregiver', async () => {
    const { root, render, dispose } = street('stroller');
    expect(render()).toHaveLength(0);
    expect(urls).toHaveLength(0);
    await loadCityPeopleCatalog();
    expect(render()).toHaveLength(0);
    expect(root.getObjectByName('Stroller')?.visible).toBe(false);
    await loaded();
    const [actor] = render();
    const cart = root.getObjectByName('Stroller')!;
    expect(cart.visible).toBe(true);
    for (const side of ['l', 'r'] as const) {
        const mark = peopleGrips.Stroller[side === 'l' ? 'L' : 'R'];
        expect(cart.localToWorld(new THREE.Vector3().fromArray(mark.position)).distanceTo(palm(actor, side))).toBeLessThan(.07);
    }
    dispose();
});

test('an unavailable far model retains the resident at mid detail until the retry succeeds', async () => {
    await loadCityPeopleCatalog();
    const { render, dispose } = street('stroller');
    const now = Date.now(), clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    try {
        render(35);
        await loaded();
        const [actor] = render(35), id = actor.userData.cityLodId;
        expect(id).toMatch(/^C\d{3}$/);
        jest.mocked(GLTFLoader.prototype.loadAsync).mockRejectedValueOnce(new Error('offline'));
        expect(render(95)[0]).toBe(actor);
        await loaded();
        expect(render(95)[0].userData).toMatchObject({ cityLodId: id, cityLodTier: 'mid' });
        clock.mockReturnValue(now + 16_000);
        expect(render(95)[0]).toBe(actor);
        await loaded();
        expect(render(95)[0].userData).toMatchObject({ cityLodId: id, cityLodTier: 'far' });
    } finally {
        clock.mockRestore();
        dispose();
    }
});

test.each(['phone', 'shopping', 'dog', 'photo', 'parcel', 'bicycle', 'scooter', 'cane', 'family', 'couple', 'runner'] as const)(
    '%s keeps its authored identity and animation across near, mid and far levels', async activity => {
        await loadCityPeopleCatalog();
        const { root, render, dispose, count } = street(activity);
        let ids: string[] | undefined;
        for (const [distance, level] of [[3, 'hero'], [35, 'mid'], [95, 'far'], [3, 'hero']] as const) {
            render(distance);
            await loaded();
            const actors = render(distance);
            expect(actors).toHaveLength(count);
            ids ??= actors.map(actor => actor.userData.cityPedestrianId);
            expect(actors.map(actor => actor.userData.cityPedestrianId)).toEqual(ids);
            for (const actor of actors) {
                expect(actor.userData.cityPedestrianId).toMatch(/^C\d{3}$/);
                expect(actor.userData.renderLevel).toBe(level);
                expect(!!actor.getObjectByName('hand_r')).toBe(level === 'hero');
                actor.traverseVisible(node => expect(node.userData.personSegment).toBeUndefined());
            }
            if (level !== 'hero') {
                expect(root.children.some(node => node instanceof THREE.BatchedMesh && node.visible)).toBe(true);
                continue;
            }
            const actor = actors[0];
            if (activity === 'shopping' || activity === 'phone') {
                const bag = activity === 'shopping';
                const prop = root.getObjectByName(bag ? 'ShoppingBag' : 'Phone')!;
                const mark = bag ? peopleGrips.ShoppingBag.handle : peopleGrips.Phone.hand;
                expect(prop.visible).toBe(true);
                expect(prop.localToWorld(new THREE.Vector3().fromArray(mark.position)).distanceTo(palm(actor, 'r'))).toBeLessThan(.04);
            }
            if (activity === 'photo' || activity === 'parcel') {
                const box = activity === 'parcel';
                const prop = root.getObjectByName(box ? 'Посылка' : 'Фотоаппарат')!;
                for (const side of ['l', 'r'] as const) {
                    const target = new THREE.Vector3(box ? -.02 : -.008, (side === 'l' ? 1 : -1) * (box ? .22 : .055), box ? -.125 : -.016);
                    expect(prop.localToWorld(target).distanceTo(palm(actor, side))).toBeLessThan(.045);
                }
            }
        }
        expect(urls.every(url => /\/city\/(?:lod\/)?C\d{3}(?:_mid|_far)?\.glb$/.test(url))).toBe(true);
        dispose();
    });

test('on low graphics, near groups beyond the two-rig limit share the city crowd batch', async () => {
    await loadCityPeopleCatalog();
    const root = new THREE.Group();
    const scene = createStreetPedestrians(root, Array.from({ length: 20 }, (_, i) => path(i * .3, 12)), () => climate);
    const render = () => scene.render(2, new THREE.Vector3(6, 3, 2), 4);
    render();
    await loaded();
    render();
    const actors = people(root);
    expect(actors.length).toBeGreaterThan(12);
    expect(actors.length).toBeLessThanOrEqual(20);
    expect(actors.filter(actor => actor.userData.renderLevel === 'hero')).toHaveLength(2);
    expect(actors.every(actor => actor.userData.cityPedestrianId && ['hero', 'mid'].includes(actor.userData.renderLevel))).toBe(true);
    scene.dispose();
});
