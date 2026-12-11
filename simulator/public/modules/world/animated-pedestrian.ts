import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { CivilianAppearance } from './person-appearance.js';
import type { CityPedestrianItem } from './city-pedestrian-catalog.js';
import { cityPedestrianAssetUrl } from './city-pedestrian-url.js';
import { createTurnRig, type PedestrianTurn } from './pedestrian-turn.js';

export type PedestrianAnimation = 'idle' | 'walk' | 'run' | 'wait' | 'talk' | 'sit' | 'phone';
type Gesture = { side: 0 | 1; weight: number };
type Rig = {
    scene: THREE.Group;
    clips: Partial<Record<PedestrianAnimation, THREE.AnimationClip>>;
    bounds?: THREE.Box3;
    support?: number[][];
};
type Model = 'male' | 'female';
export type PedestrianLook = Pick<CivilianAppearance, 'index' | 'sex' | 'skin' | 'hair' | 'wardrobe'>;
type CastProfile = Pick<CivilianAppearance, 'index' | 'sex' | 'profile'>;
type PedestrianSample = { phase: number; gazePitch?: number; turn?: PedestrianTurn };

export interface AnimatedPedestrian {
    root: THREE.Group;
    hasAnimation?(mode: PedestrianAnimation): boolean;
    getHand?(side: 0 | 1): THREE.Bone | undefined;
    update(mode: PedestrianAnimation, speed: number, dt: number, gazeYaw?: number, gesture?: Gesture, sample?: PedestrianSample): void;
    dispose(): void;
}

const urls = {
    female: [
        () => new URL('../../assets/models/people/UBC_Female_01.glb', import.meta.url).href,
        () => new URL('../../assets/models/people/UBC_Female_02.glb', import.meta.url).href,
        () => new URL('../../assets/models/people/UBC_Female_03.glb', import.meta.url).href,
    ],
    male: [
        () => new URL('../../assets/models/people/UBC_Male_01.glb', import.meta.url).href,
        () => new URL('../../assets/models/people/UBC_Male_02.glb', import.meta.url).href,
        () => new URL('../../assets/models/people/UBC_Male_03.glb', import.meta.url).href,
    ],
};
type RigSource = { promise: Promise<Rig>; city: boolean; rig?: Rig; users: number; touched: number };
const sources = new Map<string, RigSource>();
const MAX_CITY_RIGS = 24;
let cacheClock = 0;
const retryAfter = new Map<string, number>();
const modes = ['idle', 'walk', 'run', 'wait', 'talk', 'sit', 'phone'] as const;
const fabricPalette = [0xa9c2b7, 0xb9a8c1, 0xc6a18a, 0xa6b9d1, 0xe3d6c5, 0xd9a8ab, 0xaab8a0];
const trouserPalette = [0xb5b4b0, 0x9baed0, 0xb5a49a, 0xb7bcab];
const shoePalette = [0xbebdb8, 0xbca397, 0xe9e5dc];
const tintedMaterials = new WeakMap<THREE.MeshStandardMaterial, Map<number, THREE.MeshStandardMaterial>>();
const white = new THREE.Color(0xffffff);
const blendTint = (color: number, amount: number) => new THREE.Color(color).lerp(white, amount).getHex();

export function pedestrianVariant(index: number) {
    return Number.isFinite(index) ? ((Math.trunc(index) % 3) + 3) % 3 : 0;
}

/** Select only characters of the requested age group and sex. */
export function pedestrianCastVariant(look: CastProfile): number | undefined {
    if (look.sex === 'female') {
        if (look.profile === 'Schoolkid') return 0;
        if (look.profile === 'Adult') return 1;
        if (look.profile === 'Elder') return 2;
    } else {
        if (look.profile === 'Teen') return 0;
        if (look.profile === 'Adult') return Number.isFinite(look.index) ? 1 + Math.abs(Math.trunc(look.index) % 2) : 1;
    }
    return undefined;
}

