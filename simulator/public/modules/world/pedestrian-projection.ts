import type * as THREE from 'three';
import type { CityMotion } from './city-crowd-batch.js';

// The renderer already stores the full transform on the batch. Keep just the lookup
// and animation inputs here. Projecting vertices is work for an active sensor only.
export type BakedPedestrian = {
    mesh: THREE.BatchedMesh | THREE.InstancedMesh;
    slot: number;
    geometry: THREE.BufferGeometry;
    height: number;
    mode: CityMotion;
    phase: number;
};

const bindings = new WeakMap<THREE.Object3D, BakedPedestrian>();

export function bindBakedPedestrian(actor: THREE.Object3D, mesh: BakedPedestrian['mesh'], slot: number,
    geometry: THREE.BufferGeometry, height: number, mode: CityMotion, phase: number) {
    const current = bindings.get(actor);
    if (!current || current.mesh !== mesh || current.geometry !== geometry) {
        bindings.set(actor, { mesh, slot, geometry, height, mode, phase });
    } else {
        current.slot = slot;
        current.mode = mode;
        current.phase = phase;
    }
}

export function bakedPedestrian(actor: THREE.Object3D) {
    // The renderer clears cityLodId on begin/dispose, including promotion to a live rig.
    return actor.userData.cityLodId ? bindings.get(actor) : undefined;
}
