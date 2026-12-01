import * as THREE from 'three';
import { createMissionAsset } from '../public/modules/environment/obstacles/mission-assets.js';
import { streetGeometry, streetKit } from '../public/modules/environment/obstacles/street-ru.js';
import { createVehicleMesh, rebuildVehicle } from '../public/modules/environment/obstacles/vehicles.js';
import { addIncidentEffect } from '../public/modules/environment/obstacles/buildings/effects.js';
import { getWindowSlots } from '../public/modules/environment/obstacles/buildings/incidents.js';
import { BUILDING_DEPTH, BUILDING_FLOOR_HEIGHT, BUILDING_SCALE } from '../public/modules/environment/obstacles/buildings/shared.js';

describe('Blender mission asset integration', () => {
    test('mission train assets retain metre scale and ground origin', () => {
        for (const [name, length, height] of [['Locomotive', 6.6, 2.7], ['Wagon', 6.2, 2.6]] as const) {
            const bounds = new THREE.Box3().setFromObject(createMissionAsset(name));
            expect(bounds.min.z).toBeGreaterThanOrEqual(-.01);
            expect(bounds.max.z).toBeLessThan(height);
            expect(bounds.max.x - bounds.min.x).toBeLessThan(length);
            expect(bounds.max.x - bounds.min.x).toBeGreaterThan(length - .5);
        }
    });
    test('incidents face outwards on both facades and stay separate from architecture', () => {
        for (const kind of ['thief', 'fire', 'smoke'] as const) {
            for (const outward of [-1, 1]) {
                const building = new THREE.Group();
                const face = outward === 1 ? 'front' : 'back';
                // Окно настоящего здания: эффект масштабирован вместе с ним, допуски тоже в BUILDING_SCALE.
                const slot = getWindowSlots(9, BUILDING_DEPTH, BUILDING_FLOOR_HEIGHT).find((item) => item.floor === 3 && item.face === face && item.window === 2)!;
                addIncidentEffect(building, slot, { floor: 3, face, window: 2, kind });
                const effect = building.children[0];
                const bounds = new THREE.Box3().setFromObject(effect);
                expect(effect.userData.keepSeparate).toBe(true);
                expect(bounds.min.z).toBeGreaterThan(slot.position.z - BUILDING_SCALE);
                expect(outward === 1 ? bounds.min.y : -bounds.max.y).toBeGreaterThan(BUILDING_DEPTH / 2);
                expect(bounds.max.z).toBeGreaterThan(slot.position.z + .4 * BUILDING_SCALE);
            }
        }
    });
});

describe('scene editor sedan', () => {
    const noMarker = { marker: { enabled: false, kind: 'ArUco', id: '7', size: 0.9 } } as const;

    test('stands on the ground, faces +X and seats the default ArUco sheet on the flat roof', () => {
        const [unit] = createVehicleMesh('car', noMarker).children;
        const bounds = new THREE.Box3().setFromObject(unit, true);
        expect(bounds.min.z).toBeCloseTo(0, 5);
        expect(unit.userData.unitLength).toBeCloseTo(4.7, 5);
        expect(unit.userData.unitLength).toBeCloseTo(bounds.max.x - bounds.min.x, 5);
        expect(unit.userData.roofZ).toBeCloseTo(1.45, 5);
        const shell = (name: string) => unit.children.find(node => node instanceof THREE.Mesh && node.material.name === name)!;
        expect(new THREE.Box3().setFromObject(shell('lights_front')).min.x).toBeGreaterThan(0);
        expect(new THREE.Box3().setFromObject(shell('lights_rear')).max.x).toBeLessThan(0);

        const originalDocument = globalThis.document;
        const mockDocument = { createElement: () => ({ width: 0, height: 0, getContext: () => null }) };
        globalThis.document = mockDocument as unknown as Document;
        try {
            const marker = createVehicleMesh('car').getObjectByName('vehicle-roof-marker')!;
            const sheet = new THREE.Box3().setFromObject(marker);
            const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, 0, -1));
            for (const x of [sheet.min.x, sheet.max.x]) {
                for (const y of [sheet.min.y, sheet.max.y]) {
                    ray.ray.origin.set(x, y, sheet.max.z);
                    const [hit] = ray.intersectObject(shell('body'));
                    expect(hit.point.z).toBeCloseTo(unit.userData.roofZ, 5);
                    expect(sheet.min.z - hit.point.z).toBeCloseTo(0.002, 5);
                }
            }
        } finally {
            globalThis.document = originalDocument;
        }
    });

    test('rebuilding a sedan disposes only its own mesh resources', () => {
        const first = createVehicleMesh('car', noMarker);
        const second = createVehicleMesh('car', noMarker);
        const meshes = (root: THREE.Object3D) => {
            const result: THREE.Mesh[] = [];
            root.traverse(node => { if (node instanceof THREE.Mesh) result.push(node); });
            return result;
        };
        const cached = new Set(streetKit.assets.Sedan.map(streetGeometry));
        const firstMeshes = meshes(first);
        const secondMeshes = meshes(second);
        firstMeshes.forEach((mesh, index) => {
            expect(cached.has(mesh.geometry)).toBe(false);
            expect(mesh.geometry).not.toBe(secondMeshes[index].geometry);
            expect(mesh.material).not.toBe(secondMeshes[index].material);
        });
        let disposed = 0;
        firstMeshes.forEach(mesh => mesh.geometry.addEventListener('dispose', () => disposed++));
        rebuildVehicle(first);
        expect(disposed).toBe(firstMeshes.length);
    });
});