const castHeights = { female: [1.30, 1.64, 1.57], male: [1.67, 1.85, 1.72] } as const;
export function pedestrianCastHeight(sex: Model, variant: number) {
    return castHeights[sex][pedestrianVariant(variant)];
}

export function pedestrianMaterialTint(name: string, look: PedestrianLook) {
    const part = name.slice(name.lastIndexOf('/') + 1).trim().toLowerCase();
    switch (part) {
        case 'skin': return blendTint(look.skin, .77);
        case 'beard':
        case 'eyebrows':
        case 'hair': return blendTint(look.hair, .65);
        case 'top': return fabricPalette[(look.index * 3 + look.wardrobe) % fabricPalette.length];
        case 'trousers':
        case 'bottom': return trouserPalette[(look.index + look.wardrobe) % trouserPalette.length];
        case 'shoe':
        case 'shoes': return shoePalette[(look.index + 2 * look.wardrobe) % shoePalette.length];
        default: return undefined;
    }
}

function tintMaterial(source: THREE.Material, look: PedestrianLook): THREE.Material {
    const color = pedestrianMaterialTint(source.name, look);
    if (color === undefined || !(source instanceof THREE.MeshStandardMaterial)) return source;
    let variants = tintedMaterials.get(source);
    if (!variants) tintedMaterials.set(source, variants = new Map());
    let material = variants.get(color);
    if (!material) {
        material = source.clone();
        material.color.multiply(new THREE.Color(color));
        variants.set(color, material);
    }
    return material;
}

function stationaryClip(clip: THREE.AnimationClip) {
    const result = clip.clone();
    for (const track of result.tracks) {
        if (!/(?:^|[./_ ])(?:mixamorig)?(?:hips|root|pelvis)\.position$/i.test(track.name) || track.getValueSize() !== 3) continue;
        const last = track.times.length - 1;
        const period = track.times[last] - track.times[0];
        if (period <= 0) continue;
        const dx = track.values[last * 3] - track.values[0];
        const dz = track.values[last * 3 + 2] - track.values[2];
        for (let frame = 1; frame <= last; frame++) {
            const fraction = (track.times[frame] - track.times[0]) / period;
            track.values[frame * 3] -= dx * fraction;
            track.values[frame * 3 + 2] -= dz * fraction;
        }
    }
    return result;
}

export function preparePedestrianRig({ scene, animations }: Pick<GLTF, 'scene' | 'animations'>): Rig {
    const locate = (mode: PedestrianAnimation, required = true) => {
        const matches = animations.filter(clip => clip.name.toLowerCase().includes(mode));
        const clip = matches.find(clip => clip.name.toLowerCase() === mode) ?? matches[0];
        if (!clip && required) throw new Error(`Missing pedestrian animation: ${mode}`);
        return clip && stationaryClip(clip);
    };
    return { scene, clips: {
        idle: locate('idle'), walk: locate('walk'), run: locate('run'),
        wait: locate('wait', false), talk: locate('talk', false),
        sit: locate('sit', false), phone: locate('phone', false)
    } };
}

