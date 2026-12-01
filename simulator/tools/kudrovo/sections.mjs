import ClipperLib from 'clipper-lib';
import { metres } from './geometry.mjs';

const clipperType = ClipperLib.ClipType;
const toInt = (rings) =>
    rings.map((r) => r.slice(0, -1).map(([x, y]) => ({ X: Math.round(x * 10), Y: Math.round(y * 10) })));
const area = (rings) => Math.abs(rings.reduce((s, r) => s + ClipperLib.Clipper.Area(r), 0));
function combine(a, b, operation) {
    const clipper = new ClipperLib.Clipper(),
        result = [];
    clipper.AddPaths(a, ClipperLib.PolyType.ptSubject, true);
    clipper.AddPaths(b, ClipperLib.PolyType.ptClip, true);
    clipper.Execute(operation, result, ClipperLib.PolyFillType.pftEvenOdd, ClipperLib.PolyFillType.pftEvenOdd);
    return result;
}
/** Allocate measured building parts to outlines before packaging. Floors, roof and collisions then share one surface. */
export function assignSections(plan) {
    const indexed = (b) => {
        const rings = toInt(b.rings),
            box = ClipperLib.Clipper.GetBounds(rings);
        return { b, rings, box, area: area(rings), parts: [] };
    };
    const parents = plan.buildings.map(indexed);
    for (const part of plan.parts.filter((b) => b.height || b.levels).map(indexed)) {
        let best,
            overlap = 0;
        for (const parent of parents) {
            const a = parent.box,
                b = part.box;
            if (a.right < b.left || b.right < a.left || a.bottom < b.top || b.bottom < a.top) continue;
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
        const height = (part) => part.b.height ?? part.b.levels * 3;
        for (const part of p.parts.sort((a, b) => height(b) - height(a) || a.area - b.area)) {
            if (!rest.length) break;
            const region = combine(rest, part.rings, clipperType.ctIntersection);
            if (area(region) < 10) continue;
            sections.push({ part: part.b.id, rings: region.map((r) => metres(r, true)) });
            rest = combine(rest, part.rings, clipperType.ctDifference);
        }
        if (sections.length) {
            p.b.sections = sections;
            p.b.base = rest.map((r) => metres(r, true));
        }
    }
}
