import { jest } from '@jest/globals';
import * as THREE from 'three';
import { disposeObjectHierarchyResources } from '../public/modules/scene/objects/object-manager-support.js';
import { SCENE_SESSION_KEY } from '../public/modules/app/scene-session-data.js';
import { prepareKudrovo } from '../public/modules/environment/kudrovo/loader.js';
import type { UICallbacks } from '../public/modules/ui/index.js';

const REVISION = '2026-11-29T14:57:51Z';

jest.unstable_mockModule('../public/modules/environment/ground.js', () => ({ createGround() {} }));
jest.unstable_mockModule('../public/modules/environment/kudrovo/scene.js', () => ({
    createKudrovo: ({ snapshot }: { snapshot: string }) => Object.assign(new THREE.Group(), {
        userData: { type: 'Кудрово', presetName: 'map-kudrovo', mapVersion: snapshot, worldBounds: [-20, -20, 20, 20], draggable: true }
    })
}));
jest.unstable_mockModule('../public/modules/environment/training/mesh.js', () => ({
    createTrainingTerrain: () => Object.assign(new THREE.Group(), {
        userData: { type: 'Учебный полигон: Поле', presetName: 'training-field', draggable: true, trainingLayout: { size: 40 } }
    })
}));
const env = await import('../public/modules/environment/index.js');
const catalog = await import('../public/modules/scene/objects/object-catalog.js');
const { buildSceneExport, openSceneFile } = await import('../public/modules/ui/scene-manager/scene-io.js');

test('grouping from tree selection preserves the landscape and the other object in the export', async () => {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { innerWidth: 800, innerHeight: 600 } });
    try {
        const { clearSceneSelection, groupObjects, toggleMultiSelectObjectById } = await import('../public/modules/scene/objects/object-manager.js');
        env.setupEnvironment(new THREE.Scene());
        const map = new THREE.Group();
        map.userData = { type: 'Кудрово', presetName: 'map-kudrovo', mapVersion: REVISION, worldBounds: [-20, -20, 20, 20], draggable: true };
        const pylon = env.createSceneObjectByType('pylon')!;
        env.envGroup.add(map, pylon);
        const callbacks = { sceneManager: { list: catalog.listSceneObjects } } as UICallbacks;
        const before = buildSceneExport(callbacks);
        expect(before.objects.map(object => object.sceneType)).toEqual(['map-kudrovo', 'pylon']);
        try {
            expect(toggleMultiSelectObjectById(map.uuid)).toBe(true);
            expect(toggleMultiSelectObjectById(pylon.uuid)).toBe(true);
            groupObjects();
            expect(env.activeSceneLandscape()).toBe(map);
            expect(buildSceneExport(callbacks)).toEqual(before);
        } finally {
            clearSceneSelection();
        }
    } finally {
        Reflect.deleteProperty(globalThis, 'window');
    }
});

test('object deletion disposes instance buffers for every nested InstancedMesh', () => {
    const root = new THREE.Group();
    const instances = [0, 1, 2].map(() => new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 1));
    const releases = instances.map(mesh => {
        const release = jest.fn();
        mesh.setColorAt(0, new THREE.Color('white'));
        mesh.addEventListener('dispose', release);
        return release;
    });
    root.add(new THREE.Group().add(...instances));
    disposeObjectHierarchyResources(root);
    for (const release of releases) expect(release).toHaveBeenCalledTimes(1);
});

test('a failed map fetch keeps the stored scene until the user successfully chooses another landscape', async () => {
    const session = await import('../public/modules/app/scene-session.js');
    const stored = JSON.stringify({ version: 1, savedAt: 123, objects: [{ sceneType: 'map-kudrovo', mapVersion: REVISION }], drones: {} });
    let raw = stored;
    const page = Object.assign(new EventTarget(), { setInterval: jest.fn(), setTimeout, clearTimeout });
    Object.defineProperties(globalThis, {
        window: { configurable: true, value: page },
        document: { configurable: true, value: Object.assign(new EventTarget(), { getElementById: () => null }) },
        localStorage: { configurable: true, value: { getItem: () => raw, setItem: (key: string, value: string) => {
            expect(key).toBe(SCENE_SESSION_KEY);
            raw = value;
        } } }
    });
    // Let the lazily imported map module finish before the failed request settles.
    await import('../public/modules/environment/kudrovo/scene.js');
    const fetch = jest.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('offline'));
    try {
        env.setupEnvironment(new THREE.Scene());
        const callbacks = { sceneManager: { list: catalog.listSceneObjects } } as UICallbacks;
        await session.initializeSceneSession(callbacks);
        page.dispatchEvent(new Event('pagehide'));
        expect(raw).toBe(stored);

        const { addObject, clearSceneSelection } = await import('../public/modules/scene/objects/object-manager.js');
        expect(addObject('training-field', { replaceTraining: true })).toBeTruthy();
        session.saveSceneSessionNow();
        expect(JSON.parse(raw).savedAt).not.toBe(123);
        clearSceneSelection();
    } finally {
        fetch.mockRestore();
        for (const key of ['window', 'document', 'localStorage']) Reflect.deleteProperty(globalThis, key);
    }
});

test('opening an old scene file uses the published map and preserves the placed objects', async () => {
    const snapshot = '2026-12-01T10:00:00Z';
    const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({
        version: 1, snapshot, extent: [{}], buildings: [{}]
    }));
    try {
        await prepareKudrovo(REVISION);
        await expect(prepareKudrovo('2026-12-02T10:00:00Z')).rejects.toThrow();
        await expect(prepareKudrovo()).resolves.toBeUndefined();
        expect(fetch).toHaveBeenCalledTimes(1);
        env.setupEnvironment(new THREE.Scene());
        let selected: THREE.Object3D | undefined;
        const find = (id: string) => env.envGroup.children.find(obj => obj.uuid === id);
        const manager: Partial<NonNullable<UICallbacks['sceneManager']>> = {
            list: catalog.listSceneObjects,
            add: type => env.addObjectToScene(type)?.uuid ?? null,
            select: id => !!(selected = find(id)),
            remove: id => !!find(id)?.removeFromParent(),
            clearSelection: () => { selected = undefined; },
            setTransform: (p, r, s) => {
                if (!selected) return false;
                selected.position.set(p.x, p.y, p.z);
                selected.rotation.set(r.x, r.y, r.z);
                selected.scale.set(s.x, s.y, s.z);
                return true;
            }
        };
        const callbacks = { sceneManager: manager } as UICallbacks;
        const position = { x: 7, y: 8, z: 0 };
        const old = JSON.stringify({ format: 'pioneer-scene', version: 3, objects: [
            { sceneType: 'map-kudrovo', mapVersion: REVISION },
            { sceneType: 'pylon', position }
        ] });
        expect(openSceneFile(callbacks, old)).toEqual({ added: 2, failed: 0 });
        expect(buildSceneExport(callbacks).objects).toEqual([
            expect.objectContaining({ sceneType: 'map-kudrovo', mapVersion: snapshot }),
            expect.objectContaining({ sceneType: 'pylon', position })
        ]);
    } finally {
        fetch.mockRestore();
    }
});