/** The movement controller owns position. Model coordinates are glTF Y-up, +Z forward. */
export function instantiatePedestrian(rig: Rig, height: number, look?: PedestrianLook): AnimatedPedestrian {
    const model = clone(rig.scene);
    const root = new THREE.Group(), basis = new THREE.Group();
    root.name = 'Animated pedestrian';
    basis.rotation.set(Math.PI / 2, 0, Math.PI / 2, 'ZYX');
    basis.add(model);
    root.add(basis);
    root.updateMatrixWorld(true);
    const bounds = rig.bounds ??= new THREE.Box3().setFromObject(model, true);
    const modelHeight = bounds.max.z - bounds.min.z;
    if (!Number.isFinite(modelHeight) || modelHeight <= 0) throw new Error('Invalid pedestrian height');
    const scale = height / modelHeight;
    basis.scale.setScalar(scale);
    const restFloor = -bounds.min.z * scale;
    basis.position.z = restFloor;
    root.updateMatrixWorld(true);

    const skeletons = new Set<THREE.Skeleton>();
    const contact: { mesh: THREE.SkinnedMesh; vertices: number[] }[] = [];
    const point = new THREE.Vector3(), inverse = new THREE.Matrix4(), local = new THREE.Matrix4();
    let head: THREE.Bone | undefined;
    const upperArms: Array<THREE.Bone | undefined> = [], forearms: Array<THREE.Bone | undefined> = [],
        hands: Array<THREE.Bone | undefined> = [];
    const previous = new Map<THREE.Bone, THREE.Quaternion>(), adjusted = new Set<THREE.Bone>();
    const rotate = new THREE.Quaternion(), parentRotation = new THREE.Quaternion(), axis = new THREE.Vector3();
    const skinned: THREE.SkinnedMesh[] = [];
    const sole = new Map<string, { mesh: number; index: number; z: number }>();
    const cell = .008 * height;
    function adjust(bone: THREE.Bone | undefined, y: number, z: number, angle: number) {
        if (!bone?.parent) return;
        if (!adjusted.has(bone)) {
            if (!previous.has(bone)) previous.set(bone, new THREE.Quaternion());
            previous.get(bone)!.copy(bone.quaternion);
        }
        axis.set(0, y, z).transformDirection(root.matrixWorld);
        bone.parent.getWorldQuaternion(parentRotation).invert();
        axis.applyQuaternion(parentRotation);
        bone.quaternion.premultiply(rotate.setFromAxisAngle(axis, angle));
        adjusted.add(bone);
    }
    model.traverse(node => {
        // Segmented meshes overlap at the joints. They cast onto the scene;
        // receiving their own shadow produces stripes at these overlaps.
        if (node instanceof THREE.Mesh) {
            node.castShadow = true;
            if (look) node.material = Array.isArray(node.material) ? node.material.map(material => tintMaterial(material, look))
                : tintMaterial(node.material, look);
        }
        if (node instanceof THREE.Bone) {
            if (/(?:^|[_ ])(?:mixamorig)?head$/i.test(node.name)) head = node;
            const arm = /(?:^|[_ ])(upperarm|lowerarm|forearm)[_ ]([lr])$/i.exec(node.name);
            if (arm) (arm[1].toLowerCase() === 'upperarm' ? upperArms : forearms)[arm[2].toLowerCase() === 'r' ? 0 : 1] = node;
            const hand = /(?:^|[_ ])hand[_ ]([lr])$/i.exec(node.name);
            if (hand) hands[hand[1].toLowerCase() === 'r' ? 0 : 1] = node;
        }
        if (node instanceof THREE.SkinnedMesh) {
            skeletons.add(node.skeleton);
            if (!rig.support) {
                const n = node.geometry.getAttribute('position').count;
                for (let i = 0; i < n; i++) {
                    node.getVertexPosition(i, point).applyMatrix4(node.matrixWorld);
                    if (point.z > .16 * height) continue;
                    const key = `${Math.floor(point.x / cell)}:${Math.floor(point.y / cell)}`;
                    const existing = sole.get(key);
                    if (!existing || point.z < existing.z) sole.set(key, { mesh: skinned.length, index: i, z: point.z });
                }
            }
            skinned.push(node);
        }
    });
    if (!rig.support) {
        const support = skinned.map((): number[] => []);
        for (const vertex of sole.values()) support[vertex.mesh].push(vertex.index);
        rig.support = support;
    }
    rig.support.forEach((vertices, i) => {
        if (vertices.length) contact.push({ mesh: skinned[i], vertices });
    });
    root.userData.footSupportVertices = contact.reduce((sum, entry) => sum + entry.vertices.length, 0);
    const mixer = new THREE.AnimationMixer(model);
    const actions: Partial<Record<PedestrianAnimation, THREE.AnimationAction>> = {};
    for (const mode of modes) {
        const clip = rig.clips[mode];
        if (clip) actions[mode] = mixer.clipAction(clip);
    }
    let active: PedestrianAnimation = 'idle', disposed = false, sampled = false;
    actions.idle!.play();
    // Sample the neutral ankle frames before any actor-specific head/hand offsets.
    mixer.update(0);
    root.updateMatrixWorld(true);
    const turnRig = createTurnRig(root, basis, height);
    const animation: AnimatedPedestrian = {
        root,
        hasAnimation: mode => !!actions[mode],
        getHand: side => hands[side],
        update(requestedMode, speed, dt, gazeYaw = 0, gesture, sample) {
            if (disposed) return;
            turnRig?.restore();
            const mode = actions[requestedMode] ? requestedMode : 'idle';
            const action = actions[mode]!;
            for (const bone of adjusted) bone.quaternion.copy(previous.get(bone)!);
            adjusted.clear();
            const step = Math.min(.1, Math.max(0, dt));
            // A promoted rig must match the current simulation pose even when the clock is paused.
            if (sample && (!sampled || (mode !== active && !step))) {
                mixer.stopAllAction();
                action.reset().play();
                active = mode;
            } else if (mode !== active) {
                actions[active]!.fadeOut(.22);
                action.reset().fadeIn(.22).play();
                active = mode;
            }
            sampled = Boolean(sample);
            action.paused = sampled;
            if (sample) action.time = THREE.MathUtils.euclideanModulo(sample.phase, 1) * action.getClip().duration;
            const nominal = mode === 'run' ? 2.7 : 1.35;
            action.setEffectiveTimeScale(mode === 'walk' || mode === 'run' ? THREE.MathUtils.clamp(speed / nominal, .4, 1.8) : 1);
            mixer.update(step);
            // Ground the supporting sole after blending. Running has a flight phase
            // and seated people are anchored to the bench by the seat controller.
            basis.position.z = restFloor;
            root.parent?.updateWorldMatrix(true, false);
            root.updateMatrixWorld(true);
            const turn = sample?.turn;
            if (turn && turnRig && turn.progress > 0 && turn.progress < 1) {
                const lead = Math.sin(Math.PI * turn.progress) * THREE.MathUtils.clamp(turn.angle / 1.6, -1, 1);
                adjust(turnRig.spine, 0, 1, .28 * lead);
                gazeYaw += .44 * lead;
                turnRig.apply(turn);
            }
            if (Number.isFinite(gazeYaw) && Math.abs(gazeYaw) > .001)
                adjust(head, 0, 1, THREE.MathUtils.clamp(gazeYaw, -.75, .75));
            const pitch = sample?.gazePitch ?? 0;
            if (Number.isFinite(pitch) && Math.abs(pitch) > .001)
                adjust(head, -1, 0, THREE.MathUtils.clamp(pitch, -.5, .85));
            if (gesture && Number.isFinite(gesture.weight) && gesture.weight > .001) {
                const weight = THREE.MathUtils.clamp(gesture.weight, 0, 1);
                adjust(upperArms[gesture.side], -1, 0, .22 * weight);
                adjust(forearms[gesture.side], -1, 0, .85 * weight);
            }
            inverse.copy(root.matrixWorld).invert();
            let floor = turnRig && mode !== 'run' && mode !== 'sit' && contact.length ? Infinity : 0;
            for (const { mesh, vertices } of contact) {
                local.multiplyMatrices(inverse, mesh.matrixWorld);
                for (const index of vertices) {
                    mesh.getVertexPosition(index, point).applyMatrix4(local);
                    floor = Math.min(floor, point.z);
                }
            }
            if (Number.isFinite(floor)) basis.position.z -= floor;
            basis.updateMatrixWorld(true);
        },
        dispose() {
            if (disposed) return;
            disposed = true;
            mixer.stopAllAction();
            mixer.uncacheRoot(model);
            for (const skeleton of skeletons) skeleton.dispose();
            root.removeFromParent();
            root.clear();
        }
    };
    animation.update('idle', 0, 0);
    return animation;
}

