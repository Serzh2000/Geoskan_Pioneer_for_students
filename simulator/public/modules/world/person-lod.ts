import * as THREE from 'three';
import { createPerson, poseNow, type Person } from './actors.js';
import { material, merged, simplifiedSegment, type BodyProfile, type CivilianOutfit } from './person-model.js';
import { PersonAccessory, positionParcel } from './person-accessories.js';
import { shapeSkirtFrame, wardrobeGeometryName } from './person-skirt.js';
import type { CivilianAppearance } from './person-appearance.js';
import { recolourCivilian, wardrobePalette } from './person-wardrobe-variation.js';
import { STRIDES, type Stride } from './person-gait.js';

export type SilhouetteLod = 1 | 2 | 3;
type Carrying = 'parcel';
const parcelAnchor = new THREE.Object3D();
const PHASES = [0, 12, 6, 4];
const frameSets = new Map<string, THREE.BufferGeometry[]>();
const paletteColors = new Map<string, THREE.BufferAttribute>();
const poseTopology = new Map<string, { index: THREE.BufferAttribute; color: THREE.BufferAttribute }>();

// Preserve numeric frame lookup for existing callers. A newly seen resident allocates no poses.
function deferredFrames(length: number, build: (index: number) => THREE.BufferGeometry) {
    const frames = new Array<THREE.BufferGeometry>(length);
    for (let i = 0; i < length; i++) {
        Object.defineProperty(frames, i, { configurable: true, enumerable: true, get() {
            const value = build(i);
            Object.defineProperty(frames, i, { value, enumerable: true });
            return value;
        } });
    }
    return frames;
}

type Rig = ReturnType<typeof makeRig>;
const rigs = new Map<string, Rig>();

function makeRig(outfit: CivilianOutfit, stride: Stride, seed: number) {
    const profile = outfit.split('_')[0] as BodyProfile;
    const person = createPerson('civilian', seed, { outfit, stride, profile, scale: 1, silhouetteOnly: true });
    person.root.scale.set(1, 1, 1); // The instance transform supplies the resident's build.
    const segments: { name: string; mesh: THREE.Mesh }[] = [];
    person.body.traverse(node => {
        if (typeof node.userData.personSegment === 'string') {
            segments.push({ name: node.userData.personSegment, mesh: node as THREE.Mesh });
        }
    });
    const stroller = stride === 'stroller' ? new PersonAccessory('Stroller') : undefined;
    return { person, segments, stroller };
}

function getRig(outfit: CivilianOutfit, stride: Stride, seed: number) {
    const key = [outfit, stride].join(':');
    let rig = rigs.get(key);
    if (!rig) { rig = makeRig(outfit, stride, seed); rigs.set(key, rig); }
    return rig;
}

function bakeFrame(outfit: CivilianOutfit, rig: Rig, lod: SilhouetteLod, frame: number, carrying?: Carrying) {
    const { person, segments, stroller } = rig;
    const phases = PHASES[lod], brisk = frame >= phases + 2, walking = frame < phases || brisk, seated = frame === phases + 1;
    const phase = brisk ? frame - phases - 2 : frame;
    person.phase = phase / phases * 2 * Math.PI;
    person.motion.vs = walking ? STRIDES[person.stride].speed * (brisk ? 1.28 : 1) : 0;
    person.motion.init = false;
    const locomotion = person.stride === 'jog' ? 'run' : 'walk';
    poseNow(person, walking ? locomotion : seated ? 'sit' : 'idle', 0, 1, seated ? .489 : undefined);
    if (stroller && !seated) stroller.update(person, () => 0);
    if (carrying === 'parcel') positionParcel(person, parcelAnchor, true);
    person.root.updateMatrixWorld(true);
    const shape = merged(segments.map(({ name, mesh }) => {
        const base = simplifiedSegment(outfit, name, lod), copy = base.clone();
        if (name === 'torso') shapeSkirtFrame(outfit, base, copy, person.legs[0].rotation.y - person.upper.rotation.y,
            person.legs[1].rotation.y - person.upper.rotation.y);
        return copy.applyMatrix4(mesh.matrixWorld);
    }));
    const key = outfit + ':' + lod;
    const shared = poseTopology.get(key);
    if (shared) {
        shape.setIndex(shared.index);
        shape.setAttribute('color', shared.color);
    } else {
        poseTopology.set(key, { index: shape.index!, color: shape.getAttribute('color') as THREE.BufferAttribute });
    }
    return shape;
}

