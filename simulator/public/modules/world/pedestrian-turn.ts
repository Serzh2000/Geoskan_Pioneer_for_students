import * as THREE from 'three';

/** The path owns the position and yaw. Progress is linear in simulation time. */
export interface PedestrianTurn { angle: number; progress: number; radius?: number }

export function easeTurn(t: number) {
    return t * t * (3 - 2 * t);
}

export function turnSteps(angle: number) {
    return Math.abs(angle) > Math.PI * .56 ? 4 : 2;
}

/** The inside foot opens the turn. Between swings its contact frame is fixed in
 * the street, even when the actor follows a circle or is promoted mid-step. */
export function turnFoot(turn: PedestrianTurn, side: number) {
    const { angle, progress } = turn, count = turnSteps(angle);
    const clock = progress * count;
    const first = Math.sign(angle) === side ? 0 : 1;
    const step = first + 2 * Math.floor((clock - first) / 2);
    const u = THREE.MathUtils.clamp(clock - step, 0, 1);
    const last = (s: number) => s < 0 ? 0 : s >= count - 2 ? 1 : easeTurn((s + 1.5) / count);
    const yaw = THREE.MathUtils.lerp(last(step - 2), last(step), easeTurn(u)) * angle;
    return { relative: yaw - angle * easeTurn(progress), lift: Math.sin(Math.PI * u) ** 2 };
}

const up = new THREE.Vector3(0, 0, 1);
export function createTurnRig(root: THREE.Group, basis: THREE.Group, height: number) {
    const legs = [1, -1].map(side => {
        const foot = root.getObjectByName(side > 0 ? 'foot_l' : 'foot_r');
        const calf = foot?.parent, thigh = calf?.parent;
        if (!(foot instanceof THREE.Bone && calf instanceof THREE.Bone && thigh instanceof THREE.Bone)) return;
        const ankle = root.worldToLocal(foot.getWorldPosition(new THREE.Vector3()));
        const neutral = root.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(foot.getWorldQuaternion(new THREE.Quaternion()));
        const joints = [thigh, calf, foot].map(bone => ({ bone, before: new THREE.Quaternion() }));
        return { side, foot, calf, thigh, ankle, neutral, joints };
    });
    if (!legs[0] || !legs[1]) return;
    const spine = root.getObjectByName('spine_02');
    const target = new THREE.Vector3(), hip = new THREE.Vector3(), knee = new THREE.Vector3();
    const direction = new THREE.Vector3(), bend = new THREE.Vector3(), axis = new THREE.Vector3();
    const from = new THREE.Vector3(), to = new THREE.Vector3(), origin = new THREE.Vector3();
    const inverse = new THREE.Quaternion(), rotation = new THREE.Quaternion(), world = new THREE.Quaternion();
    let posed = false;
    function aim(bone: THREE.Bone, child: THREE.Bone, dir: THREE.Vector3) {
        bone.parent!.getWorldQuaternion(inverse).invert();
        to.copy(dir).applyQuaternion(inverse).normalize();
        from.copy(child.position).applyQuaternion(bone.quaternion).normalize();
        bone.quaternion.premultiply(rotation.setFromUnitVectors(from, to));
    }
    return {
        spine: spine instanceof THREE.Bone ? spine : undefined,
        restore() {
            if (!posed) return;
            for (const leg of legs) for (const { bone, before } of leg!.joints) bone.quaternion.copy(before);
            basis.position.copy(origin);
            posed = false;
        },
        apply(turn: PedestrianTurn) {
            const { angle, progress: t } = turn;
            const weight = easeTurn(Math.min(1, 12 * t, 12 * (1 - t)));
            if (!weight) return;
            const sign = Math.sign(angle), radius = sign * (turn.radius ?? 0);
            const beat = Math.sin(Math.PI * turnSteps(angle) * t);
            const strength = Math.min(1, Math.abs(angle) / 1.25);
            origin.copy(basis.position);
            posed = true;
            // Transfer weight towards the supporting leg, with soft knees.
            basis.position.y -= sign * height * .018 * beat * weight;
            basis.position.z -= height * (.012 + .007 * (1 - beat * beat)) * weight;
            root.updateMatrixWorld(true);
            root.getWorldQuaternion(world);
            for (const leg of legs) {
                const { side, foot, calf, thigh, ankle, neutral, joints } = leg!;
                for (const { bone, before } of joints) before.copy(bone.quaternion);
                const { relative, lift } = turnFoot(turn, side);
                target.copy(ankle);
                target.y -= radius;
                target.applyAxisAngle(up, relative);
                target.y += radius;
                target.z += height * (.021 + strength * .017) * lift;
                root.localToWorld(target);
                thigh.getWorldPosition(hip);
                calf.getWorldPosition(knee);
                const a = hip.distanceTo(knee), b = foot.getWorldPosition(from).distanceTo(knee);
                direction.subVectors(target, hip);
                const d = THREE.MathUtils.clamp(direction.length(), Math.abs(a - b) + .0001, a + b - .0001);
                direction.normalize();
                const along = (a * a - b * b + d * d) / (2 * d);
                bend.set(1, .10 * side, 0).applyAxisAngle(up, relative * .65).applyQuaternion(world);
                bend.addScaledVector(direction, -bend.dot(direction)).normalize();
                knee.copy(direction).multiplyScalar(along).addScaledVector(bend, Math.sqrt(Math.max(0, a * a - along * along)));
                aim(thigh, calf, knee);
                aim(calf, foot, direction.multiplyScalar(d).sub(knee));
                calf.getWorldQuaternion(inverse).invert();
                axis.copy(up).applyQuaternion(world);
                foot.quaternion.copy(inverse).multiply(rotation.setFromAxisAngle(axis, relative)).multiply(world).multiply(neutral);
                if (weight < 1) for (const { bone, before } of joints) bone.quaternion.slerp(before, 1 - weight);
            }
            basis.updateMatrixWorld(true);
        }
    };
}