function releaseRig(rig: Rig) {
    const resources = new Set<{ dispose(): void }>();
    rig.scene.traverse(node => {
        if (node instanceof THREE.SkinnedMesh) resources.add(node.skeleton);
        if (!(node instanceof THREE.Mesh)) return;
        resources.add(node.geometry);
        for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
            resources.add(material);
            if (material instanceof THREE.MeshStandardMaterial) {
                for (const tinted of tintedMaterials.get(material)?.values() ?? []) resources.add(tinted);
            }
            for (const property of Object.values(material)) if (property instanceof THREE.Texture) resources.add(property);
        }
    });
    for (const resource of resources) resource.dispose();
}

function trimCityRigs() {
    const city = [...sources.entries()].filter(([, source]) => source.city);
    let excess = city.length - MAX_CITY_RIGS;
    if (excess <= 0) return;
    city.sort(([, left], [, right]) => left.touched - right.touched);
    for (const [href, source] of city) {
        if (!source.rig || source.users) continue;
        sources.delete(href);
        releaseRig(source.rig);
        if (--excess === 0) break;
    }
}

async function loadActor(href: string, height: number, look?: PedestrianLook, city = false) {
    let source = sources.get(href);
    if (!source) {
        if ((retryAfter.get(href) ?? 0) > Date.now()) throw new Error('Pedestrian asset retry scheduled');
        const promise = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(href).then(preparePedestrianRig).then(rig => {
            retryAfter.delete(href);
            return rig;
        }).catch(error => {
            sources.delete(href);
            retryAfter.set(href, Date.now() + 15_000);
            throw error;
        });
        source = { promise, city, touched: 0, users: 0 };
        sources.set(href, source);
    }
    const entry = source;
    entry.touched = ++cacheClock;
    entry.users++;
    try {
        entry.rig = await entry.promise;
        const actor = instantiatePedestrian(entry.rig, height, city ? undefined : look);
        const dispose = actor.dispose;
        let released = false;
        actor.dispose = () => {
            if (released) return;
            released = true;
            dispose();
            entry.users--;
            trimCityRigs();
        };
        trimCityRigs();
        return actor;
    } catch (error) {
        entry.users--;
        throw error;
    }
}

