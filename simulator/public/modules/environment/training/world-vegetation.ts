import * as THREE from 'three';
import { createRuTreeMesh, TRAINING_TREE_BOUNDS, trainingTreeStretch } from '../obstacles/trees-ru.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { trainingHeightAt } from './world-plan.js';
import type { TrainingLayout } from './layout.js';

/**
 * Species by `variant`: 0 spruce, 1 birch, 2 poplar, 3 pine, 4 shrub, 5 maple, all from Blender (environment/obstacles/trees-ru.ts). Each is one instanced mesh per material, shared by every
 * plant of the species; `height` is the nominal unit height, `leafy` tells the seasons which ones turn.
 */
export const SPECIES: Record<number, { make: () => THREE.Group; height: number; leafy: boolean; name: string }> = {
    0: { make: () => createRuTreeMesh('Spruce'), height: 2.1, leafy: false, name: 'Еловые рощи' },
    1: { make: () => createRuTreeMesh('Birch'), height: 2, leafy: true, name: 'Лиственные деревья' },
    2: { make: () => createRuTreeMesh('Poplar'), height: 2.8, leafy: true, name: 'Тополя' },
    3: { make: () => createRuTreeMesh('Pine'), height: 2.2, leafy: false, name: 'Сосны' },
    4: { make: () => createRuTreeMesh('Shrub'), height: .6, leafy: true, name: 'Кусты' },
    5: { make: () => createRuTreeMesh('Maple'), height: 1.8, leafy: true, name: 'Клёны' }
};

/**
 * A species as two draw batches, whatever it is made of: bark (trunk, roots) and foliage. The lobes keep their own greens as vertex colours
 * relative to the mean green of the material, so the seasons can still tint the material as a whole.
 */
function mergeSpecies(template: THREE.Group): Array<{ geometry: THREE.BufferGeometry; material: THREE.Material }> {
    template.updateWorldMatrix(true, true);
    const meshes = template.children.filter(node => node instanceof THREE.Mesh) as THREE.Mesh[];
    const leaf = meshes.filter(m => (m.material as THREE.MeshStandardMaterial).color.g > (m.material as THREE.MeshStandardMaterial).color.r);
    const bark = meshes.filter(m => !leaf.includes(m));
    const baked = (list: THREE.Mesh[], colors: (m: THREE.Mesh) => THREE.Color | null) => list.map(m => {
        let g = m.geometry.clone().applyMatrix4(m.matrixWorld);
        if (g.index) g = g.toNonIndexed();
        g.deleteAttribute('uv');
        const color = colors(m);
        if (color) {
            const data = new Float32Array(g.attributes.position.count * 3);
            for (let i = 0; i < data.length; i += 3) { data[i] = color.r; data[i + 1] = color.g; data[i + 2] = color.b; }
            g.setAttribute('color', new THREE.BufferAttribute(data, 3));
        }
        return g;
    });
    const out: Array<{ geometry: THREE.BufferGeometry; material: THREE.Material }> = [];
    const barkColours = new Set(bark.map(m => (m.material as THREE.MeshStandardMaterial).color.getHex()));
    if (bark.length && barkColours.size <= 1) {
        const geometry = mergeGeometries(baked(bark, () => null));
        if (geometry) out.push({ geometry, material: bark[0].material as THREE.Material });
    } else if (bark.length) {
        // Bark of several colours (the dark marks on a birch): kept as vertex colours relative to the mean, like the lobes.
        const mean = new THREE.Color(0, 0, 0);
        for (const m of bark) mean.add((m.material as THREE.MeshStandardMaterial).color);
        mean.multiplyScalar(1 / bark.length);
        const geometry = mergeGeometries(baked(bark, m => { const c = (m.material as THREE.MeshStandardMaterial).color; return new THREE.Color(c.r / mean.r, c.g / mean.g, c.b / mean.b); }));
        const material = (bark[0].material as THREE.MeshStandardMaterial).clone();
        material.color.copy(mean); material.vertexColors = true;
        if (geometry) out.push({ geometry, material });
    }
    if (leaf.length) {
        const mean = new THREE.Color(0, 0, 0);
        for (const m of leaf) mean.add((m.material as THREE.MeshStandardMaterial).color);
        mean.multiplyScalar(1 / leaf.length);
        const geometry = mergeGeometries(baked(leaf, m => { const c = (m.material as THREE.MeshStandardMaterial).color; return new THREE.Color(c.r / mean.r, c.g / mean.g, c.b / mean.b); }));
        const material = (leaf[0].material as THREE.MeshStandardMaterial).clone();
        material.color.copy(mean); material.vertexColors = true;
        if (geometry) out.push({ geometry, material });
    }
    return out;
}

export function addWorldVegetation(group: THREE.Group, layout: TrainingLayout): void {
    for (const variant of Object.keys(SPECIES).map(Number)) {
        const trees = layout.objects.filter(p => p.type === 'tree' && (p.variant ?? 0) === variant);
        if (!trees.length) continue;
        const species = SPECIES[variant], template = species.make();
        template.updateWorldMatrix(true, true);
        // Interleaved order: drawing only the first N instances (low graphics tiers) thins the forest evenly.
        const order = trees.map((_, i) => i).sort((a, b) => ((a * 0.6180339887) % 1) - ((b * 0.6180339887) % 1));
        const treeData = order.map(treeIndex => {
            const p = trees[treeIndex], bounds = TRAINING_TREE_BOUNDS[variant];
            const verticalScale = p.scale * trainingTreeStretch(p.x, p.y);
            return { x: p.x, y: p.y, z: trainingHeightAt(layout, p.x, p.y), radius: bounds.crown * p.scale,
                trunkRadius: bounds.trunk * p.scale, canopyBase: bounds.low * verticalScale, height: bounds.high * verticalScale, variant };
        });
        const matrix = new THREE.Matrix4(), rotation = new THREE.Quaternion();
        for (const { geometry, material } of mergeSpecies(template)) {
            const mesh = new THREE.InstancedMesh(geometry, material, trees.length);
            order.forEach((treeIndex, i) => {
                const p = trees[treeIndex];
                rotation.setFromAxisAngle(new THREE.Vector3(0, 0, 1), i * 2.399);
                // Each plant gets its own turn and a slightly different height: no two neighbours are copies.
                const stretch = trainingTreeStretch(p.x, p.y);
                matrix.compose(new THREE.Vector3(p.x, p.y, treeData[i].z), rotation, new THREE.Vector3(p.scale, p.scale, p.scale * stretch));
                mesh.setMatrixAt(i, matrix);
            });
            mesh.instanceMatrix.needsUpdate = true;
            mesh.computeBoundingBox(); mesh.computeBoundingSphere();
            mesh.castShadow = true; mesh.receiveShadow = true;
            mesh.userData.treeTotal = trees.length;
            mesh.name = species.name;
            // Only one batch owns tree collisions; remaining material batches are visual.
            if (!group.getObjectByName(`tree-collisions-${variant}`)) {
                mesh.name = `tree-collisions-${variant}`;
                mesh.userData.trainingTrees = treeData;
            } else mesh.userData.collidable = false;
            group.add(mesh);
        }
    }
}