function colorsFor(outfit: CivilianOutfit, lod: SilhouetteLod, appearance: CivilianAppearance, look: string, rig: Rig) {
    const key = [outfit, lod, look].join(':');
    let colors = paletteColors.get(key);
    if (!colors) {
        const palette = lod === 3 ? wardrobePalette(outfit, appearance.wardrobe) :
            wardrobePalette(outfit, appearance.wardrobe, appearance.skin, appearance.hair);
        const attributes = rig.segments.map(({ name }) => {
            const base = simplifiedSegment(outfit, name, lod);
            return recolourCivilian(wardrobeGeometryName(outfit, name), base, palette).getAttribute('color');
        });
        const array = new Float32Array(attributes.reduce((sum, attr) => sum + attr.count * 3, 0));
        let offset = 0;
        for (const attr of attributes) {
            array.set(attr.array, offset);
            offset += attr.count * 3;
        }
        colors = new THREE.BufferAttribute(array, 3);
        paletteColors.set(key, colors);
    }
    return colors;
}

function withColors(base: THREE.BufferGeometry, colors: THREE.BufferAttribute) {
    const result = new THREE.BufferGeometry();
    result.setIndex(base.index);
    for (const [name, attribute] of Object.entries(base.attributes)) {
        result.setAttribute(name, name === 'color' ? colors : attribute);
    }
    result.boundingSphere = base.boundingSphere;
    result.boundingBox = base.boundingBox;
    return result;
}

function framesFor(outfit: CivilianOutfit, stride: Stride, lod: SilhouetteLod, seed: number, appearance?: CivilianAppearance, carrying?: Carrying) {
    const key = [outfit, lod, stride, carrying ?? ''].join(':');
    let base = frameSets.get(key);
    if (!base) {
        const banks = 'clearance' in STRIDES[stride] ? 2 : 1;
        base = deferredFrames(PHASES[lod] * banks + 2, frame => bakeFrame(outfit, getRig(outfit, stride, seed), lod, frame, carrying));
        frameSets.set(key, base);
    }
    if (!appearance || (lod === 3 && appearance.wardrobe === 0)) return base;
    // Skin and hair are legible at the two nearest instanced levels. At skyline distance
    // only the four clothing palettes split draws. Posed position/normal buffers are shared throughout.
    const look = lod === 3 ? String(appearance.wardrobe) : appearance.id + ':' + appearance.wardrobe;
    const appearanceKey = key + ':' + look, poses = base;
    let frames = frameSets.get(appearanceKey);
    if (!frames) {
        frames = deferredFrames(poses.length, frame =>
            withColors(poses[frame], colorsFor(outfit, lod, appearance, look, getRig(outfit, stride, seed))));
        frameSets.set(appearanceKey, frames);
    }
    return frames;
}

export function prepareSilhouettes(person: Person, seed: number, carrying?: Carrying) {
    const outfit = person.outfit!;
    return ([1, 2, 3] as const).map(lod => framesFor(outfit, person.stride, lod, seed, person.appearance, carrying));
}

export function silhouetteFrame(frames: THREE.BufferGeometry[][], lod: SilhouetteLod, phase: number, walking: boolean, seated = false, brisk = false) {
    const phases = PHASES[lod], poses = frames[lod - 1];
    if (!walking) return poses[seated ? phases + 1 : phases];
    const cycle = ((phase / (2 * Math.PI)) % 1 + 1) % 1;
    const bank = brisk && poses.length > phases + 2 ? phases + 2 : 0;
    return poses[bank + Math.round(cycle * phases) % phases];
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
        select(frames: THREE.BufferGeometry[][], lod: SilhouetteLod, phase: number, walking: boolean, seated: boolean, brisk = false) {
            const g = silhouetteFrame(frames, lod, phase, walking, seated, brisk);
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
            transform.compose(person.root.position, person.root.quaternion, scale.copy(person.root.scale).multiplyScalar(person.scale));
            batch.setMatrixAt(batch.count++, transform);
        },
        end() { for (const batch of active) batch.instanceMatrix.needsUpdate = true; },
        dispose() {
            for (const batch of batches.values()) {
                batch.removeFromParent();
                batch.dispose();
            }
            batches.clear();
            active.length = 0;
        },
    };
}
