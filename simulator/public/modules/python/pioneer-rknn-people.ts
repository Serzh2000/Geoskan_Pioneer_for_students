import * as THREE from 'three';
import { crowdPoseSample, TURN_STRIDE } from '../world/city-crowd-batch.js';
import { bakedPedestrian } from '../world/pedestrian-projection.js';

const jointNames = ['Head', 'upperarm_l', 'upperarm_r', 'lowerarm_l', 'lowerarm_r', 'hand_l', 'hand_r',
    'thigh_l', 'thigh_r', 'calf_l', 'calf_r', 'foot_l', 'foot_r'];

// The GLBs have one head bone. Nose, eyes and ears are offsets in the frame of that bone.
function cocoJoints(bones: THREE.Vector3[], head: THREE.Matrix4) {
    const face = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyMatrix4(head);
    return [face(0, .079, .12), face(.034, .10, .085), face(-.034, .10, .085),
        face(.08, .078, 0), face(-.08, .078, 0), ...bones.slice(1)];
}

export function heroJoints(root: THREE.Object3D) {
    const model = root.children.find(child => child.visible && child.userData.cityPedestrianId);
    if (!model) return null;
    const bones = jointNames.map(name => model.getObjectByName(name));
    if (bones.some(bone => !bone)) return null;
    root.updateWorldMatrix(true, true);
    return cocoJoints(bones.map(bone => new THREE.Vector3().setFromMatrixPosition(bone!.matrixWorld)), bones[0]!.matrixWorld);
}

// Skinning every vertex on the CPU costs several milliseconds per person. Cache
// support vertices of each body segment in bind pose, then skin those in the live pose.
const supports = new WeakMap<THREE.BufferGeometry, number[]>();
function extremities(geometry: THREE.BufferGeometry) {
    const previous = supports.get(geometry);
    if (previous) return previous;
    const xyz = geometry.getAttribute('position'), bones = geometry.getAttribute('skinIndex');
    const weights = geometry.getAttribute('skinWeight');
    const groups = new Map<number, { min: number[]; max: number[]; indices: number[] }>();
    for (let i = 0; i < xyz.count; i++) {
        let dominant = 0;
        for (let k = 1; k < 4; k++) if (weights.getComponent(i, k) > weights.getComponent(i, dominant)) dominant = k;
        const bone = bones.getComponent(i, dominant);
        let group = groups.get(bone);
        if (!group) {
            group = { min: Array(7).fill(Infinity), max: Array(7).fill(-Infinity), indices: [] };
            groups.set(bone, group);
        }
        const x = xyz.getX(i), y = xyz.getY(i), z = xyz.getZ(i);
        const axes = [x, y, z, x + y + z, x + y - z, x - y + z, x - y - z];
        for (let j = 0; j < axes.length; j++) {
            if (axes[j] < group.min[j]) { group.min[j] = axes[j]; group.indices[j * 2] = i; }
            if (axes[j] > group.max[j]) { group.max[j] = axes[j]; group.indices[j * 2 + 1] = i; }
        }
    }
    const indices = [...new Set([...groups.values()].flatMap(group => group.indices))];
    supports.set(geometry, indices);
    return indices;
}

export function expandSkinnedBounds(box: THREE.Box3, mesh: THREE.SkinnedMesh, local: THREE.Matrix4) {
    const vertex = new THREE.Vector3();
    for (const i of extremities(mesh.geometry)) box.expandByPoint(mesh.getVertexPosition(i, vertex).applyMatrix4(local));
}

