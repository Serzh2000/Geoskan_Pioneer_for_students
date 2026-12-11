import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { pedestrianCastHeight, pedestrianCastVariant, pedestrianMaterialTint, type PedestrianAnimation } from './animated-pedestrian.js';
import type { CivilianAppearance } from './person-appearance.js';
import { cityPedestrianAssetUrl } from './city-pedestrian-url.js';
import { createCityCrowdBatch, TURN_STRIDE, type CityMotion } from './city-crowd-batch.js';
import { bindBakedPedestrian, type BakedPedestrian } from './pedestrian-projection.js';

type Tier = 'mid' | 'far';
type Template = { mesh: THREE.Mesh; names: string[]; height: number; floor: number; seat?: number };
const templates = new Map<string, Template>(), pending = new Set<string>(), retry = new Map<string, number>();
const material = new THREE.MeshLambertMaterial({ vertexColors: true });
const cityMaterial = new THREE.MeshLambertMaterial({vertexColors:true});
const basis = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, Math.PI / 2, 'ZYX'));
const dyeNames = ['skin', 'hair', 'top', 'trousers', 'shoe'];
const palettes = new WeakMap<CivilianAppearance, THREE.Color[]>();
// Dye the five surfaces per instance so neighbours of different colours can share a draw call.
material.onBeforeCompile = shader => {
    const inputs = dyeNames.map((_, i) => `attribute vec3 dye${i};`).join('\n');
    const select = dyeNames.map((_, i) => `if (dyeChannel == ${i}.0) vColor.rgb *= dye${i};`).join('\n');
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\nattribute float dyeChannel;\n${inputs}`)
        .replace('#include <color_vertex>', `#include <color_vertex>\n${select}`);
};

function dyeChannel(name: string) {
    const part = name.slice(name.lastIndexOf('/') + 1).trim().toLowerCase();
    if (part === 'beard' || part === 'eyebrows') return 1;
    if (part === 'bottom') return 3;
    if (part === 'shoes') return 4;
    return dyeNames.indexOf(part);
}

function requestTemplate(file: string) {
    if (!pending.has(file) && Date.now() >= (retry.get(file) ?? 0)) {
        pending.add(file);
        const url = file.startsWith('C') ? cityPedestrianAssetUrl('lod/' + file + '.glb') :
            new URL(`../../assets/models/people/lod/${file}.glb`, import.meta.url).href;
        void new GLTFLoader().loadAsync(url).then(gltf => {
            const mesh = gltf.scene.children[0] as THREE.Mesh;
            const { materialNames, bindHeight, bindFloor, seatHeight } = mesh.userData;
            const g = mesh.geometry, poses = g?.morphAttributes.position;
            if (!mesh.isMesh || !(bindHeight > 0) || !Array.isArray(materialNames) ||
                !(poses?.length === 12 || (poses?.length === 13 && seatHeight > 0))) throw new Error('Invalid pedestrian LOD');
            g.computeVertexNormals();
            const position = g.getAttribute('position'), normal = g.getAttribute('normal');
            g.morphAttributes.normal = poses.map(delta => {
                const points = new Float32Array(position.count * 3);
                for (let i = 0; i < position.count; i++) {
                    points[3*i] = position.getX(i) + delta.getX(i);
                    points[3*i+1] = position.getY(i) + delta.getY(i);
                    points[3*i+2] = position.getZ(i) + delta.getZ(i);
                }
                const pose = new THREE.BufferGeometry();
                pose.setIndex(g.index);
                pose.setAttribute('position', new THREE.BufferAttribute(points, 3));
                pose.computeVertexNormals();
                const n = pose.getAttribute('normal') as THREE.BufferAttribute;
                for (let i = 0; i < n.array.length; i++) n.array[i] -= normal.array[i];
                return n;
            });
            templates.set(file, { mesh, names: materialNames, height: bindHeight, floor: bindFloor, seat: seatHeight });
            retry.delete(file);
        }).catch(() => retry.set(file, Date.now() + 15000)).finally(() => pending.delete(file));
    }
}

