import * as THREE from 'three';
import kit from '../../../assets/models/props/housing-ru-v1.mesh.json';
import { TILE, type Rings, type Solid, type SpatialGrid } from './spatial.js';
import { entranceLayout, entranceWidthScale } from './entrance-layout.js';
import type { Prism } from './shells.js';
import type { ShopFront } from './plan.js';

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
        if (['wall', 'plinth', 'tile_accent'].includes(part.material)) continue;
        const c = colour(part.material),
            v = part.position;
        for (let i = 0; i < part.index.length; i += 3) {
            const ids = part.index.slice(i, i + 3).map((k) => k * 3);
            if (ids.some((k) => v[k + 1] > frontY + 0.025 || Math.abs(v[k] - moduleSize.sectionW / 2) > 2.02)) continue;
            for (const k of ids) {
                positions.push(v[k] - moduleSize.sectionW / 2, v[k + 1] - frontY, v[k + 2]);
                colours.push(c.r, c.g, c.b);
            }
        }
    }
    // The Blender portal supplies the door leaf, windows and canopy. Complete its street-facing hardware.
    const box = new THREE.BoxGeometry(), vertices = box.getAttribute('position');
    function detail(x: number, y: number, z: number, w: number, d: number, h: number, paint: string) {
        const c = new THREE.Color(paint);
        for (const id of box.index!.array) {
            positions.push(x + w * vertices.getX(id), y + d * vertices.getY(id), z + h * vertices.getZ(id));
            colours.push(c.r, c.g, c.b);
        }
    }
    // Panel behind the glazed doors masks the shell's procedural windows. Its back reaches the wall.
    detail(0, .057, 1.57, 2.98, .15, 3.14, '#a39e92');
    detail(0, -.54, .08, 2.6, 1.65, .16, '#a3998a');
    detail(0, -.43, .22, 2.45, 1.30, .13, '#bab1a1');
    detail(0, -.31, .36, 2.30, .97, .15, '#cec6b6');
    detail(0, -.11, 1.54, .045, .05, 2.15, '#607070');
    for (const x of [-.11, .11]) detail(x, -.15, 1.45, .035, .12, .44, '#d4d4ca');
    detail(.98, -.105, 1.52, .16, .08, .28, '#485052');
    detail(.98, -.152, 1.55, .085, .012, .075, '#c0ccc0');
    detail(0, -.31, 2.79, .46, .22, .06, '#f4e3b0');
    box.dispose();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
    g.computeVertexNormals();
    return g;
}
export function addEntrances(root: THREE.Group, houses: Prism[], storefronts: ShopFront[],
    sections: readonly Prism[], solids: SpatialGrid<Solid>, homeStyles: ReadonlySet<string>) {
    const batches = new Map<string, { x: number; y: number; matrices: THREE.Matrix4[] }>();
    const walls = new Map<string, Rings>();
    for (const section of sections) {
        if (section.bottom > .15 || section.top < 2.6) continue;
        const id = section.parentId ?? section.id;
        const footprint = walls.get(id) ?? [];
        footprint.push(...section.rings);
        walls.set(id, footprint);
    }
    const report = { housing: 0, withDoors: 0, doors: 0, withMappedCounts: 0, mappedCount: 0, placedForMappedCounts: 0, matchedCounts: 0 };
    for (const b of houses) {
        if (!['apartments', 'residential', 'dormitory', 'house', 'detached', 'semidetached_house', 'terrace', 'bungalow'].includes(b.kind) &&
            !(b.kind === 'yes' && b.style && homeStyles.has(b.style))) continue;
        report.housing++;
        // A shop around a corner or on a neighbour's adjoining wall can occupy this portal too.
        const nearbyShops = storefronts.filter(s => {
            const margin = 2 + s.width / 2, [x, y] = s.point;
            return x >= b.bounds[0]-margin && x <= b.bounds[2]+margin && y >= b.bounds[1]-margin && y <= b.bounds[3]+margin;
        });
        const doors = entranceLayout(b, walls.get(b.id) ?? [], solids, nearbyShops);
        if (doors.length) report.withDoors++;
        report.doors += doors.length;
        if (b.residentialEntrances) {
            report.withMappedCounts++;
            report.mappedCount += b.residentialEntrances;
            report.placedForMappedCounts += doors.length;
            if (b.residentialEntrances === doors.length) report.matchedCounts++;
        }
        const scale = entranceWidthScale(b.kind);
        for (const { x, y, angle } of doors) {
            const ox = (Math.floor(x / TILE) + 0.5) * TILE,
                oy = (Math.floor(y / TILE) + 0.5) * TILE,
                id = ox + ',' + oy;
            let batch = batches.get(id);
            if (!batch) batches.set(id, (batch = { x: ox, y: oy, matrices: [] }));
            const matrix = new THREE.Matrix4().makeRotationZ(angle);
            matrix.scale(new THREE.Vector3(scale,scale,1));
            matrix.setPosition(x - ox, y - oy, 0);
            batch.matrices.push(matrix);
        }
    }
    const geometry = entranceGeometry(),
        mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    for (const batch of batches.values()) {
        const mesh = new THREE.InstancedMesh(geometry, mat, batch.matrices.length);
        mesh.name = 'Парадные жилых домов';
        batch.matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
        mesh.computeBoundingSphere();
        mesh.receiveShadow = true;
        const lod = new THREE.LOD();
        lod.position.set(batch.x, batch.y, 0);
        lod.addLevel(mesh, 0);
        lod.addLevel(new THREE.Group(), 280, 0.1);
        root.add(lod);
    }
    return report;
}
