import * as THREE from 'three';
import { simulateDetachedCargoStep } from '../public/modules/physics/cargo-contact.js';
import { updateMagnetGripper } from '../public/modules/physics/magnet-gripper.js';
import { createDroneState } from '../public/modules/core/state.js';
import { OBJECT_TYPE } from '../public/modules/shared/object-types.js';
import {
    DEFAULT_CARGO_PHYSICS_MATERIAL,
    GROUND_PHYSICS_MATERIAL
} from '../public/modules/physics/materials.js';

test('Basic can capture from a mission hover and carries the cargo by its top surface', () => {
    const cargo = new THREE.Group();
    cargo.userData = { type: OBJECT_TYPE.CARGO_SMALL, gripHeight: 0.255 };
    const drone = createDroneState('cargo-test', 'Pioneer', 0, 0, 0.5, 'pioneer-basic');
    drone.magnetGripper.active = true;
    updateMagnetGripper(drone, () => [cargo]);
    expect(drone.magnetGripper.attachedObjectId).toBe(cargo.uuid);
    updateMagnetGripper(drone, () => [cargo]);
    expect(cargo.position.z + cargo.userData.gripHeight).toBeCloseTo(drone.pos.z + 0.015);
    drone.magnetGripper.active = false;
    updateMagnetGripper(drone, () => [cargo]);
    expect(cargo.userData.attachedToDrone).toBeNull();
});

test('the launch-area map and other editable props cannot be picked up by the magnet', () => {
    const map = new THREE.Group();
    map.userData = { type: 'Кудрово', presetName: 'map-kudrovo', draggable: true };
    const cargo = new THREE.Group();
    cargo.userData = { type: OBJECT_TYPE.CARGO_SMALL, gripHeight: 0.255 };
    const drone = createDroneState('cargo-test', 'Pioneer', 0, 0, 0.35, 'pioneer-basic');
    drone.magnetGripper.active = true;
    updateMagnetGripper(drone, () => [map, cargo]);
    drone.pos.x = 2;
    updateMagnetGripper(drone, () => [map, cargo]);
    expect(map.position.toArray()).toEqual([0, 0, 0]);
    expect(drone.magnetGripper.attachedObjectId).toBe(cargo.uuid);
    expect(cargo.position.x).toBe(2);
});

function runUntilGroundContact(initialVelocity: { x: number; y: number; z: number }, cargoMassKg: number) {
    let state = {
        position: { x: 0, y: 0, z: 1.2 },
        velocity: initialVelocity
    };

    for (let i = 0; i < 300; i++) {
        const next = simulateDetachedCargoStep({
            position: state.position,
            velocity: state.velocity,
            dt: 1 / 60,
            airDrag: 0.2,
            cargoMassKg,
            cargoMaterial: DEFAULT_CARGO_PHYSICS_MATERIAL,
            groundMaterial: GROUND_PHYSICS_MATERIAL
        });
        state = {
            position: next.position,
            velocity: next.velocity
        };
        if (next.touchedGround) {
            return next;
        }
    }

    throw new Error('Cargo did not reach the ground within the expected time');
}

describe('Cargo ground contact', () => {
    test.each([0.25, 0.35, 0.75, 1.5])(
        'stops horizontal sliding on impact for cargo mass %s kg',
        (cargoMassKg) => {
            const contact = runUntilGroundContact({ x: 1.6, y: 0.6, z: 0 }, cargoMassKg);

            expect(contact.position.z).toBe(0);
            expect(Math.hypot(contact.velocity.x, contact.velocity.y)).toBeLessThan(0.02);
            expect(Math.abs(contact.velocity.z)).toBeLessThanOrEqual(0.15);
        }
    );

    test.each([
        { x: 1.2, y: 0.2, z: -0.2 },
        { x: 1.8, y: 0.4, z: -1.2 },
        { x: 0.9, y: 0.9, z: -2.2 }
    ])('keeps cargo from sliding after shallow or angled drop %#', (velocity) => {
        const contact = runUntilGroundContact(velocity, 0.35);

        expect(contact.stoppedByStaticFriction).toBe(true);
        expect(Math.hypot(contact.velocity.x, contact.velocity.y)).toBeLessThan(0.02);
    });
});
