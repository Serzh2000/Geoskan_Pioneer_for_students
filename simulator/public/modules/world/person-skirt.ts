import * as THREE from 'three';
import kit from '../../assets/models/props/people-ru-v2.mesh.json';

const skirtCuts = new Set(['dress', 'straight', 'flared', 'pleated', 'longCoat', 'longPuffer']);
const continuousCoats: Record<string, string> = {
    Adult_TrenchScarf: 'Adult_WinterCoat',
    Elder_CoatScarf: 'Elder_WinterCoat',
};

/** Reuse the continuous coat and the trousers fitted under it on the same body profile. */
export function wardrobeGeometryName(outfit: string, segment: string): string {
    const fitted = segment === 'torso' || segment.startsWith('thigh') || segment.startsWith('shin');
    const garment = fitted ? continuousCoats[outfit] ?? outfit : outfit;
    return garment + '_' + segment;
}
const skirtWidths = new Map<string, number>();
for (const [outfit, meta] of Object.entries(kit.meta.outfits)) {
    if ('bottom' in meta && skirtCuts.has(meta.bottom)) {
        skirtWidths.set(outfit, kit.meta.profiles[meta.profile as keyof typeof kit.meta.profiles].width);
    }
}
const targets = new WeakMap<THREE.BufferGeometry, THREE.BufferAttribute[]>();

// The hem is a single closed ring. Blend the hip rotations across its centre
// and leave a little ease in front of the advancing knee and behind the other.
function hemTargets(outfit: string, geometry: THREE.BufferGeometry) {
    const width = skirtWidths.get(continuousCoats[outfit] ?? outfit);
    if (!width) return;
    const cached = targets.get(geometry);
    if (cached) return cached;
    const p = geometry.getAttribute('position');
    const result = Array.from({ length: 5 }, () => new THREE.BufferAttribute(new Float32Array(p.count * 3), 3));
    for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const blend = THREE.MathUtils.smoothstep(-z / width, .015, .18);
        if (!blend) continue;
        const left = THREE.MathUtils.smoothstep(y / width, -.12, .12);
        for (let side = 0; side < 2; side++) {
            const weight = blend * (side ? left : 1 - left);
            // Front and back centres share some vertical motion across the width of the
            // cloth; the hem should not acquire a sharp notch between scissoring legs.
            const lift = .48 * weight + .26 * blend;
            result[side].setXYZ(i, z * weight, 0, -x * lift);
            result[2 + side].setXYZ(i, -x * weight, 0, -z * weight);
        }
        const ease = 1 - Math.abs(2 * left - 1);
        result[4].setX(i, -z * blend * ease * Math.tanh(x / (.045 * width)) * .33);
    }
    targets.set(geometry, result);
    return result;
}

function setWeights(values: number[], right: number, left: number) {
    values[0] = Math.sin(right); values[1] = Math.sin(left);
    values[2] = 1 - Math.cos(right); values[3] = 1 - Math.cos(left);
    values[4] = Math.abs(values[0] - values[1]);
}

export function attachSkirt(outfit: string, torso: THREE.BufferGeometry) {
    const shapes = hemTargets(outfit, torso);
    if (!shapes) return;
    torso.morphAttributes.position = shapes;
    const position = torso.getAttribute('position'), normal = torso.getAttribute('normal');
    const width = skirtWidths.get(outfit)!;
    torso.morphAttributes.normal = shapes.map((_, k) => {
        const n = new THREE.BufferAttribute(new Float32Array(normal.count * 3), 3);
        if (k === 4) return n;
        for (let i = 0; i < normal.count; i++) {
            const blend = THREE.MathUtils.smoothstep(-position.getZ(i) / width, .015, .18);
            if (!blend) continue;
            const left = THREE.MathUtils.smoothstep(position.getY(i) / width, -.12, .12);
            const weight = blend * (k % 2 ? left : 1 - left);
            const nx = normal.getX(i), nz = normal.getZ(i);
            if (k < 2) n.setXYZ(i, nz * weight, 0, -nx * weight);
            else n.setXYZ(i, -nx * weight, 0, -nz * weight);
        }
        return n;
    });
    torso.morphTargetsRelative = true;
}

export function poseSkirt(mesh: THREE.Mesh, right: number, left: number) {
    if (mesh.geometry.morphAttributes.position && mesh.morphTargetInfluences) {
        setWeights(mesh.morphTargetInfluences, right, left);
    }
}

/** Reuse the same tailoring for the few static poses cached by the crowd renderer. */
export function shapeSkirtFrame(outfit: string, torso: THREE.BufferGeometry, copy: THREE.BufferGeometry, right: number, left: number) {
    const shapes = hemTargets(outfit, torso);
    if (!shapes) return;
    const weights: number[] = [];
    setWeights(weights, right, left);
    const p = copy.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
        let x = p.getX(i), z = p.getZ(i);
        for (let k = 0; k < weights.length; k++) {
            x += weights[k] * shapes[k].getX(i);
            z += weights[k] * shapes[k].getZ(i);
        }
        p.setXYZ(i, x, p.getY(i), z);
    }
    copy.computeVertexNormals();
}
