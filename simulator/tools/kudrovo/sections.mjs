import ClipperLib from 'clipper-lib';

const clipperType = ClipperLib.ClipType;
const SECTION_SCALE = 1000;
const MIN_REGION = SECTION_SCALE ** 2 * 0.1;
const toInt = (rings) =>
    rings.map((r) => r.slice(0, -1).map(([x, y]) => ({ X: Math.round(x * SECTION_SCALE), Y: Math.round(y * SECTION_SCALE) })));
const area = (rings) => Math.abs(rings.reduce((s, r) => s + ClipperLib.Clipper.Area(r), 0));
// Adjacent regions must retain the same clipped boundary, even at shallow bends.
function sectionRing(ring) {
    const points = ring.map(({ X, Y }) => [X / SECTION_SCALE, Y / SECTION_SCALE]);
    return [...points, points[0]];
}
function combine(a, b, operation) {
    const clipper = new ClipperLib.Clipper(),
        result = [];
    clipper.AddPaths(a, ClipperLib.PolyType.ptSubject, true);
    clipper.AddPaths(b, ClipperLib.PolyType.ptClip, true);
    clipper.Execute(operation, result, ClipperLib.PolyFillType.pftEvenOdd, ClipperLib.PolyFillType.pftEvenOdd);
    return result;
}

function overlaps(a, b) {
    return !(a.right < b.left || b.right < a.left || a.bottom < b.top || b.bottom < a.top);
}

const height = ({ b }) => b.height ?? b.levels * 3;
const raisedStructure = kind => ['roof', 'shelter', 'bridge'].includes(kind);

function coveredCorridors(roads) {
    // The map records building passages as covered road centrelines. Their
    // mapped widths bound the openings where the lower envelope is inferred.
    return roads.filter(road => road.covered && !road.bridge && !(road.layer < 0) && road.width > 0).flatMap(road => {
        const offset = new ClipperLib.ClipperOffset(2, .2 * SECTION_SCALE);
        for (const line of road.lines) {
            if (line.length < 2) continue;
            offset.AddPath(line.map(([x, y]) => ({ X: Math.round(x * SECTION_SCALE), Y: Math.round(y * SECTION_SCALE) })),
                ClipperLib.JoinType.jtRound, ClipperLib.EndType.etOpenSquare);
        }
        const rings = [];
        offset.Execute(rings, road.width * SECTION_SCALE / 2);
        return rings.length ? [{ rings, box: ClipperLib.Clipper.GetBounds(rings) }] : [];
    });
}

function supportingVolumes(parent, upper, region, corridors) {
    const ceiling = Math.min(upper.b.minHeight ?? 0, height(upper) - .1);
    if (ceiling <= 0) return [];
    const box = ClipperLib.Clipper.GetBounds(region);
    const occupied = [];
    let unknown = region;
    for (const lower of parent.parts) {
        const bottom = lower.b.minHeight ?? 0;
        const top = Math.min(height(lower), ceiling);
        if (lower === upper || bottom >= top || !overlaps(box, lower.box)) continue;
        const rings = combine(region, lower.rings, clipperType.ctIntersection);
        if (area(rings) < MIN_REGION) continue;
        occupied.push({ rings, bottom, top });
        unknown = combine(unknown, rings, clipperType.ctDifference);
    }

    // A measured parent height supports a rooftop part even if the mapper
    // only split out the structure on the roof (e.g. the towers at Vesna).
    if (height(parent) >= ceiling && !(parent.b.minHeight > 0) &&
        !raisedStructure(parent.b.kind) && !raisedStructure(upper.b.kind)) {
        for (const corridor of corridors) {
            if (overlaps(box, corridor.box)) unknown = combine(unknown, corridor.rings, clipperType.ctDifference);
        }
        if (area(unknown) >= MIN_REGION) occupied.push({ rings: unknown, bottom: 0, top: ceiling });
    }

    const heights = [...new Set(occupied.flatMap(({ bottom, top }) => [bottom, top]))].sort((a, b) => a - b);
    const supports = [];
    for (let i = 1; i < heights.length; i++) {
        const bottom = heights[i - 1], top = heights[i];
        const rings = occupied.filter(part => part.bottom <= bottom && part.top >= top)
            .reduce((result, part) => result.length ? combine(result, part.rings, clipperType.ctUnion) : part.rings, []);
        if (area(rings) >= MIN_REGION) supports.push({ bottom, top, rings: rings.map(sectionRing) });
    }
    return supports;
}

/** Allocate measured building parts to outlines before packaging. Floors, roof and collisions then share one surface. */
export function assignSections(plan) {
    const indexed = (b) => {
        const rings = toInt(b.rings),
            box = ClipperLib.Clipper.GetBounds(rings);
        return { b, rings, box, area: area(rings), parts: [] };
    };
    const parents = plan.buildings.map(indexed);
    const corridors = coveredCorridors(plan.roads ?? []);
    for (const part of plan.parts.filter((b) => b.height || b.levels).map(indexed)) {
        let best,
            overlap = 0;
        for (const parent of parents) {
            if (!overlaps(parent.box, part.box)) continue;
            const size = area(combine(parent.rings, part.rings, clipperType.ctIntersection));
            if (size && (size > overlap || (size === overlap && parent.area < best.area))) {
                best = parent;
                overlap = size;
            }
        }
        if (best && overlap >= part.area * 0.5) best.parts.push(part);
    }
    for (const p of parents.filter((p) => p.parts.length)) {
        let rest = p.rings;
        const sections = [];
        const supports = [];
        for (const part of p.parts.sort((a, b) => height(b) - height(a) || a.area - b.area)) {
            if (!rest.length) break;
            const region = combine(rest, part.rings, clipperType.ctIntersection);
            if (area(region) < MIN_REGION) continue;
            sections.push({ part: part.b.id, rings: region.map(sectionRing) });
            supports.push(...supportingVolumes(p, part, region, corridors));
            rest = combine(rest, part.rings, clipperType.ctDifference);
        }
        if (sections.length) {
            p.b.sections = sections;
            p.b.base = rest.map(sectionRing);
            if (supports.length) p.b.supports = supports;
        }
    }
}
