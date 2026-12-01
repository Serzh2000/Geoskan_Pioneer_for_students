import * as THREE from 'three';
import { collisionBoxBounds } from './utils.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import kit from '../../../assets/models/props/yard-ru-v1.mesh.json';

export const yardKit = kit;
export type YardAsset = keyof typeof kit.assets;
export type YardBox = [number, number, number, number, number, number];
export type YardPlacement = { asset: YardAsset; x: number; y: number; angle: number; z?: number; scaleX?: number; sharedPost?: boolean; color?: number };

type Part = (typeof kit.assets)[YardAsset][number];
type MaterialSpec = { color: number[]; roughness: number; metalness: number; doubleSided?: boolean; opacity?: number; emission?: number; baseColorTexture?: string };
const materials: Record<string, MaterialSpec> = kit.materials;
const metadata: Record<YardAsset, { bbox: number[]; leadingPostIndexCount?: Record<string, number> }> = kit.meta;
const geometries = new WeakMap<Part, THREE.BufferGeometry>();
let netTexture: THREE.Texture | undefined;

function materialOf(name: string, vertexColors = false): THREE.MeshStandardMaterial {
    const spec = materials[name], glass = name === 'glass_clear';
    const color = new THREE.Color().fromArray(spec.color);
    if (spec.baseColorTexture && !netTexture && typeof Image !== 'undefined') {
        netTexture = new THREE.TextureLoader().load(spec.baseColorTexture);
        netTexture.wrapS = netTexture.wrapT = THREE.RepeatWrapping;
        netTexture.colorSpace = THREE.SRGBColorSpace;
    }
    return new THREE.MeshStandardMaterial({
        name: name === 'lamp_glow' ? 'LampLens' : name,
        color: vertexColors ? 0xffffff : color, vertexColors, roughness: spec.roughness, metalness: spec.metalness,
        side: spec.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
        opacity: spec.opacity ?? 1, transparent: glass, depthWrite: !glass, forceSinglePass: glass,
        map: spec.baseColorTexture ? netTexture ?? null : null, alphaTest: spec.baseColorTexture ? .4 : 0,
        emissive: spec.emission ? color : 0, emissiveIntensity: 0
    });
}

function geometryOf(part: Part): THREE.BufferGeometry {
    let geometry = geometries.get(part);
    if (!geometry) {
        geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(part.position, 3));
        geometry.setAttribute('normal', new THREE.Float32BufferAttribute(part.normal, 3));
        if ('uv' in part && part.uv) geometry.setAttribute('uv', new THREE.Float32BufferAttribute(part.uv, 2));
        geometry.setIndex(part.index);
        geometries.set(part, geometry);
    }
    return geometry;
}

export function yardBounds(asset: YardAsset): YardBox {
    return metadata[asset].bbox as YardBox;
}

export function yardCollision(asset: YardAsset): YardBox[] {
    return kit.collision[asset] as YardBox[];
}

export function setYardCollision(shape: THREE.Group, boxes: YardBox[]): void {
    shape.userData.collisionBoxes = boxes;
    shape.userData.collisionBounds = collisionBoxBounds(boxes);
}

export function addYardCollider(root: THREE.Group, item: YardPlacement): void {
    const shape = new THREE.Group();
    shape.name = item.asset;
    shape.position.set(item.x, item.y, item.z ?? 0);
    shape.rotation.z = item.angle;
    setYardCollision(shape, yardCollision(item.asset));
    root.add(shape);
}

export function createYardAsset(asset: YardAsset, group = new THREE.Group()): THREE.Group {
    group.userData.collisionBoxes = yardCollision(asset);
    for (const part of kit.assets[asset]) {
        const mesh = new THREE.Mesh(geometryOf(part), materialOf(part.material));
        mesh.userData.sharedGeometry = true;
        mesh.castShadow = !mesh.material.transparent;
        mesh.receiveShadow = true;
        group.add(mesh);
    }
    return group;
}

/** Bake static copies into one indexed mesh per material. Colour overrides affect garage doors only. */
export function addYardBatches(root: THREE.Group, placements: readonly YardPlacement[]): void {
    const batches = new Map<string, THREE.BufferGeometry[]>();
    const matrix = new THREE.Matrix4(), color = new THREE.Color();
    for (const item of placements) {
        matrix.makeRotationZ(item.angle).scale(new THREE.Vector3(item.scaleX ?? 1, 1, 1)).setPosition(item.x, item.y, item.z ?? 0);
        for (const part of kit.assets[item.asset]) {
            const { material } = part, geometry = geometryOf(part).clone().applyMatrix4(matrix);
            const skip = item.sharedPost ? metadata[item.asset].leadingPostIndexCount?.[material] : undefined;
            if (skip || (item.scaleX ?? 1) < 0) {
                const index = part.index.slice(skip ?? 0);
                if ((item.scaleX ?? 1) < 0) for (let i = 0; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]];
                geometry.setIndex(index);
            }
            if (material === 'gate') {
                if (item.color === undefined) color.fromArray(materials.gate.color);
                else color.setHex(item.color);
                const colors = new Float32Array(geometry.attributes.position.count * 3);
                for (let i = 0; i < colors.length; i += 3) color.toArray(colors, i);
                geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
            }
            if (material !== 'net') geometry.deleteAttribute('uv');
            const batch = batches.get(material);
            if (batch) batch.push(geometry); else batches.set(material, [geometry]);
        }
    }
    for (const [name, parts] of batches) {
        const geometry = mergeGeometries(parts)!;
        for (const part of parts) part.dispose();
        const mesh = new THREE.Mesh(geometry, materialOf(name, name === 'gate'));
        mesh.castShadow = !mesh.material.transparent;
        mesh.receiveShadow = true;
        if (mesh.material.transparent) mesh.userData.noShadowLod = true;
        root.add(mesh);
    }
}