// Baked meshes have no bones. Average of the 120 city rigs at the exact phases used
// by bake_crowd_lod.py: Idle, 6 Walk, 6 Run, Sit at 0.5. In thousandths of bind
// height, glTF XYZ order, one triplet per jointNames entry. Mean error 2.4 cm,
// maximum 6.4 cm across all 21,840 source joints. Live rigs never use this table.
const bakedJoints = [
    [-14,862,32,93,779,23,-91,783,-37,143,659,-6,-119,669,-99,166,533,34,-153,544,-63,61,505,-11,-61,505,-40,92,303,69,-102,293,-80,125,64,68,-98,64,-156],
    [20,858,53,103,780,-7,-84,788,21,123,658,-57,-134,666,39,140,527,-33,-142,571,133,63,502,-27,-62,507,-22,68,305,70,-59,302,-101,72,70,122,-57,94,-222],
    [14,862,62,100,788,1,-87,792,23,125,667,-49,-135,668,23,145,536,-26,-143,562,105,63,509,-26,-62,512,-23,61,307,58,-64,293,-23,55,69,15,-70,161,-225],
    [-7,881,59,90,810,13,-97,807,5,133,686,-6,-128,684,-35,154,568,55,-144,557,6,62,530,-24,-63,528,-25,53,311,-25,-73,374,131,42,81,-99,-83,182,-14],
    [-22,859,53,82,791,20,-100,782,-11,134,669,37,-119,660,-62,145,574,132,-138,529,-39,62,509,-23,-63,504,-26,56,292,-53,-71,308,73,52,103,-203,-77,72,120],
    [-16,864,62,86,795,25,-98,790,-2,135,671,22,-121,670,-54,142,563,102,-144,539,-33,62,514,-23,-63,511,-26,62,295,-13,-63,311,62,67,170,-219,-59,75,10],
    [6,880,59,98,806,9,-90,809,10,131,683,-31,-132,685,-11,144,555,10,-154,565,47,63,527,-25,-62,529,-24,71,377,135,-55,310,-15,79,175,3,-48,86,-105],
    [-6,769,221,55,771,110,-102,690,180,105,764,-13,-165,576,153,194,664,2,-137,541,279,61,509,-18,-63,498,-23,57,309,70,-65,282,-59,52,88,167,-73,247,-298],
    [-5,746,210,84,718,121,-103,691,146,163,672,24,-167,589,90,218,569,91,-144,523,205,62,471,-20,-63,467,-22,60,285,96,-64,274,84,58,110,-71,-67,238,-155],
    [-12,792,229,92,733,182,-78,789,121,179,644,134,-124,755,1,151,559,233,-177,643,53,63,534,-22,-62,542,-19,65,352,-144,-55,458,184,70,251,-363,-55,221,141],
    [-5,785,215,95,709,180,-63,778,101,165,597,161,-108,762,-23,125,562,284,-194,660,-5,63,508,-23,-61,518,-19,64,291,-53,-56,345,116,72,318,-292,-53,120,204],
    [-12,750,208,86,718,132,-103,700,130,157,625,69,-177,631,44,137,549,178,-203,525,123,63,471,-21,-62,472,-20,63,366,172,-61,329,145,64,267,-48,-61,122,21],
    [-6,807,218,63,803,112,-102,732,171,121,761,-1,-172,626,131,172,653,61,-146,563,246,62,541,-19,-63,534,-22,57,419,163,-65,359,-154,56,188,233,-68,215,-347],
    [0,677,77,101,599,32,-91,606,17,127,475,-8,-138,483,-4,105,398,101,-95,395,88,62,330,-24,-62,330,-24,101,316,191,-80,312,194,99,75,199,-123,75,199],
];

export function bakedFrame(actor: THREE.Object3D) {
    const pose = bakedPedestrian(actor);
    if (!pose || !pose.mesh.visible || !pose.mesh.parent) return null;
    const { mesh, slot, geometry, phase, mode, height } = pose;
    mesh.updateWorldMatrix(true, false);
    const matrix = new THREE.Matrix4();
    mesh.getMatrixAt(slot, matrix);
    matrix.premultiply(mesh.matrixWorld);
    const { first, next, blend } = crowdPoseSample(mode, phase);
    const stride = mode === 'turn' ? TURN_STRIDE : 1;
    const a = (1 - blend) * stride, b = blend * stride;
    // Reproduce the GPU shader's two morph deltas. Geometry.boundingBox includes
    // every gait frame and would overestimate an idle or seated actor's size.
    const positions = geometry.getAttribute('position'), deltas = geometry.morphAttributes.position;
    if (!deltas) return null;
    const box = new THREE.Box3(), p = new THREE.Vector3(), d = new THREE.Vector3();
    for (let i = 0; i < positions.count; i++) {
        p.fromBufferAttribute(positions, i);
        if (first >= 0) {
            p.addScaledVector(d.fromBufferAttribute(deltas[first], i), a);
            if (b) p.addScaledVector(d.fromBufferAttribute(deltas[next], i), b);
        }
        box.expandByPoint(p);
    }
    const bones = jointNames.map((_, i) => {
        const joint = new THREE.Vector3().fromArray(bakedJoints[0], i * 3).multiplyScalar(1 - stride);
        joint.addScaledVector(d.fromArray(bakedJoints[first + 1], i * 3), a);
        joint.addScaledVector(d.fromArray(bakedJoints[next + 1], i * 3), b);
        return joint.multiplyScalar(height / 1000).applyMatrix4(matrix);
    });
    const head = matrix.clone().scale(d.setScalar(height / 1.7)).setPosition(bones[0]);
    return { matrix, box, joints: cocoJoints(bones, head) };
}
