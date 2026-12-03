import * as THREE from 'three';
import civic from '../../../assets/models/props/kudrovo-civic-v1.mesh.json';
import retail from '../../../assets/models/props/kudrovo-retail-v1.mesh.json';
import { START } from './plan.js';

import { IndexedLandscape } from './tiles.js';
import type { FacadeStyle } from './facade-atlas.js';

export function addLandmarks(root: IndexedLandscape, styles: Map<string, FacadeStyle>, snapshot: string) {
    for (const pack of [retail, civic]) {
        // Detailed meshes must match the building footprints in this snapshot.
        if (pack.snapshot === snapshot) addPack(root, pack, styles);
    }
}

function addPack(root: IndexedLandscape, pack: typeof retail, styles: Map<string, FacadeStyle>) {
    const material = new THREE.MeshLambertMaterial({
        vertexColors: true,
        side: THREE.DoubleSide
    });
    for (const asset of pack.assets) {
        const style = styles.get(asset.id);
        const palette = style
            ? [style.glass, style.accent, style.secondary].map((hex) => new THREE.Color(hex).toArray())
            : pack.colors;
        const pos: number[] = [],
            rgb: number[] = [];
        for (let i = 0; i < asset.index.length; i += 3) {
            const slot = asset.material[i / 3];
            const triangle = asset.index.slice(i, i + 3);
            const heights = triangle.map((v) => asset.position[v * 3 + 2]);
            const dome = style?.id === 'john' && slot === 2 && Math.max(...heights) - Math.min(...heights) > 0.15;
            const c = dome ? [0.64, 0.4, 0.11] : palette[slot];
            for (const v of asset.index.slice(i, i + 3)) {
                pos.push(...asset.position.slice(v * 3, v * 3 + 3));
                rgb.push(c[0], c[1], c[2]);
            }
        }
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geometry.setAttribute('color', new THREE.Float32BufferAttribute(rgb, 3));
        geometry.computeVertexNormals();
        geometry.computeBoundingSphere();
        const mesh = new THREE.Mesh(geometry, material);
        mesh.name = asset.name;
        mesh.position.set(asset.origin[0] - START[0], asset.origin[1] - START[1], 0);
        mesh.receiveShadow = true;
        // The windows belong to the footprint collider. A modelled roof can stand above it.
        geometry.computeBoundingBox();
        const { min, max } = geometry.boundingBox!;
        root.addSurface(mesh, [
            min.x + mesh.position.x,
            min.y + mesh.position.y,
            max.x + mesh.position.x,
            max.y + mesh.position.y
        ]);
    }
}
