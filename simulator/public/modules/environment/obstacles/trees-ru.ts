import * as THREE from 'three';
import kit from '../../../assets/models/props/trees-ru-v2.mesh.json';
import { setCommonMeta, applyShadows } from './utils.js';

/*
 * Trees of a Russian town made in Blender (tools/build_trees_ru.py): birch, spruce, pyramidal poplar, pine, maple and a shrub,
 * 200–300 triangles each, plus a cheaper LOD1 of about 70. Unit plants: metres, Z up, the foot of the trunk at the origin, about 2 m tall; the maps scale them.
 * Bark and foliage are separate materials (foliage is the greener one), which is how world-vegetation.ts batches them.
 */
export type RuTree = keyof typeof kit.assets;

const names: Record<string, string> = { Birch: 'Берёза', Spruce: 'Ель', Poplar: 'Тополь', Pine: 'Сосна', Maple: 'Клён', Shrub: 'Куст' };
const labelOf = (name: RuTree) => names[name.replace('_LOD1', '')];

type Part = { material: string; position: number[]; normal: number[]; index: number[] };
type Material = { color: number[]; roughness: number; metalness: number };

export const TRAINING_TREES = ['Spruce', 'Birch', 'Poplar', 'Pine', 'Shrub', 'Maple'] as const;

/** Radial envelope of the actual vertices. A circle is invariant under the instanced azimuth. */
export const TRAINING_TREE_BOUNDS = TRAINING_TREES.map(name => {
    let trunk = 0, low = Infinity, high = 0, crown = 0;
    const upperBark: Array<{ r: number; z: number }> = [];
    for (const part of kit.assets[name]) {
        const [red, green] = (kit.materials as Record<string, Material>)[part.material].color;
        for (let i = 0; i < part.position.length; i += 3) {
            const [x, y, z] = [part.position[i], part.position[i + 1], part.position[i + 2]];
            const r = Math.hypot(x, y);
            if (green > red) {
                low = Math.min(low, z); high = Math.max(high, z); crown = Math.max(crown, r);
            } else if (z <= .25) trunk = Math.max(trunk, r);
            else upperBark.push({ r, z });
        }
    }
    for (const { r, z } of upperBark) {
        high = Math.max(high, z);
        if (r > trunk) { crown = Math.max(crown, r); low = Math.min(low, z); }
    }
    return { trunk, crown, low, high };
});

export function trainingTreeStretch(x: number, y: number): number {
    const n = Math.sin(x * 12.9898 + Math.abs(y) * 78.233) * 43758.5453;
    return .9 + .25 * (n - Math.floor(n));
}

const geometryCache = new Map<string, THREE.BufferGeometry>();

export function createRuTreeMesh(name: RuTree): THREE.Group {
    const group = setCommonMeta(new THREE.Group(), labelOf(name), { collidableRadius: 0.5 });
    const parts = (kit.assets as Record<string, Part[]>)[name];
    for (const [i, part] of parts.entries()) {
        const key = `${name}:${i}`;
        let geometry = geometryCache.get(key);
        if (!geometry) {
            geometry = new THREE.BufferGeometry();
            geometry.setAttribute('position', new THREE.Float32BufferAttribute(part.position, 3));
            geometry.setAttribute('normal', new THREE.Float32BufferAttribute(part.normal, 3));
            geometry.setIndex(part.index);
            geometry.computeBoundingBox(); geometry.computeBoundingSphere();
            geometryCache.set(key, geometry);
        }
        const config = (kit.materials as Record<string, Material>)[part.material];
        const color = new THREE.Color().setRGB(config.color[0], config.color[1], config.color[2], THREE.LinearSRGBColorSpace);
        const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ name: part.material, color, roughness: config.roughness, metalness: config.metalness }));
        group.add(mesh);
    }
    applyShadows(group);
    return group;
}
