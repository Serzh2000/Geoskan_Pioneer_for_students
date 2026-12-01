import * as THREE from 'three';
import { TRAIN_CARS, createTownAsset } from '../public/modules/environment/obstacles/town-ru.js';
import { createVehicleMesh, VEHICLE_UNIT_NAME } from '../public/modules/environment/obstacles/vehicles.js';
import { createLandscapeAsset } from '../public/modules/environment/training/landscape-assets.js';

beforeAll(() => {
    (globalThis as { document?: unknown }).document = { createElement: () => ({ width: 0, height: 0, getContext: () => null }) };
});

const boundsOf = (object: THREE.Object3D) => { object.updateMatrixWorld(true); return new THREE.Box3().setFromObject(object); };

describe('Russian town models', () => {
    it('the Orthodox church keeps the footprint of the old church, door to -Y, cross at the top of the bell tower', () => {
        const church = createLandscapeAsset('Church');
        church.remove(church.userData.lodProxy);
        const b = boundsOf(church);
        expect(b.min.x).toBeGreaterThan(-3.8); expect(b.max.x).toBeLessThan(3.8);
        expect(b.min.y).toBeGreaterThan(-7.45); expect(b.max.y).toBeLessThan(6.35);
        expect(b.min.z).toBeGreaterThan(-.01); expect(b.max.z).toBeCloseTo(18.5, 0);
        expect(church.userData.lodProxy).toBeDefined();
    });

    it('train cars are real scale, standing on the rail, flat roof under the marker', () => {
        for (const name of ['EmuHead', 'EmuCar'] as const) {
            const b = boundsOf(createTownAsset(name));
            expect(b.max.x - b.min.x).toBeCloseTo(TRAIN_CARS[name].length, 1);
            expect(b.max.y - b.min.y).toBeLessThan(3.5);
            expect(b.min.z).toBeGreaterThan(-.01);
            expect(b.max.z).toBeLessThan(5);
            expect(TRAIN_CARS[name].roofZ).toBeCloseTo(4.25, 2);
        }
    });

    it('a train is a head car, motor cars and a head car turned round at the tail', () => {
        const train = createVehicleMesh('train', { wagons: 2 });
        const units = train.children.filter(c => c.name === VEHICLE_UNIT_NAME);
        expect(units.map(u => u.userData.unitLength)).toEqual([21, 20, 21]);
        // The tail cab looks backwards: its nose (the lamps) is at -X of the unit.
        const lamps = (unit: THREE.Object3D) => { let x = 0; unit.updateMatrixWorld(true); unit.traverse(n => { if (n instanceof THREE.Mesh && (n.material as THREE.Material).name === 'emu_lamp') x = boundsOf(n).getCenter(new THREE.Vector3()).x - unit.position.x; }); return x; };
        expect(lamps(units[0])).toBeGreaterThan(5);
        expect(lamps(units[2])).toBeLessThan(-5);
        // Marker on the lead car's roof.
        const marker = units[0].getObjectByName('vehicle-roof-marker')!;
        expect(marker.position.z).toBeGreaterThan(4.25);
    });

    it('a single-wagon train ends with a cab', () => {
        const units = createVehicleMesh('train', { wagons: 1 }).children.filter(c => c.name === VEHICLE_UNIT_NAME);
        expect(units.map(u => u.userData.unitLength)).toEqual([21, 21]);
    });
});
