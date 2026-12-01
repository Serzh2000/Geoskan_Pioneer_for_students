import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import kit from '../../../assets/models/props/street-ru-v1.mesh.json';

export const streetKit = kit;
export type StreetAsset = keyof typeof kit.assets;
type Part = (typeof kit.assets)[StreetAsset][number];
type MaterialConfig = { color: number[]; roughness: number; metalness: number; emission?: number; opacity?: number };
type Pivot = { position: number[]; axis?: number[]; workingOffset?: number[] };
const materials: Record<string, MaterialConfig> = kit.materials;
export const streetPivots: Record<string, Pivot> = kit.meta.pivots;

const geometries = new WeakMap<Part, THREE.BufferGeometry>();

/** The JSON stores vertices relative to the asset root, including for moving parts. */
export function streetGeometry(part: Part): THREE.BufferGeometry {
    let geometry = geometries.get(part);
    if (!geometry) {
        geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(part.position, 3));
        geometry.setAttribute('normal', new THREE.Float32BufferAttribute(part.normal, 3));
        geometry.setIndex(part.index);
        const pivot = streetPivots[part.name];
        if (pivot) geometry.translate(-pivot.position[0], -pivot.position[1], -pivot.position[2]);
        geometry.computeBoundingBox();
        geometry.computeBoundingSphere();
        geometries.set(part, geometry);
    }
    return geometry;
}

function streetColor(config: MaterialConfig): THREE.Color {
    return new THREE.Color().setRGB(config.color[0], config.color[1], config.color[2]);
}

export function streetMaterial(name: string): THREE.MeshStandardMaterial {
    const config = materials[name], color = streetColor(config);
    const transparent = config.opacity !== undefined;
    return new THREE.MeshStandardMaterial({
        name, color, roughness: config.roughness, metalness: config.metalness,
        emissive: config.emission ? color : 0, emissiveIntensity: config.emission ?? 0,
        transparent, opacity: transparent ? .25 : 1, depthWrite: !transparent,
        side: transparent ? THREE.DoubleSide : THREE.FrontSide, forceSinglePass: transparent
    });
}

/** Opaque pieces with fixed colours can share one material and one draw call. */
export function mergeStreetColors(parts: readonly Part[]): THREE.BufferGeometry {
    const pieces = parts.map(part => {
        const geometry = streetGeometry(part).clone();
        const color = streetColor(materials[part.material]);
        const vertices = new Float32Array(geometry.attributes.position.count * 3);
        for (let i = 0; i < vertices.length; i += 3) color.toArray(vertices, i);
        geometry.setAttribute('color', new THREE.BufferAttribute(vertices, 3));
        return geometry;
    });
    const merged = mergeGeometries(pieces)!;
    pieces.forEach(geometry => geometry.dispose());
    return merged;
}

export function createStreetAsset(name: StreetAsset, group = new THREE.Group()): THREE.Group {
    const nodes = new Map<string, THREE.Group>();
    const assetMaterials = new Map<string, THREE.MeshStandardMaterial>();
    for (const part of kit.assets[name]) {
        let material = assetMaterials.get(part.material);
        if (!material) assetMaterials.set(part.material, material = streetMaterial(part.material));
        const mesh = new THREE.Mesh(streetGeometry(part), material);
        mesh.name = part.name;
        mesh.userData.sharedGeometry = true;
        if (material.transparent) mesh.userData.noShadowLod = true;
        mesh.castShadow = !material.transparent;
        mesh.receiveShadow = true;
        const pivot = streetPivots[part.name];
        if (!pivot) {
            group.add(mesh);
            continue;
        }
        let node = nodes.get(part.name);
        if (!node) {
            node = new THREE.Group();
            node.name = part.name;
            node.position.fromArray(pivot.position);
            group.add(node);
            nodes.set(part.name, node);
        }
        mesh.name = part.material;
        node.add(mesh);
    }
    return group;
}

export function setRepairTruckOutriggers(truck: THREE.Object3D, deployed: boolean): void {
    for (const node of truck.children) {
        const pivot = streetPivots[node.name];
        if (!pivot?.workingOffset) continue;
        const [x, y, z] = pivot.position;
        const [dx, dy, dz] = pivot.workingOffset;
        node.position.set(deployed ? x + dx : x, deployed ? y + dy : y, deployed ? z + dz : z);
    }
}
