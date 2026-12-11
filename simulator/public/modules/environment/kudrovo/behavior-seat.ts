import * as THREE from 'three';
import type { AnimatedPedestrian } from '../../world/animated-pedestrian.js';
import type { HandSide, PilotRig } from './behavior-rig.js';

// The wood of the mapped Bench in yard-ru-v1 has a .489 m top and opens .38 m forward.
export const PILOT_BENCH_TOP = .489;
const sides = [0, 1] as const;
type SkinPart = { mesh: THREE.SkinnedMesh; vertices: number[] };

export function createBenchSeat(model: AnimatedPedestrian, arms: PilotRig) {
    const { root } = model;
    const bone = (name: string) => {
        const joint = root.getObjectByName(name);
        return joint instanceof THREE.Bone ? joint : undefined;
    };
    const pelvis = bone('pelvis');
    const legs = ['r', 'l'].map(side => {
        const thigh = bone(`thigh_${side}`), calf = bone(`calf_${side}`), foot = bone(`foot_${side}`);
        return thigh && calf && foot ? { thigh, calf, foot } : undefined;
    });
    if (!pelvis || !legs[0] || !legs[1]) return undefined;

    const trousers: THREE.SkinnedMesh[] = [];
    const waistSupport: SkinPart[] = [];
    const soles: [SkinPart[], SkinPart[]] = [[], []];
    root.traverse(node => {
        if (!(node instanceof THREE.SkinnedMesh) || Array.isArray(node.material)) return;
        const name = node.material.name;
        if (/\/ trousers$/.test(name)) trousers.push(node);
        if (/^(?:coat|rain) \/ (?:top|lining)$/.test(name)) {
            const joints = node.geometry.getAttribute('skinIndex'), weights = node.geometry.getAttribute('skinWeight');
            const waist = node.skeleton.bones.map(b => b.name === 'pelvis' || b.name === 'spine_01');
            const vertices = [];
            for (let i = 0; i < joints.count; i++) {
                let weight = 0;
                for (let slot = 0; slot < joints.itemSize; slot++) {
                    if (waist[joints.getComponent(i, slot)]) weight += weights.getComponent(i, slot);
                }
                if (weight > .5) vertices.push(i);
            }
            if (vertices.length) waistSupport.push({ mesh: node, vertices });
        }
        if (!/\/ sole$/.test(name)) return;
        const joints = node.geometry.getAttribute('skinIndex'), weights = node.geometry.getAttribute('skinWeight');
        const masks = ['r', 'l'].map(side => node.skeleton.bones.map(b => b.name.endsWith(`_${side}`)));
        for (const side of sides) {
            const vertices = [];
            for (let i = 0; i < joints.count; i++) {
                let weight = 0;
                for (let slot = 0; slot < joints.itemSize; slot++) {
                    if (masks[side][joints.getComponent(i, slot)]) weight += weights.getComponent(i, slot);
                }
                if (weight > .5) vertices.push(i);
            }
            if (vertices.length) soles[side].push({ mesh: node, vertices });
        }
    });
    if (!trousers.length || !soles[0].length || !soles[1].length) return undefined;

    const original = new Map<THREE.Bone, THREE.Quaternion>();
    for (const leg of legs) {
        for (const joint of [leg!.thigh, leg!.calf, leg!.foot]) original.set(joint, joint.quaternion.clone());
    }
    const points: THREE.Vector3[] = [];
    const point = new THREE.Vector3(), local = new THREE.Matrix4(), inverse = new THREE.Matrix4();
    const hip = new THREE.Vector3(), knee = new THREE.Vector3(), ankle = new THREE.Vector3(), target = new THREE.Vector3();
    const reach = new THREE.Vector3(), bend = new THREE.Vector3(), jointTarget = new THREE.Vector3();
    const desired = new THREE.Vector3(), current = new THREE.Vector3(), direction = new THREE.Vector3();
    const down = new THREE.Vector3(), rotation = new THREE.Quaternion(), parentRotation = new THREE.Quaternion();
    const footRotation = new THREE.Quaternion(), start = new THREE.Vector3();
    let set = false;

    function sampleTrousers() {
        let count = 0;
        inverse.copy(root.matrixWorld).invert();
        for (const mesh of trousers) {
            local.multiplyMatrices(inverse, mesh.matrixWorld);
            for (let i = 0; i < mesh.geometry.getAttribute('position').count; i++) {
                const vertex = points[count] ??= new THREE.Vector3();
                count++;
                mesh.getVertexPosition(i, vertex).applyMatrix4(local).add(root.position);
            }
        }
    }

    function soleHeight(side: HandSide, parent: THREE.Object3D) {
        inverse.copy(parent.matrixWorld).invert();
        let height = Infinity;
        for (const { mesh, vertices } of soles[side]) {
            local.multiplyMatrices(inverse, mesh.matrixWorld);
            for (const i of vertices) height = Math.min(height, mesh.getVertexPosition(i, point).applyMatrix4(local).z);
        }
        return height;
    }

    function seatHeight(parent: THREE.Object3D) {
        parent.worldToLocal(pelvis!.getWorldPosition(hip));
        const left = hip.x - .14, right = hip.x + .025;
        const bottom = hip.z - .14, top = hip.z + .045;
        let height = Infinity;
        for (const vertex of points) {
            if (vertex.x > left && vertex.x < right && vertex.z > bottom && vertex.z < top) {
                height = Math.min(height, vertex.z);
            }
        }
        if (Number.isFinite(height)) return height;
        // Long coats can cover the whole pelvis above the trouser legs.
        inverse.copy(parent.matrixWorld).invert();
        for (const { mesh, vertices } of waistSupport) {
            local.multiplyMatrices(inverse, mesh.matrixWorld);
            for (const i of vertices) {
                mesh.getVertexPosition(i, point).applyMatrix4(local);
                if (point.x > left && point.x < right && point.z > bottom && point.z < top) {
                    height = Math.min(height, point.z);
                }
            }
        }
        return height;
    }

    function aim(joint: THREE.Bone, child: THREE.Bone, worldDirection: THREE.Vector3) {
        joint.parent!.getWorldQuaternion(parentRotation).invert();
        desired.copy(worldDirection).applyQuaternion(parentRotation).normalize();
        current.copy(child.position).applyQuaternion(joint.quaternion).normalize();
        joint.quaternion.premultiply(rotation.setFromUnitVectors(current, desired));
    }

    function plantLeg(side: HandSide, parent: THREE.Object3D, floor: number, front: number) {
        const { thigh, calf, foot } = legs[side]!;
        thigh.getWorldPosition(hip);
        calf.getWorldPosition(knee);
        foot.getWorldPosition(ankle);
        foot.getWorldQuaternion(footRotation);
        const upperLength = hip.distanceTo(knee), lowerLength = knee.distanceTo(ankle);
        parent.worldToLocal(target.copy(ankle));
        target.x = Math.max(target.x, front + .078);
        target.z += floor - soleHeight(side, parent);
        parent.localToWorld(target);

        reach.subVectors(target, hip);
        const distance = THREE.MathUtils.clamp(reach.length(), Math.abs(upperLength - lowerLength) + .001,
            upperLength + lowerLength - .001);
        reach.normalize();
        bend.subVectors(knee, hip).addScaledVector(reach, -bend.dot(reach)).normalize();
        const along = (upperLength ** 2 - lowerLength ** 2 + distance ** 2) / (2 * distance);
        jointTarget.copy(reach).multiplyScalar(along).addScaledVector(bend, Math.sqrt(Math.max(0, upperLength ** 2 - along ** 2)));
        aim(thigh, calf, jointTarget);
        aim(calf, foot, reach.multiplyScalar(distance).sub(jointTarget));
        calf.getWorldQuaternion(parentRotation).invert();
        foot.quaternion.copy(parentRotation.multiply(footRotation));
        root.updateMatrixWorld(true);
    }

    function restHand(side: HandSide, parent: THREE.Object3D) {
        const { thigh, calf } = legs[side]!;
        thigh.getWorldPosition(hip);
        calf.getWorldPosition(knee);
        parent.worldToLocal(hip);
        parent.worldToLocal(knee);
        target.copy(hip).lerp(knee, .54);
        // Include the cloth under the palm and the extended fingers.
        let top = -Infinity;
        for (const p of points) {
            if (p.x > target.x - .035 && p.x < target.x + .077 && Math.abs(p.y - target.y) < .039) top = Math.max(top, p.z);
        }
        if (!Number.isFinite(top)) return;
        target.z = top + .024;
        direction.set(knee.x - hip.x, knee.y - hip.y, 0).transformDirection(parent.matrixWorld);
        down.set(0, 0, -1).transformDirection(parent.matrixWorld);
        arms.hold(side, parent.localToWorld(target), direction, down, .02);
    }

    return {
        restore() {
            if (!set) return;
            for (const [joint, quaternion] of original) joint.quaternion.copy(quaternion);
            root.position.copy(start);
            set = false;
        },
        align(ground: number, benchHeight = PILOT_BENCH_TOP) {
            const parent = root.parent;
            if (!parent) return;
            const scale = benchHeight / PILOT_BENCH_TOP, front = .38 * scale, back = -.256 * scale;
            for (const [joint, quaternion] of original) quaternion.copy(joint.quaternion);
            start.copy(root.position);
            set = true;
            parent.updateWorldMatrix(true, false);
            root.updateMatrixWorld(true);
            sampleTrousers();
            const support = seatHeight(parent);
            if (!Number.isFinite(support)) return;
            let kneeX = Infinity;
            for (const leg of legs) kneeX = Math.min(kneeX, parent.worldToLocal(leg!.calf.getWorldPosition(knee)).x);
            root.position.x += Math.max(0, front + .15 - kneeX);
            root.position.z += benchHeight - ground - support;
            root.updateMatrixWorld(true);
            for (const side of sides) plantLeg(side, parent, -ground + .005, front);
            sampleTrousers();
            // Planting the feet bends the trousers again at the front plank.
            // Keep contact at the top of the wood after that deformation.
            const top = benchHeight - ground;
            let clearance = 0;
            for (const vertex of points) {
                if (vertex.x > back && vertex.x < front && vertex.z > top - .08) {
                    clearance = Math.max(clearance, top - vertex.z);
                }
            }
            if (clearance > .005) {
                root.position.z += Math.min(.015, clearance);
                root.updateMatrixWorld(true);
                for (const side of sides) plantLeg(side, parent, -ground + .005, front);
                sampleTrousers();
            }
            // Move the lower thighs past the front board without lifting the hips off the seat.
            parent.worldToLocal(pelvis.getWorldPosition(hip));
            let forward = 0;
            let deepOverlap = false;
            for (const vertex of points) {
                if (vertex.x > front - .15 && vertex.x < front && vertex.z > top - .056 && vertex.z < top - .018) {
                    forward = Math.max(forward, front + .005 - vertex.x);
                    deepOverlap ||= vertex.z < top - .022;
                }
            }
            // Shorter figures sit nearer the front so the thighs can slope
            // toward the ground in front of the board while the hips stay on it.
            const kneesBelowBoard = legs.some(leg => parent.worldToLocal(leg!.calf.getWorldPosition(knee)).z < top - .025);
            const hipMargin = deepOverlap && kneesBelowBoard ? .020 : .135;
            forward = Math.max(0, Math.min(forward, front - hip.x - hipMargin));
            root.position.x += forward;
            for (const vertex of points) vertex.x += forward;
            root.updateMatrixWorld(true);
            for (const side of sides) restHand(side, parent);
        },
    };
}
