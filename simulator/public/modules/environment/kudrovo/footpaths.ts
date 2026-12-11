import type { Plan, Road } from './plan.js';
import { distanceSquared, extent, inside, SpatialGrid, type Bounds, type Rings, type Solid, type XY } from './spatial.js';

export type StreetWalk = { points: XY[]; metres: number[]; length: number; park: boolean };
const pavement = new Set(['asphalt', 'paving_stones', 'paved', 'concrete', 'concrete:plates', 'bricks', 'compacted', 'fine_gravel', 'sett']);
const facilities = new Set(['school', 'kindergarten', 'education', 'hospital', 'clinic', 'religious']);
const parks = new Set(['park', 'recreation_ground']);

export function pointOnWalk(walk: StreetWalk, distance: number) {
    let index = 1;
    while (index < walk.metres.length - 1 && distance > walk.metres[index]) index++;
    const [a, b] = [walk.points[index - 1], walk.points[index]];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const fraction = Math.max(0, Math.min(1, (distance - walk.metres[index - 1]) / (walk.metres[index] - walk.metres[index - 1])));
    return { x: a[0] + dx * fraction, y: a[1] + dy * fraction, heading: Math.atan2(dy, dx) };
}

function route(points: XY[], park = false): StreetWalk {
    const metres = [0];
    for (let i = 1; i < points.length; i++) {
        metres.push(metres[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
    }
    return { points, metres, length: metres[metres.length - 1], park };
}

/** Public paths wide enough for a pair or a turning stroller. Locations are independent of any household or institution. */
export function pedestrianNetwork(plan: Pick<Plan, 'roads' | 'zones' | 'buildings' | 'water'>, solids: SpatialGrid<Solid>,
    central?: Bounds) {
    const homes = new SpatialGrid<Rings>(64), greens = new SpatialGrid<Rings>(64);
    const streets = new SpatialGrid<Road>(64);
    for (const road of plan.roads) {
        if (road.path || road.bridge || (road.layer ?? 0) !== 0) continue;
        const [a, b, c, d] = extent(road.lines), pad = road.width / 2 + 1.8;
        streets.add(road, [a - pad, b - pad, c + pad, d + pad]);
    }
    const exclusions = new SpatialGrid<{ rings: Rings; clearance: number }>(64);
    function exclude(rings: Rings, clearance: number) {
        const [a, b, c, d] = extent(rings);
        exclusions.add({ rings, clearance }, [a - clearance, b - clearance, c + clearance, d + clearance]);
    }
    for (const area of plan.zones) {
        if (area.kind === 'residential') homes.add(area.rings, extent(area.rings));
        if (parks.has(area.kind)) greens.add(area.rings, extent(area.rings));
    }
    for (const area of [...plan.zones, ...plan.buildings]) {
        if (facilities.has(area.kind)) exclude(area.rings, 35);
        if (['playground', 'parking', 'construction', 'pitch'].includes(area.kind)) exclude(area.rings, 2);
    }
    for (const water of plan.water) {
        if (water.rings) exclude(water.rings, 2);
        if (water.lines) exclude(water.lines, (water.width ?? 1) / 2 + 2);
    }
    const candidates: StreetWalk[] = [], pavements: StreetWalk[] = [];
    for (const road of plan.roads) {
        if (!road.path || !['footway', 'pedestrian', 'path'].includes(road.kind) || road.crossing || road.bridge || road.layer ||
            road.noFootTraffic || (central && road.covered) || road.width < 1.5 || (road.surface && !pavement.has(road.surface))) continue;
        for (const line of road.lines) {
            const full = route(line.filter((p, i) => !i || p[0] !== line[i - 1][0] || p[1] !== line[i - 1][1]));
            if (full.length < 12) continue;
            // Sparse tags and a single obstruction should not erase a whole street. Clip walks
            // at blocked portions, keeping the original polyline through every bend.
            let runStart: number | undefined;
            const finish = (end: number) => {
                if (runStart === undefined || end - runStart < 9) return;
                const a = pointOnWalk(full, runStart), b = pointOnWalk(full, end);
                pavements.push(route([[a.x, a.y], ...full.points.filter((_, n) =>
                    full.metres[n] > runStart! && full.metres[n] < end), [b.x, b.y]]));
            };
            const last = full.length - 1.5, samples = Math.ceil(last - 1.5);
            for (let n = 0; n <= samples; n++) {
                const d = 1.5 + (last - 1.5) * n / samples, p = pointOnWalk(full, d);
                const free = !(central && p.x >= central[0] - 1 && p.x <= central[2] + 1 &&
                    p.y >= central[1] - 1 && p.y <= central[3] + 1)
                    && !streets.nearby(p.x,p.y,0,r => distanceSquared(r.lines,p.x,p.y) < (r.width/2+.92)**2)
                    && !exclusions.nearby(p.x,p.y,0,e => inside(e.rings,p.x,p.y) || distanceSquared(e.rings,p.x,p.y) < e.clearance**2)
                    && !solids.nearby(p.x,p.y,.95,e => e.bottom < 2 && e.top > .08 &&
                        (inside(e.rings,p.x,p.y) || distanceSquared(e.rings,p.x,p.y) < .95**2));
                if (!free) { finish(d-1); runStart = undefined; continue; }
                runStart ??= d;
                if (d-runStart >= 80 || n === samples) { finish(d); runStart = d; }
            }
            if (central || full.length < 24 || road.width < 1.7 || !pavement.has(road.surface ?? '')) continue;
            // Trim at junctions for the turning circle. Preserve the bends of the mapped pavement.
            for (let start = 3; start + 18 <= full.length - 3; start += 85) {
                const end = Math.min(start + 82, full.length - 3);
                const a = pointOnWalk(full, start), b = pointOnWalk(full, end);
                const middle = pointOnWalk(full, (start + end) / 2);
                const park = greens.nearby(middle.x, middle.y, 0, ring => inside(ring, middle.x, middle.y));
                const zone = park ? greens : homes;
                let clear = true;
                for (let i = 0, n = Math.ceil(end - start); i <= n && clear; i++) {
                    const { x, y } = pointOnWalk(full, start + (end - start) * i / n);
                    clear = zone.nearby(x, y, 0, ring => inside(ring, x, y))
                        && !streets.nearby(x, y, 0, r => distanceSquared(r.lines, x, y) <= (r.width / 2 + 1.8) ** 2)
                        && !exclusions.nearby(x, y, 0, e => inside(e.rings, x, y) || distanceSquared(e.rings, x, y) <= e.clearance ** 2)
                        && !solids.nearby(x, y, 1.8, e => e.bottom < 2 && e.top > .08 &&
                            (inside(e.rings, x, y) || distanceSquared(e.rings, x, y) <= 1.8 ** 2));
                }
                if (clear) candidates.push(route([[a.x, a.y], ...full.points.filter((_, i) => full.metres[i] > start && full.metres[i] < end), [b.x, b.y]], park));
            }
        }
    }
    candidates.sort((a, b) => Number(b.park) - Number(a.park) || b.length - a.length);
    const selected: StreetWalk[] = [], occupied = new SpatialGrid<StreetWalk>(80);
    for (const walk of candidates) {
        const mid = pointOnWalk(walk, walk.length / 2);
        if (occupied.nearby(mid.x, mid.y, 48, other => distanceSquared([other.points], mid.x, mid.y) < 48 ** 2 ||
            walk.points.some(([x, y]) => distanceSquared([other.points], x, y) < 5 ** 2))) continue;
        selected.push(walk);
        occupied.add(walk, extent([walk.points]));
    }
    return { households: selected, pavements };
}

export function residentialWalks(plan: Plan, solids: SpatialGrid<Solid>) {
    return pedestrianNetwork(plan, solids).households;
}
