import { jest } from '@jest/globals';
import * as THREE from 'three';
import type { UICallbacks } from '../public/modules/ui/index.js';
import { generateTrainingLayout, HISTORICAL_TRAINING_SEED, TRAINING_GENERATOR_VERSION } from '../public/modules/environment/training/layout.js';
import { addWorldSurfaces } from '../public/modules/environment/training/world-surfaces.js';
import { DEFAULT_VEHICLE_CONFIG } from '../public/modules/environment/obstacles/vehicles.js';
import { FPV_CUBE_MAX_HEIGHT } from '../public/modules/shared/fpv-cube-geometry.js';
import { droneHull, hasMessages, sendMessage, setDroneHull } from '../public/modules/world/mailbox.js';

jest.unstable_mockModule('../public/modules/environment/ground.js', () => ({ createGround() {} }));
const env = await import('../public/modules/environment/index.js');
const { listSceneObjects } = await import('../public/modules/scene/objects/object-catalog.js');
const { applySceneImport, buildSceneExport, openSceneFile, parseSceneImport } = await import('../public/modules/ui/scene-manager/scene-io.js');
const { resetWorld, startWorldSession, updateWorld, worldTrafficCars } = await import('../public/modules/world/runtime.js');

test('reset clears drone addresses and inboxes in a scene without a training map', () => {
    env.setupEnvironment(new THREE.Scene());
    startWorldSession();
    setDroneHull('student', 42);
    sendMessage(droneHull('teacher'), 42, 'previous run');
    expect(hasMessages(42)).toBe(true);
    resetWorld();
    expect(hasMessages(42)).toBe(false);
    expect(droneHull('student')).toBe(1);
});

test('opening a saved scene twice replaces the terrain and keeps transforms; a new map changes the runtime network', () => {
    env.setupEnvironment(new THREE.Scene());
    const ground = new THREE.Group();
    env.envGroup.add(ground);
    let selected: THREE.Object3D | undefined;
    const manager: Partial<NonNullable<UICallbacks['sceneManager']>> = {
        list: listSceneObjects,
        add(type, options) {
            if (type === 'pylon') throw new Error('Failed to build object');
            const seed = options?.trainingPlan?.seed ?? options?.trainingSeed ?? 7;
            const map = new THREE.Group(), layout = options?.trainingPlan ?? generateTrainingLayout({ seed, profile: 'markers', size: 240 });
            layout.profile = 'city';
            if (!options?.trainingPlan) layout.paths.push({ id: 'main', kind: 'road', label: 'Main', width: 6, points: [{ x: -110, y: seed }, { x: 110, y: seed }] });
            map.userData = { type: 'Учебный полигон: Большой город', draggable: true, trainingLayout: layout };
            addWorldSurfaces(map, layout);
            for (const [type, x, y] of [['house', seed + 10, 2], ['aruco', seed, 8]] as const) {
                const prop = new THREE.Group(); prop.name = type; prop.position.set(x, y, .01); map.add(prop);
            }
            const obj = type === 'training-city' ? map : Object.assign(new THREE.Group(), { userData: { type: 'Ворота', draggable: true } });
            env.envGroup.add(obj);
            return obj.uuid;
        },
        select(id) { selected = env.envGroup.children.find(child => child.uuid === id); return !!selected; },
        clearSelection() { selected = undefined; },
        remove(id) { return !!env.envGroup.children.find(child => child.uuid === id)?.removeFromParent(); },
        setTransform(p, r, s) {
            if (!selected) return false;
            selected.position.set(p.x, p.y, p.z); selected.rotation.set(r.x, r.y, r.z); selected.scale.set(s.x, s.y, s.z);
            return true;
        }
    };
    const callbacks = { sceneManager: manager } as UICallbacks;
    manager.add!('training-city', { trainingSeed: 7 });
    const coords = () => env.activeTrainingTerrain()!.children.filter(c => c.name === 'house' || c.name === 'aruco').map(c => c.position.toArray());
    const original = coords();
    const saved = buildSceneExport(callbacks);
    expect(saved.objects[0].trainingPlan?.seed).toBe(7);
    startWorldSession();
    try {
        for (let i = 0; i < 2; i++) {
            expect(openSceneFile(callbacks, JSON.stringify(saved))).toEqual({ added: 1, failed: 0 });
            const maps = env.envGroup.children.filter(c => c.userData.trainingLayout);
            expect(maps).toHaveLength(1);
            expect(maps[0].children.filter(c => c.userData.trainingGround)).toHaveLength(1);
            expect(maps[0].children.filter(c => c.userData.worldPathId === 'main')).toHaveLength(1);
            expect(coords()).toEqual(original);
        }
        updateWorld(.01);
        const previous = env.activeTrainingTerrain();
        expect(previous!.children.some(c => c.userData.worldRuntime)).toBe(true);
        expect(() => openSceneFile(callbacks, '{')).toThrow();
        expect(() => openSceneFile(callbacks, JSON.stringify({ ...saved, objects: [{ sceneType: 'gate', position: { x: 'bad' } }] }))).toThrow();
        expect(env.activeTrainingTerrain()).toBe(previous);
        const beforeFailure = [...env.envGroup.children];
        expect(() => openSceneFile(callbacks, JSON.stringify({
            ...saved, objects: [...saved.objects, { sceneType: 'pylon' }]
        }))).toThrow('Failed to build object');
        expect(env.envGroup.children).toEqual(beforeFailure);
        expect(env.activeTrainingTerrain()).toBe(previous);
        expect(env.envGroup.children).toContain(ground);
        const first = worldTrafficCars();
        expect(first.length).toBeGreaterThan(0);
        expect(first.every(car => Math.abs(car.y - 7) <= 3)).toBe(true);
        const { trainingPlan: _, ...rest } = saved.objects[0];
        const next = { ...saved, version: 2, objects: [{ ...rest, trainingSeed: 45 }] };
        openSceneFile(callbacks, JSON.stringify(next));
        updateWorld(.01);
        expect(previous!.children.some(c => c.userData.worldRuntime)).toBe(false);
        expect(env.activeTrainingTerrain()!.children.some(c => c.userData.worldRuntime)).toBe(true);
        const traffic = worldTrafficCars();
        expect(traffic.length).toBeGreaterThan(0);
        expect(traffic.every(car => Math.abs(car.y - 45) <= 3)).toBe(true);
        const props = parseSceneImport(JSON.stringify({ ...saved, objects: [{ ...rest, sceneType: 'gate' }] }));
        expect(applySceneImport(callbacks, props).added).toBe(1);
        expect(env.activeTrainingTerrain()!.userData.trainingLayout.seed).toBe(45);
    } finally {
        resetWorld();
    }
});

