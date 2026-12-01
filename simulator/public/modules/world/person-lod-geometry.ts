import * as THREE from 'three';
import baked from '../../assets/models/props/people-ru-lod.json';

type DistancePart = { xyz: number[]; index: number[]; color: number[] };
const parts: Record<string, DistancePart[]> = baked;

/** Positions use the Blender joint origin, in millimetres. Colours are per face. */
export function bakedPersonSegment(name: string, level: 1 | 2): THREE.BufferGeometry {
    const part = parts[name][level - 1];
    const shape = new THREE.BufferGeometry();
    shape.setAttribute('position', new THREE.Float32BufferAttribute(part.xyz.map(mm => mm * .001), 3));
    shape.setIndex(part.index);
    shape.computeVertexNormals();
    const pos = shape.getAttribute('position');
    const normal = shape.getAttribute('normal');
    const positions: number[] = [], normals: number[] = [], colors: number[] = [], indices: number[] = [];
    const vertexByColor = new Map<number, number>();
    const color = new THREE.Color();
    for (let i = 0; i < part.index.length; i++) {
        const vertex = part.index[i];
        const rgb = part.color[Math.floor(i / 3)];
        // Share geometry across adjacent triangles of the same colour, but keep
        // clothing and skin boundaries sharp without splitting the normals.
        const key = vertex * 0x1000000 + rgb;
        let index = vertexByColor.get(key);
        if (index === undefined) {
            index = positions.length / 3;
            vertexByColor.set(key, index);
            positions.push(pos.getX(vertex), pos.getY(vertex), pos.getZ(vertex));
            normals.push(normal.getX(vertex), normal.getY(vertex), normal.getZ(vertex));
            color.setHex(rgb);
            colors.push(color.r, color.g, color.b);
        }
        indices.push(index);
    }
    shape.dispose();
    const result = new THREE.BufferGeometry();
    result.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    result.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    result.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    result.setIndex(indices);
    return result;
}
