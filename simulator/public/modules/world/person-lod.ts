import * as THREE from 'three';
import { createPerson, poseNow, type Person } from './actors.js';
import { material, merged, simplifiedSegment, type BodyProfile } from './person-model.js';
import { PersonAccessory } from './person-accessories.js';

export type SilhouetteLod = 1 | 2 | 3;
const PHASES = [0, 12, 6, 4];
const geometryCache = new Map<string, THREE.BufferGeometry[]>();
const segments = (person: Person) => {
    const result: Array<{ mesh: THREE.Mesh; key: string }> = [];
    person.body.traverse(obj => {
        if (!(obj as THREE.Mesh).isMesh) return;
        const mesh = obj as THREE.Mesh, name = mesh.name;
        const side = person.legs.some(leg => leg.getObjectById(mesh.id)) ?
            (person.legs[0].getObjectById(mesh.id) ? '_R' : '_L') :
            person.arms.some(arm => arm.getObjectById(mesh.id)) ?
                (person.arms[0].getObjectById(mesh.id) ? '_R' : '_L') : '';
        result.push({ mesh, key: name + side });
    });
    return result;
};

export function prepareSilhouettes(person: Person, seed: number) {
    const outfit = person.outfit!;
    const profile = outfit.split('_')[0] as BodyProfile;
    return ([1, 2, 3] as const).map(lod => {
        // Keep the outfit choice (the stroller preset selects the trench coat) at every distance.
        const stride = lod === 1 || person.stride === 'stroller' ? person.stride : undefined;
        const key = [outfit, lod, stride].join(':');
        let frames = geometryCache.get(key);
        if (!frames) {
            const model = createPerson('civilian', seed, { profile, stride, scale: 1, outfit });
            const parts = segments(model).map(({ mesh, key }) => ({ mesh, detail: simplifiedSegment(outfit, key, lod) }));
            const accessory = stride === 'stroller' ? new PersonAccessory('Stroller') : undefined;
            const phases = PHASES[lod];
            frames = [];
            for (let frame = 0; frame < phases + 2; frame++) {
                model.phase = frame / phases * 2 * Math.PI;
                model.motion.vs = frame < phases ? 1.4 : 0;
                model.motion.init = false;
                const seated = frame === phases + 1;
                poseNow(model, frame < phases ? 'walk' : seated ? 'sit' : 'idle', 0, 1, seated ? .489 : undefined);
                if (accessory && !seated) accessory.update(model, () => 0);
                model.root.updateMatrixWorld(true);
                frames.push(merged(parts.map(({ mesh, detail }) => detail.clone().applyMatrix4(mesh.matrixWorld))));
            }
            geometryCache.set(key, frames);
        }
        return frames;
    });
}

/** One draw per visible outfit and phase at each distant LOD. Only occupied batches are uploaded. */
export function crowdSilhouettes(group: THREE.Group, capacity: number) {
    const batches = new Map<THREE.BufferGeometry, THREE.InstancedMesh>();
    const active: THREE.InstancedMesh[] = [];
    const transform = new THREE.Matrix4(), scale = new THREE.Vector3();
    return {
        begin() {
            for (const batch of active) { batch.count = 0; batch.visible = false; }
            active.length = 0;
        },
        select(frames: THREE.BufferGeometry[][], lod: SilhouetteLod, phase: number, walking: boolean, seated: boolean) {
            const phases = PHASES[lod];
            const index = walking ? Math.floor(((phase / (2 * Math.PI)) % 1) * phases) : seated ? phases + 1 : phases;
            const g = frames[lod - 1][index];
            let batch = batches.get(g);
            if (!batch) {
                batch = new THREE.InstancedMesh(g, material, capacity);
                batch.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
                batch.userData.collidable = false;
                batch.frustumCulled = false;
                batch.count = 0;
                batches.set(g, batch);
                group.add(batch);
            }
            return batch;
        },
        add(batch: THREE.InstancedMesh, person: Person) {
            if (batch.count === 0) { batch.visible = true; active.push(batch); }
            transform.compose(person.root.position, person.root.quaternion, scale.setScalar(person.scale));
            batch.setMatrixAt(batch.count++, transform);
        },
        end() { for (const batch of active) batch.instanceMatrix.needsUpdate = true; },
        dispose() { for (const batch of batches.values()) batch.dispose(); },
    };
}
