import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { createPreparedPetersburg, preparePetersburg } from '../public/modules/environment/kudrovo/loader.js';
import { mapCollision, solidMaps } from '../public/modules/environment/kudrovo/spatial.js';
import { PETERSBURG_DATUM, PETERSBURG_MAP } from '../public/modules/environment/petersburg-datum.js';
import { parseSceneSession } from '../public/modules/app/scene-session-data.js';
import { parseSceneImport } from '../public/modules/ui/scene-manager/scene-file-format.js';

test('all packaged building outlines and courtyard rings have the winding required by the mesh generator', () => {
    const path = new URL('../public/assets/maps/petersburg/district.json', import.meta.url);
    const { buildings } = JSON.parse(readFileSync(path, 'utf8')) as { buildings: { id: string; rings: [number, number][][] }[] };
    const invalid = buildings.filter(({ rings }) => rings.some((ring, index) => {
        const area = ring.slice(1).reduce((sum, [x, y], i) => sum + ring[i][0] * y - ring[i][1] * x, 0);
        return index === 0 ? area <= 0 : area >= 0;
    }));
    expect(invalid.map(building => building.id)).toEqual([]);
});

test('Petersburg lazy load builds the fixed OSM district with terrain and physical structures', async () => {
    expect(createPreparedPetersburg()).toBeUndefined();
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'document', {
        configurable: true,
        value: { createElement: () => ({ getContext: () => null }), createElementNS: () => new EventTarget() }
    });
    try {
        expect(preparePetersburg()).toBe(preparePetersburg());
        await preparePetersburg();
        const map = createPreparedPetersburg()!;
        expect(map.userData.gnssDatum).toEqual(PETERSBURG_DATUM);
        expect(map.userData.tileCount).toBeGreaterThan(2000);
        expect(map.userData.worldBounds[2]-map.userData.worldBounds[0]).toBeGreaterThan(70000);
        expect(map.userData.worldBounds[3]-map.userData.worldBounds[1]).toBeGreaterThan(60000);
        expect(map.userData.districtViews).toHaveLength(19);
        for(const place of map.userData.districtViews) expect(place.point.every(Number.isFinite)).toBe(true);
        expect(map.userData.checkpoints).toEqual([]);
        expect(map.userData.sectionCount).toBeGreaterThan(250);
        map.updateMatrixWorld(true);
        const hitsFromAbove = (x: number, y: number) => new THREE.Raycaster(
            new THREE.Vector3(x, y, 80), new THREE.Vector3(0, 0, -1)
        ).intersectObject(map, true);
        expect(hitsFromAbove(0, 0)[0].point.z).toBeCloseTo(0, 1);
        // The Winter Palace courtyard is open to the sky. Its west wing has a roof at 22 m.
        expect(hitsFromAbove(-35, 109)[0].point.z).toBeLessThan(0.1);
        expect(hitsFromAbove(-110, 90)[0].point.z).toBeCloseTo(22, 1);
        const collides = (x: number, y: number, z: number) =>
            mapCollision(map, solidMaps.get(map)!, [new THREE.Vector3(x, y, z)], 0.12, null);
        expect(collides(-355, 190, 4.3)).toBe(true);
        expect(collides(-355, 190, 7)).toBe(false);
        expect(collides(0, 0, 6)).toBe(false);
        expect(collides(-35, 109, 10)).toBe(false);
        expect(collides(-110, 90, 10)).toBe(true);
    } finally {
        if (previous) Object.defineProperty(globalThis, 'document', previous);
        else Reflect.deleteProperty(globalThis, 'document');
    }
});

test('Petersburg can be exchanged and saved under its own stable scene type', () => {
    const objects = [{ sceneType: PETERSBURG_MAP }];
    expect(parseSceneImport(JSON.stringify({ format: 'pioneer-scene', version: 3, objects })).objects).toEqual(objects);
    expect(parseSceneSession(JSON.stringify({ version: 1, savedAt: 1, objects, drones: {} }))?.objects).toEqual(objects);
    expect(() => parseSceneImport(JSON.stringify({
        format: 'pioneer-scene', version: 3, objects: [...objects, ...objects]
    }))).toThrow();
});
