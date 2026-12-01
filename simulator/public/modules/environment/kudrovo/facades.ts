import * as THREE from 'three';
import kit from '../../../assets/models/props/housing-ru-v1.mesh.json';
import { TILE } from './spatial.js';
import type { Prism } from './shells.js';

type MaterialName = keyof typeof kit.materials;
type Part = { material: string; position: number[]; index: number[] };
const moduleSize = kit.meta.Modern;
const frontY = -moduleSize.depth / 2;
function colour(name: string) {
    const rgb = kit.materials[name as MaterialName].color;
    return new THREE.Color(rgb[0], rgb[1], rgb[2]);
}
/** Entrance, canopy, glazing and base trim in one vertex-coloured geometry. */
function entranceGeometry() {
    const positions: number[] = [],
        colours: number[] = [];
    for (const part of kit.assets.Modern_Ground as Part[]) {
        if (part.material === 'wall') continue;
        const c = colour(part.material),
            v = part.position;
        for (let i = 0; i < part.index.length; i += 3) {
            const ids = part.index.slice(i, i + 3).map((k) => k * 3);
            if (ids.some((k) => v[k + 1] > frontY + 0.025)) continue;
            for (const k of ids) {
                positions.push(v[k] - moduleSize.sectionW / 2, v[k + 1] - frontY, v[k + 2]);
                colours.push(c.r, c.g, c.b);
            }
        }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
    g.computeVertexNormals();
    return g;
}
export function addEntrances(root: THREE.Group, houses: Prism[]) {
    const batches = new Map<string, { x: number; y: number; matrices: THREE.Matrix4[] }>();
    for (const b of houses) {
        if (!['apartments', 'residential', 'dormitory'].includes(b.kind)) continue;
        const edges = b.rings
            .flatMap((r) =>
                r.slice(1).map(([x, y], i) => {
                    const [a, c] = r[i];
                    return { a, c, dx: x - a, dy: y - c, len: Math.hypot(x - a, y - c) };
                })
            )
            .filter((e) => e.len >= 9)
            .sort((a, b) => b.len - a.len);
        const front = edges[0];
        if (!front) continue;
        const count = Math.min(
            Math.max(1, b.entrances ?? Math.round(front.len / 17)),
            Math.max(1, Math.floor(front.len / 9))
        );
        for (let i = 0; i < count; i++) {
            const t = (i + 0.5) / count,
                x = front.a + front.dx * t,
                y = front.c + front.dy * t;
            const ox = (Math.floor(x / TILE) + 0.5) * TILE,
                oy = (Math.floor(y / TILE) + 0.5) * TILE,
                id = ox + ',' + oy;
            let batch = batches.get(id);
            if (!batch) batches.set(id, (batch = { x: ox, y: oy, matrices: [] }));
            const matrix = new THREE.Matrix4().makeRotationZ(Math.atan2(front.dy, front.dx));
            matrix.scale(new THREE.Vector3(Math.min(1, front.len / count / moduleSize.sectionW), 1, 1));
            matrix.setPosition(x - ox, y - oy, 0);
            batch.matrices.push(matrix);
        }
    }
    const geometry = entranceGeometry(),
        mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    for (const batch of batches.values()) {
        const mesh = new THREE.InstancedMesh(geometry, mat, batch.matrices.length);
        batch.matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
        mesh.computeBoundingSphere();
        mesh.receiveShadow = true;
        const lod = new THREE.LOD();
        lod.position.set(batch.x, batch.y, 0);
        lod.addLevel(mesh, 0);
        lod.addLevel(new THREE.Group(), 280, 0.1);
        root.add(lod);
    }
}