export async function loadAnimatedPedestrian(model: Model, height: number, variant = 0, look?: PedestrianLook) {
    const href = urls[model][pedestrianVariant(variant)]();
    return loadActor(href, height, look);
}

export async function loadCityPedestrian(item: Pick<CityPedestrianItem, 'id' | 'height'>, scale = 1, look?: PedestrianLook) {
    if (!/^C\d{3}$/.test(item.id)) throw new Error('Invalid city pedestrian ID');
    const actor = await loadActor(cityPedestrianAssetUrl(item.id + '.glb'), item.height * scale, look, true);
    actor.root.userData.cityPedestrianId = item.id;
    return actor;
}

export function pedestrianAnimationSlot() {
    let instance: AnimatedPedestrian | undefined, pending = false, wanted = false, retry = 0;
    let requestedKey = '', instanceKey = '';
    const clear = (root: THREE.Group) => {
        wanted = false;
        instance?.dispose();
        instance = undefined;
        delete root.userData.animatedPedestrian;
    };
    return {
        get instance() { return instance; },
        get pending() { return pending; },
        clear,
        update(root: THREE.Group, needed: boolean, load: () => Promise<AnimatedPedestrian>, onLoaded: () => void, key = '') {
            if (key !== requestedKey) retry = 0;
            requestedKey = key;
            wanted = needed;
            if (!needed) {
                clear(root);
                return;
            }
            if (instance && instanceKey !== key) {
                instance.dispose();
                instance = undefined;
                delete root.userData.animatedPedestrian;
            }
            if (!instance && !pending && Date.now() >= retry) {
                pending = true;
                void load().then(animated => {
                    if (!wanted || requestedKey !== key) { animated.dispose(); return; }
                    instance = animated;
                    instanceKey = key;
                    root.add(animated.root);
                    root.userData.animatedPedestrian = true;
                    onLoaded();
                }).catch(() => { if (requestedKey === key) retry = Date.now() + 15_000; }).finally(() => { pending = false; });
            }
        }
    };
}