test('saved plan and stable component IDs preserve edited houses and markers with new decorations', () => {
    env.setupEnvironment(new THREE.Scene());
    const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => ({ getContext: () => null }) } });
    try {
        let selected: THREE.Object3D | undefined;
        let insertDecoration = false;
        const manager: Partial<NonNullable<UICallbacks['sceneManager']>> = {
            list: listSceneObjects,
            add(type, options) {
                return env.addObjectToScene(type, null, options, obj => {
                    if (!insertDecoration) return;
                    const deco = new THREE.Mesh();
                    obj.add(deco);
                    obj.children.unshift(obj.children.pop()!);
                    obj.children.forEach((child, index) => { child.userData.legacyPresetSlot = index; });
                })?.uuid ?? null;
            },
            select(id) { selected = env.envGroup.getObjectByProperty('uuid', id); return !!selected; },
            clearSelection() { selected = undefined; },
            remove(id) { return !!env.envGroup.getObjectByProperty('uuid', id)?.removeFromParent(); },
            setTransform(p, r, s) {
                if (!selected) return false;
                selected.position.set(p.x, p.y, p.z); selected.rotation.set(r.x, r.y, r.z); selected.scale.set(s.x, s.y, s.z);
                return true;
            }
        };
        const callbacks = { sceneManager: manager } as UICallbacks;
        const plan = generateTrainingLayout({ profile: 'city', size: 240, density: .8, seed: 0 });
        manager.add!('training-city', { trainingPlan: plan });
        const terrain = env.activeTrainingTerrain()!;
        expect(terrain.userData.trainingLayout).toBe(plan);
        const houses = terrain.children.filter(child => /^prop:(building|house):/.test(child.userData.presetObjectId));
        const [moved, removed, neighbour] = houses;
        const neighbourPosition = neighbour.position.toArray();
        moved.position.x += 2;
        removed.removeFromParent();
        const road = terrain.children.find(child => child.userData.featureKind === 'road')!;
        manager.add!('car', { vehicle: {
            ...DEFAULT_VEHICLE_CONFIG.car, routeId: road.uuid, marker: { ...DEFAULT_VEHICLE_CONFIG.car.marker, enabled: false }
        } });
        manager.add!('fpv-cube', { fpvCubeHeight: FPV_CUBE_MAX_HEIGHT });
        const points = [{ x: 0.123456, y: 0.234567, z: 0.345678 }, { x: 4.56789, y: 5.67891, z: 0.456789 }];
        manager.add!('road', { points });
        const file = buildSceneExport(callbacks);
        expect(file.objects[0].trainingPlan).toMatchObject({
            profile: 'city', size: 240, density: .8, seed: 0, generatorVersion: TRAINING_GENERATOR_VERSION
        });
        expect(file.objects[0].removedComponents).toContain(removed.userData.presetObjectId);
        expect(file.objects[0].components!.map(c => c.id)).toContain('marker:10');
        // Simulate an older generator version without a compatible algorithm.
        const oldPlan = { ...plan, generatorVersion: 99 };
        file.objects[0].trainingPlan = oldPlan;
        insertDecoration = true;
        expect(openSceneFile(callbacks, JSON.stringify(file))).toEqual({ added: 4, failed: 0 });
        const loaded = env.activeTrainingTerrain()!;
        const byId = (id: string) => loaded.children.find(child => child.userData.presetObjectId === id);
        expect(JSON.stringify(loaded.userData.trainingLayout)).toBe(JSON.stringify(oldPlan));
        expect(byId(moved.userData.presetObjectId)?.position.toArray()).toEqual(moved.position.toArray());
        expect(byId(removed.userData.presetObjectId)).toBeUndefined();
        expect(byId(neighbour.userData.presetObjectId)?.position.toArray()).toEqual(neighbourPosition);
        const vehicle = env.envGroup.children.find(child => child.userData.vehicle)!.userData.vehicle;
        const restoredRoad = byId(road.userData.presetObjectId)!;
        expect(restoredRoad.uuid).not.toBe(road.uuid);
        expect(vehicle.routeId).toBe(restoredRoad.uuid);
        expect(env.envGroup.children.find(child => child.userData.fpvCubeHeight)?.userData.fpvCubeHeight).toBe(FPV_CUBE_MAX_HEIGHT);
        expect(env.envGroup.children.find(child => child.userData.supportsPoints)?.userData.points).toEqual(points);
        expect(loaded.children.filter(child => child.userData.presetObjectId?.startsWith('marker:'))).toHaveLength(4);
        expect(loaded.children[0]).toBeInstanceOf(THREE.Mesh);
        expect(openSceneFile(callbacks, JSON.stringify({ format: 'pioneer-scene', version: 2, objects: [{ sceneType: 'training-markers' }] })))
            .toEqual({ added: 1, failed: 0 });
        expect(env.activeTrainingTerrain()!.userData.trainingLayout.seed).toBe(HISTORICAL_TRAINING_SEED);
        const oldCube = { sceneType: 'fpv-cube', scale: { x: 1.2, y: 1.2, z: 1.2 } };
        expect(openSceneFile(callbacks, JSON.stringify({ format: 'pioneer-scene', version: 2, objects: [oldCube] })))
            .toEqual({ added: 1, failed: 0 });
        const cubeHeight = () => new THREE.Box3().setFromObject(env.envGroup.children.find(c => c.userData.fpvCubeHeight)!).max.z;
        const oldHeight = 1.05 * (0.56854 / 0.29) * 1.2;
        expect(cubeHeight()).toBeCloseTo(oldHeight, 5);
        const resaved = buildSceneExport(callbacks);
        expect(resaved.objects[0].fpvCubeHeight).toBe(1.05);
        openSceneFile(callbacks, JSON.stringify(resaved));
        expect(cubeHeight()).toBeCloseTo(oldHeight, 5);
    } finally {
        if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
        else Reflect.deleteProperty(globalThis, 'document');
    }
});
