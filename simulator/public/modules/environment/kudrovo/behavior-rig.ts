import * as THREE from 'three';
import type { AnimatedPedestrian } from '../../world/animated-pedestrian.js';

export type HandSide = 0 | 1;
const sides: readonly HandSide[] = [0, 1];

function armFor(model: AnimatedPedestrian, side: HandSide) {
    const hand = model.getHand?.(side), lower = hand?.parent, upper = lower?.parent;
    if (!hand || !(lower instanceof THREE.Bone) || !(upper instanceof THREE.Bone)) return undefined;
    const middle = hand.children.find(bone => bone.name.startsWith('middle_01'));
    const palm = middle ? middle.position.clone().multiplyScalar(.62) : new THREE.Vector3(0, .055, 0);
    // The Quaternius palms face opposite local X directions. Offset the grip out of the skin.
    palm.x += (side === 0 ? -1 : 1) * .014;
    const fingers: { bone: THREE.Bone; angle: number }[] = [];
    hand.traverse(node => {
        if (!(node instanceof THREE.Bone)) return;
        const match = /^(?:index|middle|ring|pinky)_0([123])_[lr]$/i.exec(node.name);
        if (match) fingers.push({ bone: node, angle: [.32, .49, .34][Number(match[1]) - 1] });
    });
    return { upper, lower, hand, palm, fingers };
}

export function createPilotRig(model: AnimatedPedestrian) {
    const arms = sides.map(side => armFor(model, side));
    const legs = ['r', 'l'].map(side => {
        const foot = model.root.getObjectByName('foot_' + side), lower = foot?.parent, upper = lower?.parent;
        if (foot instanceof THREE.Bone && lower instanceof THREE.Bone && upper instanceof THREE.Bone)
            return { foot, lower, upper };
    });
    const changes = new Map<THREE.Bone, THREE.Quaternion>();
    for (const arm of arms) {
        if (!arm) continue;
        for (const bone of [arm.upper, arm.lower, arm.hand, ...arm.fingers.map(finger => finger.bone)]) {
            changes.set(bone, bone.quaternion.clone());
        }
    }
    for (const leg of legs) {
        if (leg) for (const bone of [leg.upper, leg.lower, leg.foot]) changes.set(bone, bone.quaternion.clone());
    }
    let posed = false;
    const head = model.root.getObjectByName('Head');
    const shoulder = new THREE.Vector3(), elbow = new THREE.Vector3(), wrist = new THREE.Vector3();
    const toWrist = new THREE.Vector3(), bend = new THREE.Vector3(), desired = new THREE.Vector3(), current = new THREE.Vector3();
    const palmX = new THREE.Vector3(), palmY = new THREE.Vector3(), palmZ = new THREE.Vector3();
    const worldScale = new THREE.Vector3(), matrix = new THREE.Matrix4();
    const palmRotation = new THREE.Quaternion(), inverse = new THREE.Quaternion(), rotation = new THREE.Quaternion();

    function aim(bone: THREE.Bone, child: THREE.Bone, direction: THREE.Vector3) {
        bone.parent!.getWorldQuaternion(inverse).invert();
        desired.copy(direction).applyQuaternion(inverse).normalize();
        current.copy(child.position).applyQuaternion(bone.quaternion).normalize();
        bone.quaternion.premultiply(rotation.setFromUnitVectors(current, desired));
    }

    function rememberPose() {
        if (posed) return;
        for (const [bone, quaternion] of changes) quaternion.copy(bone.quaternion);
        posed = true;
    }

    return {
        head,
        palmPosition(side: HandSide, target: THREE.Vector3) {
            const arm = arms[side];
            return arm?.hand.localToWorld(target.copy(arm.palm));
        },
        /** The pedal or scooter deck sets the target, while the knee bends forward. */
        plantFoot(side: HandSide, target: THREE.Vector3, sole: number) {
            const leg = legs[side];
            if (!leg) return false;
            rememberPose();
            const { upper, lower, foot } = leg;
            upper.getWorldPosition(shoulder);
            lower.getWorldPosition(elbow);
            foot.getWorldPosition(wrist);
            foot.getWorldQuaternion(palmRotation);
            const a = shoulder.distanceTo(elbow), b = elbow.distanceTo(wrist);
            toWrist.copy(target).sub(shoulder);
            toWrist.z += sole;
            const d = THREE.MathUtils.clamp(toWrist.length(), Math.abs(a - b) + .001, a + b - .001);
            toWrist.normalize();
            const along = (a * a - b * b + d * d) / (2 * d);
            bend.set(1, side ? .14 : -.14, 0).transformDirection(model.root.matrixWorld);
            bend.addScaledVector(toWrist, -bend.dot(toWrist)).normalize();
            elbow.copy(toWrist).multiplyScalar(along).addScaledVector(bend, Math.sqrt(Math.max(0, a * a - along * along)));
            aim(upper, lower, elbow);
            aim(lower, foot, toWrist.multiplyScalar(d).sub(elbow));
            lower.getWorldQuaternion(inverse).invert();
            foot.quaternion.copy(inverse.multiply(palmRotation));
            return true;
        },
        restore() {
            if (!posed) return;
            for (const [bone, quaternion] of changes) bone.quaternion.copy(quaternion);
            posed = false;
        },
        /** Aim at the prop contact in world space and return the actual palm contact in target. */
        hold(side: HandSide, target: THREE.Vector3, fingerDirection: THREE.Vector3, palmNormal: THREE.Vector3, curl: number) {
            const arm = arms[side];
            if (!arm) return false;
            rememberPose();
            const { upper, lower, hand, palm, fingers } = arm;
            upper.getWorldPosition(shoulder);
            lower.getWorldPosition(elbow);
            hand.getWorldPosition(wrist);
            const upperLength = shoulder.distanceTo(elbow), lowerLength = elbow.distanceTo(wrist);

            palmY.copy(fingerDirection).normalize();
            palmX.copy(palmNormal).multiplyScalar(side === 0 ? -1 : 1);
            palmX.addScaledVector(palmY, -palmX.dot(palmY)).normalize();
            palmZ.crossVectors(palmX, palmY);
            palmRotation.setFromRotationMatrix(matrix.makeBasis(palmX, palmY, palmZ));
            wrist.copy(target).sub(desired.copy(palm).multiply(hand.getWorldScale(worldScale)).applyQuaternion(palmRotation));

            // Solve the shoulder–elbow–wrist triangle with elbows below and away from the chest.
            toWrist.subVectors(wrist, shoulder);
            const distance = THREE.MathUtils.clamp(toWrist.length(), Math.abs(upperLength - lowerLength) + .001, upperLength + lowerLength - .001);
            toWrist.normalize();
            const along = (upperLength ** 2 - lowerLength ** 2 + distance ** 2) / (2 * distance);
            bend.set(0, side === 0 ? -.40 : .40, -1).transformDirection(model.root.matrixWorld);
            bend.addScaledVector(toWrist, -bend.dot(toWrist)).normalize();
            elbow.copy(toWrist).multiplyScalar(along).addScaledVector(bend, Math.sqrt(Math.max(0, upperLength ** 2 - along ** 2)));
            aim(upper, lower, elbow);
            aim(lower, hand, toWrist.multiplyScalar(distance).sub(elbow));
            lower.getWorldQuaternion(inverse).invert();
            hand.quaternion.copy(inverse.multiply(palmRotation));
            for (const finger of fingers) finger.bone.rotateX(finger.angle * curl);
            hand.localToWorld(target.copy(palm));
            return true;
        },
    };
}

export type PilotRig = ReturnType<typeof createPilotRig>;
