import * as THREE from 'three';
import kit from '../../assets/models/props/people-ru-v2.mesh.json';

type Profile = keyof typeof kit.meta.profiles;
type Warp = (x: number, y: number, z: number, target: THREE.Vector3) => THREE.Vector3;
const smooth = THREE.MathUtils.smoothstep;

// build_people_ru.py gives the neck tube its own skin-zone vertices, including its flat end caps.
// The lower side of the same loft belongs to the collar material and remains part of the garment.
function torsoWithoutNeck(source: THREE.BufferGeometry, zones: number[], neckBase: number) {
    const positions = source.getAttribute('position'), index = source.getIndex();
    if (!index || zones.length !== positions.count) return source.clone();
    const remap = new Int32Array(positions.count).fill(-1), retained: number[] = [];
    for (let i = 0; i < positions.count; i++) {
        if (zones[i] === 0 && positions.getZ(i) >= neckBase) continue;
        remap[i] = retained.length;
        retained.push(i);
    }
    const indices: number[] = [];
    for (let i = 0; i < index.count; i += 3) {
        const a = remap[index.getX(i)], b = remap[index.getX(i + 1)], c = remap[index.getX(i + 2)];
        if (a >= 0 && b >= 0 && c >= 0) indices.push(a, b, c);
    }
    const result = new THREE.BufferGeometry();
    for (const [name, attr] of Object.entries(source.attributes)) {
        const compact = new THREE.BufferAttribute(attr.array.slice(0, retained.length * attr.itemSize), attr.itemSize, attr.normalized);
        for (let i = 0; i < retained.length; i++) {
            for (let k = 0; k < attr.itemSize; k++) compact.setComponent(i, k, attr.getComponent(retained[i], k));
        }
        result.setAttribute(name, compact);
    }
    result.setIndex(indices);
    return result;
}

/** Shape the garment and its original smooth normals together, including pocket and collar edges. */
function warpGeometry(result: THREE.BufferGeometry, warp: Warp, step: number) {
    const positions = result.getAttribute('position'), normals = result.getAttribute('normal');
    const point = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    const n = new THREE.Vector3(), jacobian = new THREE.Matrix3();
    for (let i = 0; i < positions.count; i++) {
        const x = positions.getX(i), y = positions.getY(i), z = positions.getZ(i);
        warp(x, y, z, point);
        warp(x + step, y, z, a).sub(point);
        warp(x, y + step, z, b).sub(point);
        warp(x, y, z + step, c).sub(point);
        // The inverse transpose transports the baked Blender normal through this local deformation.
        jacobian.set(a.x, b.x, c.x, a.y, b.y, c.y, a.z, b.z, c.z).invert().transpose();
        n.fromBufferAttribute(normals, i).applyMatrix3(jacobian).normalize();
        normals.setXYZ(i, n.x, n.y, n.z);
        positions.setXYZ(i, point.x, point.y, point.z);
    }
    result.computeBoundingBox();
    result.computeBoundingSphere();
    return result;
}

/** Fit the lower silhouette before adding details or baking a crowd pose. */
export function fitCivilianHips(name: string, geometry: THREE.BufferGeometry, coarse = false) {
    const match = /^(\w+)_(torso|thigh_[LR])$/.exec(name);
    if (!match || !Object.hasOwn(kit.meta.outfits, match[1])) return geometry;
    const outfit = kit.meta.outfits[match[1] as keyof typeof kit.meta.outfits];
    const profile = kit.meta.profiles[outfit.profile as Profile], width = profile.width;
    const torso = match[2] === 'torso';
    const sideReduction = torso ? (outfit.silhouette === 'female' ? .089 : .112) : .07;
    // The far thigh has a single ring halfway down the leg. Keep the knee pole fixed.
    const thighFalloff = coarse ? .96 : .52;
    return warpGeometry(geometry, (x, y, z, out) => {
        // Leave the flared hem and the knee intact. Smoothly fit the glutes and the outside of the upper thigh.
        const weight = torso ? smooth(z / width, -.24, -.05) * (1 - smooth(z / width, .035, .22))
            : 1 - smooth(-z / profile.lengths.thigh, .05, thighFalloff);
        const rear = Math.max(0, -x - .017 * width);
        return out.set(x + .22 * rear * smooth(rear / width, .003, .055) * weight,
            y * (1 - sideReduction * weight), z);
    }, width * .0001);
}

