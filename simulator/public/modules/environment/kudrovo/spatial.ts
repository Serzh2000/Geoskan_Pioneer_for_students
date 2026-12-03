import * as THREE from 'three';

export type XY = [number, number];
export type Rings = XY[][];
export type Bounds = [number, number, number, number];
export const TILE = 250;

export function extent(rings: Rings): Bounds {
    const b: Bounds = [Infinity, Infinity, -Infinity, -Infinity];
    for (const ring of rings)
        for (const [x, y] of ring) {
            b[0] = Math.min(b[0], x);
            b[1] = Math.min(b[1], y);
            b[2] = Math.max(b[2], x);
            b[3] = Math.max(b[3], y);
        }
    return b;
}
export function inside(rings: Rings, x: number, y: number) {
    let hit = false;
    for (const ring of rings)
        for (let i = 1; i < ring.length; i++) {
            const [ax, ay] = ring[i - 1],
                [bx, by] = ring[i];
            if (ay > y !== by > y && x < ax + ((y - ay) * (bx - ax)) / (by - ay)) hit = !hit;
        }
    return hit;
}
export function distanceSquared(lines: Rings, x: number, y: number) {
    let min = Infinity;
    for (const line of lines)
        for (let i = 1; i < line.length; i++) {
            const [a, b] = line[i - 1],
                dx = line[i][0] - a,
                dy = line[i][1] - b;
            const t = Math.max(0, Math.min(1, ((x - a) * dx + (y - b) * dy) / (dx * dx + dy * dy || 1)));
            min = Math.min(min, (x - a - t * dx) ** 2 + (y - b - t * dy) ** 2);
        }
    return min;
}

/** A feature spanning cell boundaries is indexed in every cell it touches. */
export class SpatialGrid<T> {
    private cells = new Map<number, Map<number, T[]>>();
    readonly bounds = new THREE.Box2();
    constructor(readonly size: number) {}
    add(value: T, [x0, y0, x1, y1]: Bounds) {
        // A road surface can be completely clipped away, leaving an empty extent.
        if (x0 > x1 || y0 > y1) return;
        this.bounds.expandByPoint(new THREE.Vector2(x0, y0));
        this.bounds.expandByPoint(new THREE.Vector2(x1, y1));
        for (let ix = Math.floor(x0 / this.size); ix <= Math.floor(x1 / this.size); ix++) {
            let column = this.cells.get(ix);
            if (!column) this.cells.set(ix, (column = new Map()));
            for (let iy = Math.floor(y0 / this.size); iy <= Math.floor(y1 / this.size); iy++) {
                let cell = column.get(iy);
                if (!cell) column.set(iy, (cell = []));
                cell.push(value);
            }
        }
    }
    nearby(x: number, y: number, radius: number, test: (v: T) => boolean): boolean {
        for (let ix = Math.floor((x - radius) / this.size); ix <= Math.floor((x + radius) / this.size); ix++) {
            for (let iy = Math.floor((y - radius) / this.size); iy <= Math.floor((y + radius) / this.size); iy++) {
                if (this.cells.get(ix)?.get(iy)?.some(test)) return true;
            }
        }
        return false;
    }
    rayCells(ray: THREE.Ray, far: number): Set<T> {
        const result = new Set<T>();
        if (this.bounds.isEmpty()) return result;
        let start = 0,
            end = far;
        for (const axis of ['x', 'y'] as const) {
            const dir = ray.direction[axis],
                o = ray.origin[axis];
            const lo = this.bounds.min[axis],
                hi = this.bounds.max[axis];
            if (dir === 0) {
                if (o < lo || o > hi) return result;
                continue;
            }
            const t0 = (lo - o) / dir,
                t1 = (hi - o) / dir;
            start = Math.max(start, Math.min(t0, t1));
            end = Math.min(end, Math.max(t0, t1));
            if (end < start) return result;
        }
        const p = ray.at(start, new THREE.Vector3()),
            dx = ray.direction.x,
            dy = ray.direction.y;
        let ix = Math.floor(p.x / this.size),
            iy = Math.floor(p.y / this.size);
        const sx = Math.sign(dx),
            sy = Math.sign(dy);
        const stepX = dx ? this.size / Math.abs(dx) : Infinity,
            stepY = dy ? this.size / Math.abs(dy) : Infinity;
        let tx = dx ? start + ((ix + (dx > 0 ? 1 : 0)) * this.size - p.x) / dx : Infinity;
        let ty = dy ? start + ((iy + (dy > 0 ? 1 : 0)) * this.size - p.y) / dy : Infinity;
        while (true) {
            for (const value of this.cells.get(ix)?.get(iy) ?? []) result.add(value);
            if (!Number.isFinite(Math.min(tx, ty)) || Math.min(tx, ty) > end) break;
            if (tx <= ty) {
                ix += sx;
                tx += stepX;
            } else {
                iy += sy;
                ty += stepY;
            }
        }
        return result;
    }
}

export interface Solid {
    rings: Rings;
    top: number;
    bottom: number;
}
export const solidMaps = new WeakMap<THREE.Object3D, SpatialGrid<Solid>>();
export function mapCollision(
    root: THREE.Object3D,
    grid: SpatialGrid<Solid>,
    samples: THREE.Vector3[],
    radius: number,
    support: THREE.Object3D | null
) {
    root.updateWorldMatrix(true, false);
    const scale = root.getWorldScale(new THREE.Vector3());
    const r = radius / Math.max(0.001, Math.min(Math.abs(scale.x), Math.abs(scale.y), Math.abs(scale.z)));
    const local = new THREE.Vector3();
    const supportingShell = support?.parent === root && support.userData.kudrovoShell;
    return samples.some((sample) => {
        root.worldToLocal(local.copy(sample));
        return grid.nearby(
            local.x,
            local.y,
            r,
            (s) =>
                local.z >= s.bottom - r &&
                local.z <= s.top + r &&
                !(supportingShell && local.z >= s.top - 0.01) &&
                (inside(s.rings, local.x, local.y) || distanceSquared(s.rings, local.x, local.y) <= r * r)
        );
    });
}
