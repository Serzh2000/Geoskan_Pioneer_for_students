import * as THREE from 'three';
import { BODY_PARTS, BRAKE_DIM, BRAKE_LIT, VEHICLE_MATERIALS, vehicleParts } from './car-model.js';
import { roadWheelZ, type WheelSurface } from './road-vehicle.js';
import type { VehicleKind } from './vehicle-kinds.js';

/*
 * Each vehicle kind shares its body, lights and wheel batches across the fleet.
 * Instance colours carry the paint and the running/braking state of the rear lamps.
 */
export interface FleetCar { id: number; kind: VehicleKind; x: number; y: number; z: number; heading: number; scale: number; speed: number; pitch?: number; surface?: WheelSurface }
export interface Fleet {
    group: THREE.Group;
    /** Poses the cars; `dt` advances wheel rotation and the brake-lamp state. Cars must be the same list every call. */
    update(cars: ReadonlyArray<FleetCar>, dt: number): void;
    dispose(): void;
}

const BRAKE_ON = new THREE.Color(BRAKE_LIT), BRAKE_OFF = new THREE.Color(BRAKE_DIM);

export function createFleet(cars: ReadonlyArray<FleetCar>, colors: ReadonlyArray<number>): Fleet {
    const group = new THREE.Group();
    group.name = 'Машины'; group.userData.collidable = false;
    const kinds = [...new Set(cars.map(c => c.kind))];
    const brakeMaterial = new THREE.MeshBasicMaterial({ name: 'lights_rear', color: 0xffffff });

    type Set = { cars: FleetCar[]; parts: THREE.InstancedMesh[]; wheels: THREE.InstancedMesh; brake: THREE.InstancedMesh; model: ReturnType<typeof vehicleParts> };
    const sets = new Map<VehicleKind, Set>();
    for (const kind of kinds) {
        const mine = cars.filter(c => c.kind === kind), model = vehicleParts(kind);
        const parts = BODY_PARTS.flatMap(name => {
            const geometry = model[name];
            if (!geometry) return [];
            const mesh = new THREE.InstancedMesh(geometry, name === 'taillight' ? brakeMaterial : VEHICLE_MATERIALS[name], mine.length);
            mesh.name = `Машины: ${kind} ${name}`; mesh.frustumCulled = false; mesh.castShadow = name !== 'glass';
            mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
            mesh.userData = { collidable: false, sharedGeometry: true };
            return [mesh];
        });
        const wheels = new THREE.InstancedMesh(model.wheel, VEHICLE_MATERIALS.wheel, mine.length * model.wheels.length);
        wheels.name = `Машины: ${kind} колёса`; wheels.frustumCulled = false; wheels.castShadow = true;
        wheels.userData = { collidable: false, sharedGeometry: true };
        wheels.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        const paint = parts[0], brake = parts.find(mesh => mesh.material === brakeMaterial)!;
        mine.forEach((car, i) => {
            paint.setColorAt(i, new THREE.Color(colors[car.id % colors.length]));
            brake.setColorAt(i, BRAKE_OFF);
        });
        group.add(...parts, wheels);
        sets.set(kind, { cars: mine, parts, wheels, brake, model });
    }

    const spin = new Map<number, number>(), lastSpeed = new Map<number, number>(), braking = new Map<number, boolean>();
    const position = new THREE.Vector3(), quaternion = new THREE.Quaternion(), scale = new THREE.Vector3(), body = new THREE.Matrix4();
    const local = new THREE.Matrix4(), wheel = new THREE.Matrix4(), turn = new THREE.Quaternion(), wheelScale = new THREE.Vector3(1, 1, 1), orientation = new THREE.Quaternion();
    const axis = new THREE.Vector3(0, 1, 0), up = new THREE.Vector3(0, 0, 1), pitch = new THREE.Quaternion();

    const update = (_cars: ReadonlyArray<FleetCar>, dt: number) => {
        for (const set of sets.values()) {
            const model = set.model;
            set.cars.forEach((car, i) => {
                position.set(car.x, car.y, car.z); quaternion.setFromAxisAngle(up, car.heading); scale.setScalar(car.scale);
                quaternion.multiply(pitch.setFromAxisAngle(axis, car.pitch ?? 0));
                body.compose(position, quaternion, scale);
                for (const mesh of set.parts) mesh.setMatrixAt(i, body);
                // The wheel rolls the distance it is driven: speed x dt over its radius (the car is scaled, so is the wheel).
                const radius = model.wheelRadius * car.scale;
                const angle = ((spin.get(car.id) ?? 0) + car.speed * dt / radius) % (Math.PI * 2);
                spin.set(car.id, angle);
                turn.setFromAxisAngle(model.wheelAxis, angle);
                model.wheels.forEach((w, k) => {
                    orientation.multiplyQuaternions(turn, w.orientation);
                    local.compose(w.position, orientation, wheelScale);
                    wheel.multiplyMatrices(body, local);
                    if (car.surface) {
                        const e = wheel.elements;
                        e[14] = roadWheelZ(car.surface, e[12], e[13], car.heading, radius);
                    }
                    set.wheels.setMatrixAt(i * model.wheels.length + k, wheel);
                });
                // Brake lamps: slowing down noticeably, or standing (at a red light or in a queue).
                const previous = lastSpeed.get(car.id) ?? car.speed;
                const on = dt > 0 ? (previous - car.speed) / dt > .6 || car.speed < .25 : braking.get(car.id) ?? false;
                lastSpeed.set(car.id, car.speed);
                if (braking.get(car.id) !== on) {
                    braking.set(car.id, on);
                    set.brake.setColorAt(i, on ? BRAKE_ON : BRAKE_OFF);
                    set.brake.instanceColor!.needsUpdate = true;
                }
            });
            for (const mesh of [...set.parts, set.wheels]) mesh.instanceMatrix.needsUpdate = true;
        }
    };
    for (const set of sets.values()) if (set.parts[0].instanceColor) set.parts[0].instanceColor.needsUpdate = true;
    return {
        group, update,
        dispose() {
            brakeMaterial.dispose();
            for (const set of sets.values()) for (const mesh of [...set.parts, set.wheels]) mesh.dispose();
        }
    };
}
