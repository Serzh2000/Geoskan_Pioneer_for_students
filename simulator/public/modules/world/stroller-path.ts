import { insidePolygon, type Point2 } from '../environment/training/geography.js';
import { segmentNearPolygon } from '../environment/training/decal-geometry.js';
import type { Solid } from './pedestrian-obstacles.js';
import { STROLLER_HALF_LENGTH as LENGTH, STROLLER_HALF_WIDTH as WIDTH, STROLLER_WHEELS, strollerHitsCircle, type Ground, type WheeledPose } from './person-accessories.js';
import { angleDiff } from './walkers.js';

const PADDING = .025;

export function strollerHitsSolid(p: WheeledPose, solid: Solid): boolean {
    if (!strollerHitsCircle(p, solid.x, solid.y, solid.r + PADDING)) return false;
    if (!solid.points) return true;
    const c = Math.cos(p.heading), s = Math.sin(p.heading);
    const corner = (x: number, y: number): Point2 => ({ x: p.x + x * c - y * s, y: p.y + x * s + y * c });
    const corners = [corner(-LENGTH, -WIDTH), corner(LENGTH, -WIDTH), corner(LENGTH, WIDTH), corner(-LENGTH, WIDTH)];
    return solid.points.some(v => insidePolygon(v, corners)) ||
        corners.some((a, i) => segmentNearPolygon(a, corners[(i + 1) % 4], solid.points!, PADDING));
}

/** Sample the whole sweep at <= 4 cm of corner travel, with the half-interval covered by the footprint padding. */
export function strollerSweep(from: WheeledPose, to: WheeledPose, blocked: (p: WheeledPose) => boolean, ground?: Ground): boolean {
    const dx = to.x - from.x, dy = to.y - from.y, turn = angleDiff(from.heading, to.heading);
    const n = Math.max(1, Math.ceil((Math.hypot(dx, dy) + .55 * Math.abs(turn)) / .04));
    const wheelZ = ground ? STROLLER_WHEELS.map(([x, y]) => ground(
        from.x + x * Math.cos(from.heading) - y * Math.sin(from.heading),
        from.y + x * Math.sin(from.heading) + y * Math.cos(from.heading),
    )) : [];
    for (let i = 1; i <= n; i++) {
        const t = i / n;
        const at = { x: from.x + dx * t, y: from.y + dy * t, heading: from.heading + turn * t };
        if (blocked(at)) return false;
        if (ground) {
            const c = Math.cos(at.heading), s = Math.sin(at.heading);
            for (let k = 0; k < STROLLER_WHEELS.length; k++) {
                const [x, y] = STROLLER_WHEELS[k];
                const z = ground(at.x + x * c - y * s, at.y + x * s + y * c);
                if (Math.abs(z - wheelZ[k]) > .03) return false;
                wheelZ[k] = z;
            }
        }
    }
    return true;
}
