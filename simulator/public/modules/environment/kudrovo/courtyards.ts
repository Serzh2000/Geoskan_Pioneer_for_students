import * as THREE from 'three';
import { streetKit } from '../obstacles/street-ru.js';
import { yardKit, yardCollision, type YardBox } from '../obstacles/yard-ru.js';
import { distanceSquared, extent, inside, SpatialGrid, TILE, type Solid, type XY } from './spatial.js';
import type { Plan, Road } from './plan.js';
import type { IndexedLandscape } from './tiles.js';

type Asset = 'Sedan' | 'Hatchback' | 'Swing' | 'Slide';
type Placement = { x: number; y: number; angle: number; asset: Asset };

function prototype(asset: Asset) {
    const isCar = asset === 'Sedan' || asset === 'Hatchback';
    const parts = isCar ? streetKit.assets[asset] : yardKit.assets[asset];
    const materials: Record<string, { color: number[] }> = isCar ? streetKit.materials : yardKit.materials;
    const positions: number[] = [],
        normals: number[] = [],
        colors: number[] = [],
        indices: number[] = [];
    for (const part of parts) {
        const offset = positions.length / 3;
        const rgb = materials[part.material].color;
        for (let i = 0; i < part.position.length; i += 3) {
            positions.push(part.position[i], part.position[i + 1], part.position[i + 2]);
            normals.push(part.normal[i], part.normal[i + 1], part.normal[i + 2]);
            colors.push(rgb[0], rgb[1], rgb[2]);
        }
        for (const i of part.index) indices.push(offset + i);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    g.setIndex(indices);
    g.computeBoundingBox();
    const box = g.boundingBox!;
    const radius = Math.hypot(Math.max(-box.min.x, box.max.x), Math.max(-box.min.y, box.max.y));
    const boxes: YardBox[] = isCar
        ? [[box.min.x, box.min.y, box.min.z, box.max.x, box.max.y, box.max.z]]
        : yardCollision(asset);
    return { geometry: g, radius, boxes };
}

/** Furnish only mapped playground and parking polygons. Positions within each polygon are illustrative. */
export function addCourtyards(root: IndexedLandscape, plan: Plan, solids: SpatialGrid<Solid>) {
    const assets = {
        Sedan: prototype('Sedan'),
        Hatchback: prototype('Hatchback'),
        Swing: prototype('Swing'),
        Slide: prototype('Slide')
    };
    const roads = new SpatialGrid<Road>(64);
    for (const road of plan.roads) {
        if (!road.lines.length || road.bridge || road.layer) continue;
        const [a, b, c, d] = extent(road.lines),
            w = road.width / 2;
        roads.add(road, [a - w, b - w, c + w, d + w]);
    }
    const batches = new Map<string, { x: number; y: number; placements: Placement[] }>();
    const counts = { cars: 0, playEquipment: 0 };
    for (const zone of plan.zones) {
        const parking = zone.kind === 'parking';
        if (!parking && zone.kind !== 'playground') continue;
        const [a, b, c, d] = extent(zone.rings);
        const ring = zone.rings[0];
        let angle = 0,
            longest = 0;
        for (let i = 1; i < ring.length; i++) {
            const dx = ring[i][0] - ring[i - 1][0],
                dy = ring[i][1] - ring[i - 1][1];
            const length = Math.hypot(dx, dy);
            if (length > longest) {
                longest = length;
                angle = Math.atan2(dy, dx);
            }
        }
        const seed = Number(zone.id.slice(1));
        const quota = parking ? Math.min(5, Math.ceil(((c - a) * (d - b)) / 150)) : 1;
        let placed = 0;
        for (let i = 0; i < 32 && placed < quota; i++) {
            const asset: Asset = parking ? (i % 3 ? 'Sedan' : 'Hatchback') : seed % 2 ? 'Swing' : 'Slide';
            const model = assets[asset],
                radius = model.radius + 0.4;
            const x = a + (c - a) * ((0.5 + i * 0.618034 + (seed % 31) / 31) % 1);
            const y = b + (d - b) * ((0.5 + i * 0.414214 + (seed % 37) / 37) % 1);
            if (!inside(zone.rings, x, y) || distanceSquared(zone.rings, x, y) < radius * radius) continue;
            if (roads.nearby(x, y, radius, (r) => distanceSquared(r.lines, x, y) < (radius + r.width / 2) ** 2))
                continue;
            if (
                solids.nearby(
                    x,
                    y,
                    radius,
                    (s) =>
                        s.bottom < 3 && (inside(s.rings, x, y) || distanceSquared(s.rings, x, y) < radius * radius)
                )
            )
                continue;
            if (Math.abs(x) < 6 + radius && y >= -3 - radius && y <= 44 + radius) continue;
            const ox = (Math.floor(x / TILE) + 0.5) * TILE,
                oy = (Math.floor(y / TILE) + 0.5) * TILE,
                key = ox + ',' + oy;
            let batch = batches.get(key);
            if (!batch) batches.set(key, (batch = { x: ox, y: oy, placements: [] }));
            batch.placements.push({ x, y, angle, asset });
            const rot = (u: number, v: number): XY => [
                x + u * Math.cos(angle) - v * Math.sin(angle),
                y + u * Math.sin(angle) + v * Math.cos(angle)
            ];
            for (const [x0, y0, z0, x1, y1, z1] of model.boxes) {
                const outline = [rot(x0, y0), rot(x1, y0), rot(x1, y1), rot(x0, y1), rot(x0, y0)];
                solids.add({ rings: [outline], bottom: z0, top: z1 }, extent([outline]));
            }
            placed++;
            if (parking) counts.cars++;
            else counts.playEquipment++;
        }
    }
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    for (const batch of batches.values()) {
        const near = new THREE.Group();
        let maxRadius = TILE / 2;
        for (const asset of Object.keys(assets) as Asset[]) {
            const items = batch.placements.filter((p) => p.asset === asset);
            if (!items.length) continue;
            const mesh = new THREE.InstancedMesh(assets[asset].geometry, mat, items.length);
            items.forEach((p, i) => {
                const matrix = new THREE.Matrix4().makeRotationZ(p.angle);
                matrix.setPosition(p.x - batch.x, p.y - batch.y, 0);
                mesh.setMatrixAt(i, matrix);
            });
            mesh.computeBoundingSphere();
            mesh.receiveShadow = true;
            near.add(mesh);
            maxRadius = Math.max(maxRadius, TILE / 2 + assets[asset].radius);
        }
        root.addLevels(
            near,
            new THREE.Group(),
            [batch.x - maxRadius, batch.y - maxRadius, batch.x + maxRadius, batch.y + maxRadius],
            batch.x,
            batch.y,
            300
        );
    }
    return counts;
}