/** Crowd models share their baked motion on the GPU. The original cast also supplies separate dyes per instance. */
export function createBakedCrowd(root: THREE.Group, capacity: number) {
    type Batch = { mesh: THREE.InstancedMesh; pose: THREE.Mesh; dyes: THREE.InstancedBufferAttribute[] };
    const batches = new Map<string, Batch>();
    const transform = new THREE.Matrix4(), offset = new THREE.Vector3(), size = new THREE.Vector3();
    let cityCrowd: ReturnType<typeof createCityCrowdBatch> | undefined;
    const residents: THREE.Object3D[] = [];
    function markResident(actor: THREE.Object3D, id: string | undefined, tier: Tier, mesh: BakedPedestrian['mesh'],
        slot: number, template: Template, mode: CityMotion, phase: number) {
        if (id) {
            bindBakedPedestrian(actor, mesh, slot, template.mesh.geometry, template.height, mode, phase);
            actor.userData.cityLodId = id;
            actor.userData.cityLodTier = tier;
            residents.push(actor);
        }
        return true;
    }
    function clearResidents() {
        for (const actor of residents) {
            delete actor.userData.cityLodId;
            delete actor.userData.cityLodTier;
        }
        residents.length = 0;
    }

    function makeBatch(template: Template, slotsPerBatch: number, authored: boolean) {
        const src = template.mesh.geometry;
        const geometry = new THREE.BufferGeometry();
        geometry.setIndex(src.index);
        geometry.setAttribute('position', src.getAttribute('position'));
        geometry.setAttribute('normal', src.getAttribute('normal'));
        geometry.morphAttributes = src.morphAttributes;
        geometry.morphTargetsRelative = true;
        geometry.setAttribute('color', src.getAttribute('color'));
        const slots = src.getAttribute('_slot'), channels = template.names.map(dyeChannel);
        geometry.setAttribute('dyeChannel', new THREE.Float32BufferAttribute(
            Float32Array.from({ length: slots.count }, (_, i) => channels[slots.getX(i)]), 1));
        const dyes = (authored ? [] : dyeNames).map((_, i) => {
            const attr = new THREE.InstancedBufferAttribute(new Float32Array(slotsPerBatch * 3), 3);
            geometry.setAttribute(`dye${i}`, attr.setUsage(THREE.DynamicDrawUsage));
            return attr;
        });
        const surface = authored ? cityMaterial : material;
        const pose = new THREE.Mesh(geometry, surface);
        const mesh = new THREE.InstancedMesh(geometry, surface, slotsPerBatch);
        mesh.setMorphAt(0, pose); // Allocate the entire instance weight texture before count varies.
        mesh.count = 0;
        mesh.frustumCulled = false;
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.userData.collidable = false;
        mesh.name = 'Quaternius · массовка';
        root.add(mesh);
        return { mesh, pose, dyes };
    }

    return {
        cityPending(item: { id: string }, tier: Tier) {
            return pending.has(item.id + '_' + tier);
        },
        begin() {
            clearResidents();
            cityCrowd?.begin();
            for (const { mesh } of batches.values()) { mesh.count = 0; mesh.visible = false; }
        },
        add(look: CivilianAppearance, actor: THREE.Object3D, heightScale: number, mode: PedestrianAnimation | 'turn',
            phase: number, tier: Tier, city?: { id: string; height: number }, seatHeight = .46) {
            if (typeof WebGLRenderingContext === 'undefined' || capacity < 1 ||
                (mode !== 'walk' && mode !== 'idle' && mode !== 'run' && mode !== 'turn' && !(mode === 'sit' && city))) return false;
            const variant = city ? undefined : pedestrianCastVariant(look);
            const pilot = variant === undefined ? undefined : `UBC_${look.sex === 'female' ? 'Female' : 'Male'}_0${variant + 1}`;
            const model = city?.id ?? pilot;
            if (!model) return false;
            const file = model + '_' + tier;
            const template = templates.get(file);
            if (!template) { requestTemplate(file); return false; }
            const scale = (city?.height ?? pedestrianCastHeight(look.sex, variant!)) * heightScale / template.height;
            actor.updateMatrix();
            const seated = mode === 'sit';
            if (seated && template.seat === undefined) return false;
            const lift = seated ? seatHeight - template.seat! * scale : 0;
            transform.compose(offset.set(0, 0, lift - template.floor * scale), basis, size.setScalar(scale)).premultiply(actor.matrix);
            if (city) {
                cityCrowd ??= createCityCrowdBatch(root, capacity);
                if (cityCrowd.add(template.mesh.geometry, transform, mode, phase)) {
                    return markResident(actor, city.id, tier, cityCrowd.mesh, cityCrowd.lastSlot, template, mode, phase);
                }
            }
            // Each model has its own GPU morph-weight texture. Allocate rows for neighbours
            // sharing this shape, instead of uploading room for the whole city on every draw.
            const slotsPerBatch = Math.min(capacity, city ? 4 : 32);
            let key = file, page = 0, batch = batches.get(key);
            while (batch && batch.mesh.count === slotsPerBatch) {
                if (++page * slotsPerBatch >= capacity) return false;
                key = file + ':' + page;
                batch = batches.get(key);
            }
            if (!batch) { batch = makeBatch(template, slotsPerBatch, !!city); batches.set(key, batch); }
            const { mesh, pose, dyes } = batch, weights = pose.morphTargetInfluences!;
            if (mesh.count >= capacity) return false;
            if (dyes.length) {
                let palette = palettes.get(look);
                if (!palette) {
                    palette = dyeNames.map(name => new THREE.Color(pedestrianMaterialTint(name, look) ?? 0xffffff));
                    palettes.set(look, palette);
                }
                for (let i = 0; i < dyes.length; i++) {
                    const color = palette[i];
                    dyes[i].setXYZ(mesh.count, color.r, color.g, color.b);
                }
            }
            weights.fill(0);
            if (seated) weights[12] = 1;
            else if (mode !== 'idle') {
                const t = THREE.MathUtils.euclideanModulo(phase / (2 * Math.PI), 1) * 6;
                const i = Math.floor(t), offset = mode === 'run' ? 6 : 0;
                const stride = mode === 'turn' ? TURN_STRIDE : 1;
                weights[offset + i] = stride * (1 - (t - i));
                weights[offset + (i + 1) % 6] = stride * (t - i);
            }
            mesh.setMatrixAt(mesh.count, transform);
            mesh.setMorphAt(mesh.count++, pose);
            mesh.visible = true;
            return markResident(actor, city?.id, tier, mesh, mesh.count - 1, template, mode, phase);
        },
        end() {
            cityCrowd?.end();
            for (const { mesh, dyes } of batches.values()) {
                if (!mesh.count) continue;
                for (const dye of dyes) dye.needsUpdate = true;
                mesh.instanceMatrix.needsUpdate = true;
                mesh.morphTexture!.needsUpdate = true;
            }
        },
        dispose() {
            clearResidents();
            cityCrowd?.dispose();
            cityCrowd = undefined;
            for (const { mesh } of batches.values()) {
                mesh.removeFromParent();
                mesh.dispose();
                mesh.geometry.dispose();
            }
            batches.clear();
        }
    };
}
