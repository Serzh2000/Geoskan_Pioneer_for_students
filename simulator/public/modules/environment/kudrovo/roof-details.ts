import * as THREE from 'three';
import { extent, inside, type Rings, type XY, type Solid, type SpatialGrid } from './spatial.js';
import { vertex, type Batch, type Prism } from './shells.js';
import type { FacadeStyle } from './facade-atlas.js';

/** These low-detail mechanical housings are illustrative. Render and collision share each new solid. */
export function addRoofDetails(
    batch: Batch,
    house: Prism,
    style: FacadeStyle | undefined,
    cap: THREE.Color,
    grid: SpatialGrid<Solid>
) {
    if (!style) return;
    const rectangle = (cx: number, cy: number, w: number, d: number): XY[] => [
        [cx - w / 2, cy - d / 2],
        [cx + w / 2, cy - d / 2],
        [cx + w / 2, cy + d / 2],
        [cx - w / 2, cy + d / 2],
        [cx - w / 2, cy - d / 2]
    ];
    function solid(r: XY[], bottom: number, top: number, wall: THREE.Color, lid: THREE.Color) {
        const ring = r.slice(0, -1);
        for (let i = 0; i < ring.length; i++) {
            const a = ring[i],
                b = ring[(i + 1) % ring.length],
                k = vertex(batch, ...a, bottom, wall);
            vertex(batch, ...b, bottom, wall);
            vertex(batch, ...b, top, wall);
            vertex(batch, ...a, top, wall);
            batch.index.push(k, k + 1, k + 2, k, k + 2, k + 3);
        }
        const start = vertex(batch, ...ring[0], top, lid);
        for (const point of ring.slice(1)) vertex(batch, ...point, top, lid);
        for (let i = 1; i < ring.length - 1; i++) batch.index.push(start, start + i, start + i + 1);
        grid.add({ rings: [r], bottom, top }, extent([r]));
    }
    const gold = new THREE.Color('#c89947');
    function cross(x: number, y: number, z: number, size: number) {
        solid(rectangle(x, y, size * 0.13, size * 0.15), z, z + size, gold, gold);
        solid(rectangle(x, y, size * 0.63, size * 0.14), z + size * 0.59, z + size * 0.71, gold, gold);
    }
    if (house.roofShape === 'onion') {
        for (const r of house.rings) {
            const [x0, y0, x1, y1] = extent([r]),
                radius = Math.min(x1 - x0, y1 - y0) / 2;
            cross(
                (x0 + x1) / 2,
                (y0 + y1) / 2,
                house.top + (house.roofHeight ?? radius * 1.4),
                Math.max(0.75, radius * 0.53)
            );
        }
        return;
    }
    if (style.id === 'chapel') {
        const [x0, y0, x1, y1] = extent(house.rings);
        const x = (x0 + x1) / 2,
            y = (y0 + y1) / 2,
            radius = Math.min(x1 - x0, y1 - y0) * 0.155,
            drum = radius * 1.28;
        if (!inside(house.rings, x, y) || radius < 0.6) return;
        const circle = (r: number): XY[] =>
            Array.from({ length: 17 }, (_, i) => [
                x + r * Math.cos((i * Math.PI) / 8),
                y + r * Math.sin((i * Math.PI) / 8)
            ]);
        const shade = new THREE.Color('#e5dbc5');
        solid(circle(radius * 0.76), house.top, house.top + drum, shade, shade);
        let z = house.top + drum,
            prev = circle(radius * 0.76);
        for (const [fraction, lift] of [
            [0.98, 0.24],
            [1, 0.18],
            [0.84, 0.27],
            [0.48, 0.34],
            [0.15, 0.21],
            [0.035, 0.18]
        ]) {
            const next = circle(radius * fraction),
                top = z + radius * lift;
            for (let i = 0; i < 16; i++) {
                const k = vertex(batch, ...prev[i], z, gold);
                vertex(batch, ...prev[i + 1], z, gold);
                vertex(batch, ...next[i + 1], top, gold);
                vertex(batch, ...next[i], top, gold);
                batch.index.push(k, k + 1, k + 2, k, k + 2, k + 3);
            }
            const outline = fraction >= 0.76 ? next : prev;
            grid.add({ rings: [outline], bottom: z, top }, extent([outline]));
            z = top;
            prev = next;
        }
        cross(x, y, z, radius * 0.82);
        return;
    }
    if (style.family !== 'home' || house.top < 23 || house.kind === 'roof') return;
    const [x0, y0, x1, y1] = extent(house.rings),
        width = x1 - x0,
        depth = y1 - y0;
    if (Math.min(width, depth) < 10) return;
    const boxWidth = Math.min(6, width * 0.15),
        boxDepth = Math.min(4, depth * 0.17);
    const seed = Number(house.id.slice(1)) % 2;
    const clear = (r: XY[], rings: Rings) =>
        r.every((p) => inside(rings, ...p)) &&
        !rings.some((loop) => loop.some(([x, y]) => x >= r[0][0] && x <= r[2][0] && y >= r[0][1] && y <= r[2][1]));
    for (const [fx, fy] of [
        [0.5, 0.5],
        [0.28, 0.32],
        [0.71, 0.66],
        [0.28, 0.7],
        [0.72, 0.3]
    ]) {
        const x = x0 + fx * width,
            y = y0 + fy * depth;
        const ring = rectangle(x, y, boxWidth, boxDepth);
        // Include edge midpoints so narrow or concave wings cannot bridge an open courtyard.
        const probes = [
            ...ring,
            ...ring.slice(1).map(([u, v], i): XY => [(u + ring[i][0]) / 2, (v + ring[i][1]) / 2])
        ];
        if (!clear(probes, house.rings)) continue;
        solid(
            ring,
            house.top,
            house.top + 1.5 + seed * 0.55,
            new THREE.Color(style.base),
            cap.clone().multiplyScalar(0.79)
        );
        break;
    }
}