// Both rigid sleeves overlap at the elbow. Give the two exposed rings the same rounded highlight.
function elbowNormals(geometry: THREE.BufferGeometry, jointZ: number, width: number) {
    const positions = geometry.getAttribute('position'), normals = geometry.getAttribute('normal');
    const joint = new THREE.Vector3(), normal = new THREE.Vector3();
    for (let i = 0; i < positions.count; i++) {
        joint.fromBufferAttribute(positions, i);
        joint.z -= jointZ;
        const influence = 1 - smooth(Math.abs(joint.z) / width, .016, .055);
        if (influence === 0 || joint.lengthSq() < 1e-10) continue;
        normal.fromBufferAttribute(normals, i).lerp(joint.normalize(), influence).normalize();
        normals.setXYZ(i, normal.x, normal.y, normal.z);
    }
    return geometry;
}

/** LOD0 only. All dimensions below are local to the outfit's own Blender skeleton. */
export function civilianBodyForm(name: string, geometry: THREE.BufferGeometry): THREE.BufferGeometry {
    const match = /^(\w+)_(torso|(?:upperArm|foreArm|thigh|shin)_([LR]))$/.exec(name);
    if (!match || !Object.hasOwn(kit.meta.outfits, match[1])) return geometry;
    const outfit = kit.meta.outfits[match[1] as keyof typeof kit.meta.outfits];
    const profile = kit.meta.profiles[outfit.profile as Profile];
    const w = profile.width;
    if (match[2] === 'torso') {
        const length = profile.lengths.torso;
        const zones = kit.assets[name as keyof typeof kit.assets][0].zone;
        const torso = torsoWithoutNeck(geometry, zones, length - .058 * w);
        const elder = outfit.profile === 'Elder', child = outfit.profile === 'Child';
        const male = outfit.silhouette === 'male';
        const coat = 'bottom' in outfit && (outfit.bottom === 'longCoat' || outfit.bottom === 'longPuffer');
        const thigh = profile.lengths.thigh;
        return warpGeometry(torso, (x, y, z, out) => {
            const height = z / length, flank = smooth(Math.abs(y) / w, .054, .16);
            // Cloth hangs from the rib cage across the waist. Smaller children and older
            // adults carry more of its volume in front and have a softer shoulder line.
            const waist = smooth(height, .04, .30) * (1 - smooth(height, .45, .70));
            const abdomen = smooth(x / w, .015, .105) * waist;
            const shoulder = smooth(height, .61, .90) * (1 - smooth(height, .93, 1));
            const underarm = smooth(height, .50, .72) * (1 - smooth(height, .74, .90));
            const hem = coat ? smooth(-z / thigh, .08, .5) : 0;
            const hemEdge = coat ? smooth(-z / thigh, .57, .92) : 0;
            const drape = hem * (.90 + .065 * Math.cos(Math.atan2(y, x) * 4));
            return out.set(x + w * abdomen * (elder ? .032 : child ? .025 : male ? .019 : .009),
                y * (1 - hem + drape) + Math.sign(y) * w * flank * (.047 * shoulder + .017 * underarm + (elder || child ? .027 : male ? .020 : .007) * waist),
                z - (elder || child ? .017 : .011) * w * shoulder * flank + .023 * w * hemEdge * smooth(Math.abs(y) / w, .09, .22));
        }, w * .0001);
    }
    if (match[2].startsWith('thigh') || match[2].startsWith('shin')) {
        const upper = match[2].startsWith('thigh');
        const pivot = upper ? -profile.lengths.thigh : 0;
        return elbowNormals(warpGeometry(geometry.clone(), (x, y, z, out) => {
            const joint = 1 - smooth(Math.abs(z - pivot) / w, .012, .084);
            return out.set(x * (1 + .10 * joint), y * (1 + .08 * joint),
                z + (z - pivot) * .42 * joint);
        }, w * .0001), pivot, w);
    }
    if (match[2].startsWith('foreArm')) return elbowNormals(geometry.clone(), 0, w);
    const side = match[3] === 'L' ? 1 : -1;
    const length = profile.lengths.upperArm;
    const arm = warpGeometry(geometry.clone(), (x, y, z, out) => {
        const level = z / length, cap = smooth(level, -.40, .076);
        const across = y * side / w;
        // The outer deltoid slopes down from the neck; the top rim overlaps the moving shoulder.
        const arch = .018 - .27 * (across + .024) - 2.5 * (x / w) ** 2;
        return out.set(x * (1 + .055 * cap), y - side * w * cap * .036, z + w * cap * (arch + .014));
    }, w * .0001);
    return elbowNormals(arm, -length, w);
}
