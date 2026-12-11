import C from 'clipper-lib';
import { metres } from './geometry.mjs';

// Keep the source network for street labels and statistics. Clip only the painted surface.
export function trimRoadSurfaces(plan) {
    const sections = new Map(plan.parts.map((p) => [p.id, p]));
    const solids = [];
    function add(rings, building) {
        if (!rings.length || building.minHeight > 0 || ['roof', 'shelter', 'bridge'].includes(building.kind))
            return;
        const paths = rings.map((r) =>
            r.slice(0, -1).map(([x, y]) => ({ X: Math.round(10 * x), Y: Math.round(10 * y) }))
        );
        solids.push({ paths, box: C.Clipper.GetBounds(paths) });
    }
    for (const b of plan.buildings) {
        add(b.base ?? b.rings, b);
        for (const s of b.sections ?? []) add(s.rings, sections.get(s.part));
        for (const s of b.supports ?? []) add(s.rings, { kind: b.kind, minHeight: s.bottom });
    }
    for (const r of plan.roads) {
        if (r.path || r.bridge || r.layer || r.covered) continue;
        const lines = r.lines.map((l) => l.map(([x, y]) => ({ X: Math.round(10 * x), Y: Math.round(10 * y) })));
        const a = C.Clipper.GetBounds(lines);
        const candidates = solids.filter(
            ({ box: b }) => a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top
        );
        if (!candidates.length) continue;
        const run = (op) => {
            const clip = new C.Clipper(),
                tree = new C.PolyTree();
            clip.AddPaths(lines, C.PolyType.ptSubject, false);
            for (const { paths } of candidates) clip.AddPaths(paths, C.PolyType.ptClip, true);
            clip.Execute(op, tree, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero);
            return C.Clipper.OpenPathsFromPolyTree(tree);
        };
        const cut = run(C.ClipType.ctIntersection).reduce(
            (n, l) => n + l.slice(1).reduce((s, b, i) => s + Math.hypot(b.X - l[i].X, b.Y - l[i].Y) / 10, 0),
            0
        );
        if (cut > 1) {
            r.surfaceLines = run(C.ClipType.ctDifference).map((l) => metres(l));
            r.trimmedMetres = Math.round(cut * 10) / 10;
        }
    }
}
