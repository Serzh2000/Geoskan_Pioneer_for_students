import * as THREE from 'three';
import { boundsOverlap, polygonBounds, subtractPolygon } from './decal-geometry.js';
import type { Point2 } from './geography.js';

type Face = { points: Point2[]; z: number; bounds: ReturnType<typeof polygonBounds> };

/** Give the first rail ownership of each coplanar patch of ballast at a switch. */
export function trimRailBallast(meshes: THREE.Mesh[]): void {
    const cellSize = 8, grid = new Map<string, Face[]>();
    const cells = function* (box: Face['bounds']) {
        for (let x = Math.floor(box.x0 / cellSize); x <= Math.floor(box.x1 / cellSize); x++) {
            for (let y = Math.floor(box.y0 / cellSize); y <= Math.floor(box.y1 / cellSize); y++) yield `${x},${y}`;
        }
    };
    for (const mesh of meshes) {
        const { geometry } = mesh, pos = geometry.attributes.position, index = geometry.index!;
        const added: Face[] = [], coords: number[] = [];
        let changed = false;
        for (let i = 0; i < index.count; i += 3) {
            const vertices = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
            const z = pos.getZ(vertices[0]);
            if (vertices.some(v => Math.abs(pos.getZ(v) - z) > 1e-6)) {
                for (const v of vertices) coords.push(pos.getX(v), pos.getY(v), pos.getZ(v));
                continue;
            }
            const points = vertices.map(v => ({ x: pos.getX(v), y: pos.getY(v) })), bounds = polygonBounds(points);
            let pieces = [points];
            const neighbours = new Set([...cells(bounds)].flatMap(key => grid.get(key) ?? []));
            for (const face of neighbours) {
                if (Math.abs(face.z - z) > 1e-6 || !boundsOverlap(face.bounds, bounds)) continue;
                pieces = pieces.flatMap(piece => subtractPolygon(piece, face.points));
            }
            if (pieces.length !== 1 || pieces[0] !== points) changed = true;
            for (const piece of pieces) for (let j = 1; j < piece.length - 1; j++) {
                for (const { x, y } of [piece[0], piece[j], piece[j + 1]]) coords.push(x, y, z);
            }
            if (pieces.length) added.push({ points, z, bounds });
        }
        for (const face of added) for (const key of cells(face.bounds)) {
            let list = grid.get(key);
            if (!list) grid.set(key, list = []);
            list.push(face);
        }
        if (!changed) continue;
        const trimmed = new THREE.BufferGeometry();
        trimmed.setAttribute('position', new THREE.Float32BufferAttribute(coords, 3));
        trimmed.computeVertexNormals();
        mesh.geometry = trimmed;
        geometry.dispose();
    }
}
