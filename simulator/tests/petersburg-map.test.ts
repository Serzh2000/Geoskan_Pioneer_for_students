import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { createPreparedPetersburg, preparePetersburg } from '../public/modules/environment/kudrovo/loader.js';
import { mapCollision, solidMaps } from '../public/modules/environment/kudrovo/spatial.js';
import { FacadeRelief } from '../public/modules/environment/kudrovo/facade-relief.js';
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

function checkPalaceWindows(map: THREE.Group) {
    const relief = map.children.find((child): child is FacadeRelief => child instanceof FacadeRelief);
    expect(relief).toBeDefined();
    // OSM r69424, the long face of the Winter Palace facing the Neva. Its
    // three floors and 3.4 m bays are the actual UV projection of the shell.
    const start = new THREE.Vector3(-135, 144.69, 0);
    const along = new THREE.Vector3(-179.51, 112.27, 0).sub(start);
    const stride = along.length() / Math.round(along.length() / 3.4);
    along.normalize();
    const outward = new THREE.Vector3(along.y, -along.x, 0);
    const at = (texel: number, floor: number, row: number) => start.clone()
        .addScaledVector(along, (8 + texel / 32) * stride).setZ((floor + 1 - row / 32) * 22 / 3);
    const camera = new THREE.PerspectiveCamera();
    camera.position.copy(at(16, 1, 16)).addScaledVector(outward, 4);
    camera.updateMatrixWorld();
    for (let i = 0; i < 5; i++) relief!.update(camera);
    const meshes: THREE.Mesh[] = [];
    relief!.traverseVisible(child => { if (child instanceof THREE.Mesh) meshes.push(child); });
    const depth = (x: number, floor: number, row: number) => {
        const origin = at(x, floor, row).addScaledVector(outward, 1);
        const [hit] = new THREE.Raycaster(origin, outward.clone().negate(), 0, 1).intersectObjects(meshes);
        return 1 - hit.distance;
    };
    // The atlas reserves x = 8..24 and rows 5..28 downstairs, 5..22 upstairs.
    for (const floor of [0, 1, 2]) {
        expect(depth(7.9, floor, 16)).toBeCloseTo(.17, 4);
        expect(depth(8.2, floor, 16)).toBeCloseTo(.065, 4);
        expect(depth(12, floor, 16)).toBeCloseTo(.02, 4);
        expect(depth(24.1, floor, 16)).toBeCloseTo(.17, 4);
        expect(depth(12, floor, 25)).toBeCloseTo(floor ? .17 : .02, 4);
    }
    expect(relief!.userData.triangles).toBeLessThanOrEqual(52_000);
    expect(relief!.children.filter(child => child.visible).length).toBeLessThanOrEqual(10);
    camera.position.z = 150;
    camera.updateMatrixWorld();
    relief!.update(camera);
    expect(relief!.userData.triangles).toBe(0);
}

test('Petersburg lazy load builds the fixed OSM district with terrain and physical structures', async () => {
    expect(createPreparedPetersburg()).toBeUndefined();
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'document', {
        configurable: true,
        value: { createElement: () => ({
            width: 0, height: 0,
            getContext() {
                return this.width === 2048 && this.height === 2048 ? {
                    save() {}, restore() {}, translate() {}, fillRect() {}, createLinearGradient() { return { addColorStop() {} }; }
                } : null;
            }
        }), createElementNS: () => new EventTarget() }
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
        checkPalaceWindows(map);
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
