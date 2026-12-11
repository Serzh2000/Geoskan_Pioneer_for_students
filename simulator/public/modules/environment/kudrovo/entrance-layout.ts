import { inside, type Rings, type Solid, type SpatialGrid } from './spatial.js';
import type { ShopFront } from './plan.js';
import type { Prism } from './shells.js';

type Doorway = { x: number; y: number; angle: number; score: number };

const housing = new Set(['apartments', 'residential', 'dormitory', 'house', 'detached', 'semidetached_house', 'terrace', 'bungalow']);
export const isResidentialKind = (kind: string) => housing.has(kind);

export function entranceWidthScale(kind: string) {
    return ['house', 'detached', 'semidetached_house', 'bungalow'].includes(kind) ? .78 : 1;
}

// Separating axes of an oriented segment and a rectangle in facade-local coordinates.
function crossesBox(ax: number, ay: number, bx: number, by: number, halfWidth: number, halfDepth: number) {
    const dx = (bx - ax) / 2, dy = (by - ay) / 2, cx = ax + dx, cy = ay + dy;
    return Math.abs(cx) <= halfWidth + Math.abs(dx) && Math.abs(cy) <= halfDepth + Math.abs(dy) &&
        Math.abs(cx * dy - cy * dx) <= halfWidth * Math.abs(dy) + halfDepth * Math.abs(dx);
}

function freeFront(x: number, y: number, ux: number, uy: number, nx: number, ny: number,
    scale: number, solids: SpatialGrid<Solid>, shops: readonly ShopFront[]) {
    const w = 1.65 * scale, depth = 1.43 * scale + .12;
    const mid = (depth + .10) / 2, half = mid - .10, cx = x + mid * nx, cy = y + mid * ny;
    if (solids.nearby(cx, cy, Math.hypot(w, half), s => {
        if (s.bottom >= 3 || s.top <= .08) return false;
        if (inside(s.rings, cx, cy)) return true;
        for (const ring of s.rings) {
            for (let j = 1; j < ring.length; j++) {
                const ax = ring[j - 1][0] - cx, ay = ring[j - 1][1] - cy;
                const bx = ring[j][0] - cx, by = ring[j][1] - cy;
                if (crossesBox(ax * ux + ay * uy, ax * nx + ay * ny, bx * ux + by * uy, bx * nx + by * ny, w, half)) return true;
            }
        }
        return false;
    })) return false;
    return !shops.some(shop => {
        const dx = shop.point[0] - x, dy = shop.point[1] - y, tx = Math.cos(shop.angle), ty = Math.sin(shop.angle);
        const a = dx * ux + dy * uy, b = dx * nx + dy * ny - (depth - .32) / 2;
        const sx = (tx * ux + ty * uy) * shop.width / 2, sy = (tx * nx + ty * ny) * shop.width / 2;
        return crossesBox(a - sx, b - sy, a + sx, b + sy, w + .16, (depth + .32) / 2);
    });
}

/** Place architectural details on exposed walls of the virtual ground floor. */
export function entranceLayout(house: Prism, walls: Rings, solids: SpatialGrid<Solid>, shops: readonly ShopFront[]) {
    const candidates: Doorway[] = [];
    let longest = 0;
    const scale = entranceWidthScale(house.kind), margin = 1.70 * scale;
    const blocked = (x: number, y: number) => solids.nearby(x, y, 0,
        s => s.bottom < .2 && s.top > 2.4 && inside(s.rings, x, y));
    for (const ring of walls) {
        for (let j = 1; j < ring.length; j++) {
            const [a, b] = ring[j - 1], dx = ring[j][0] - a, dy = ring[j][1] - b;
            const length = Math.hypot(dx, dy);
            if (length < 2 * margin) continue;
            longest = Math.max(longest, length);
            const ux = dx / length, uy = dy / length, slots = Math.max(1, Math.floor(length / 3));
            for (let k = 0; k < slots; k++) {
                const along = margin + (length - 2 * margin) * (k + .5) / slots;
                const x = a + along * ux, y = b + along * uy;
                // Clipped podium pieces can have very thin but visible vertical faces.
                const insideLeft = blocked(x - uy * .006, y + ux * .006);
                if (insideLeft === blocked(x + uy * .006, y - ux * .006)) continue;
                const sign = insideLeft ? 1 : -1;
                const nx = sign * uy, ny = -sign * ux;
                if (!freeFront(x, y, ux, uy, nx, ny, scale, solids, shops)) continue;
                const inward = ((house.x - x) * nx + (house.y - y) * ny) /
                    Math.max(1, Math.hypot(house.x - x, house.y - y));
                const score = inward * 8 + Math.min(length, 55) / 10 - Math.abs(along / length - .5) * 2;
                candidates.push({ x: x + .12 * nx, y: y + .12 * ny, angle: Math.atan2(sign * uy, sign * ux), score });
            }
        }
    }
    // Historical entrance totals also include shops, exits and service doors.
    const desired = Math.max(1, house.residentialEntrances || Math.round(longest / 20));
    const doors: Doorway[] = [];
    while (candidates.length && doors.length < desired) {
        let best = -1, merit = -Infinity;
        candidates.forEach((c, i) => {
            let distance = 55;
            for (const p of doors) distance = Math.min(distance, Math.hypot(c.x - p.x, c.y - p.y));
            if (distance >= 5 * scale && c.score + distance > merit) { best = i; merit = c.score + distance; }
        });
        if (best < 0) break;
        doors.push(candidates.splice(best, 1)[0]);
    }
    return doors;
}
