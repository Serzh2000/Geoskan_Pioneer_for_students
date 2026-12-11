import * as THREE from 'three';
import { loadCityPedestrian, type AnimatedPedestrian } from './animated-pedestrian.js';

// Fixed adult cast for the lessons. Consecutive seeds give different people;
// opening an exercise needs only these GLBs, without an extra catalogue request.
const cast = [
    { id: 'C097', height: 1.71 },
    { id: 'C035', height: 1.74 },
    { id: 'C101', height: 1.75 },
];

type Subject = { ready: Promise<boolean>; cancel(): void; actor?: AnimatedPedestrian };
const subjects = new WeakMap<THREE.Object3D, Subject>();

// In the city rig each arm bone points along its local +Y. Set its twist as
// well as its direction so the elbow bends in the same plane as the palm.
function orient(bone: THREE.Bone, axis: THREE.Vector3, along: THREE.Vector3) {
    const y = along.normalize(), z = new THREE.Vector3().crossVectors(axis, y).normalize();
    const x = new THREE.Vector3().crossVectors(y, z);
    const world = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
    const parent = bone.parent!.getWorldQuaternion(new THREE.Quaternion());
    bone.quaternion.copy(parent.invert().multiply(world));
}

function stand(actor: AnimatedPedestrian, handsUp: boolean) {
    // Pose once in the detached actor frame (+X forward, +Z up). Talk starts
    // with relaxed open fingers; Idle closes them into fists.
    actor.update(handsUp ? 'talk' : 'idle', 0, 0, 0, undefined, { phase: 0 });
    if (!handsUp) return;
    for (const side of [0, 1] as const) {
        const hand = actor.getHand?.(side), elbow = hand?.parent, arm = elbow?.parent;
        if (!hand || !(elbow instanceof THREE.Bone) || !(arm instanceof THREE.Bone)) {
            throw new Error('Training pedestrian is missing an arm');
        }
        const sign = side === 0 ? -1 : 1;
        arm.parent!.rotateX(.15); // Lift the collarbone with the upper arm.
        const upper = new THREE.Vector3(.16, sign, .38);
        const lower = new THREE.Vector3(.12, -.22 * sign, 1);
        const hinge = new THREE.Vector3().crossVectors(upper, lower);
        orient(arm, hinge, upper);
        orient(elbow, hinge, lower);
        orient(hand, new THREE.Vector3(sign, 0, 0), new THREE.Vector3(.02, -.12 * sign, 1));
    }
    actor.root.updateMatrixWorld(true);
}

async function attach(root: THREE.Group, seed: number, handsUp: boolean) {
    const item = cast[THREE.MathUtils.euclideanModulo(Math.trunc(seed) || 0, cast.length)];
    let actor: AnimatedPedestrian | undefined;
    try {
        actor = await loadCityPedestrian(item);
        const subject = subjects.get(root);
        if (!subject) { actor.dispose(); return false; }
        stand(actor, handsUp);
        actor.root.traverse(node => { node.userData.collidable = false; });
        subject.actor = actor;
        root.add(actor.root);
        Object.assign(root.userData, { animatedPedestrian: true, cityPedestrianId: item.id });
        return true;
    } catch (error) {
        actor?.dispose();
        if (subjects.has(root)) console.warn('Не удалось загрузить учебного пешехода ' + item.id, error);
        return false;
    }
}

/** A stable scene object, including while its GLB loads or the editor parks the scene. */
export function createTrainingPedestrian(seed: number, handsUp = false): THREE.Group {
    const root = new THREE.Group();
    Object.assign(root.userData, { person: true, role: 'civilian', actorRole: 'civilian', collidable: false });
    // Object3D.clone copies a SkinnedMesh's skeleton by reference. Duplicate the
    // editor metadata and transform now, and let the loader clone a fresh rig.
    root.clone = function () {
        const copy = createTrainingPedestrian(seed, handsUp).copy(this, false);
        delete copy.userData.animatedPedestrian;
        delete copy.userData.cityPedestrianId;
        return copy;
    };
    let cancel!: () => void;
    const ready = new Promise<boolean>(resolve => {
        cancel = () => resolve(false);
        void attach(root, seed, handsUp).then(resolve);
    });
    subjects.set(root, { ready, cancel });
    return root;
}

export function isTrainingPedestrian(root: THREE.Object3D): boolean {
    return subjects.has(root);
}

export function trainingPedestrianReady(root: THREE.Object3D): Promise<boolean> {
    return subjects.get(root)?.ready ?? Promise.resolve(false);
}

/** Wait only for the exercise being run, ignoring parked, hidden or deleted subjects. */
export async function ensureTrainingPedestrians(root: THREE.Object3D | null | undefined): Promise<void> {
    if (!root) return;
    const people: THREE.Object3D[] = [];
    root.traverseVisible(node => { if (isTrainingPedestrian(node)) people.push(node); });
    if (!people.length) return;
    const loaded = await Promise.all(people.map(trainingPedestrianReady));
    if (loaded.every(Boolean)) return;
    // A scene may have been replaced while the shared asset was in flight.
    root.traverseVisible(node => {
        if (isTrainingPedestrian(node) && loaded[people.indexOf(node)] === false) {
            throw new Error('Не удалось загрузить пешеходов для задания. Проверьте подключение и откройте сцену заново.');
        }
    });
}

/** For permanent deletion only. The GLB loader owns the shared geometry, textures and materials. */
export function disposeTrainingPedestrian(root: THREE.Object3D): void {
    const subject = subjects.get(root);
    if (!subject) return;
    subjects.delete(root);
    subject.cancel();
    subject.actor?.dispose();
    delete root.userData.animatedPedestrian;
    delete root.userData.cityPedestrianId;
}
