import ClipperLib from 'clipper-lib';

const radians = Math.PI / 180;
const a = 6378137,
    f = 1 / 298.257223563,
    e2 = f * (2 - f);
export const origin = { lat: 59.90564, lon: 30.51217 };
const lat0 = origin.lat * radians,
    lon0 = origin.lon * radians;

function ecef(lat, lon) {
    const n = a / Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
    return [n * Math.cos(lat) * Math.cos(lon), n * Math.cos(lat) * Math.sin(lon), n * (1 - e2) * Math.sin(lat)];
}
const center = ecef(lat0, lon0);

// WGS84 surface to local east/north tangent plane. Clipper uses integer decimetres internally.
export function project({ lat, lon }) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new Error('Invalid WGS84 position');
    const [x, y, z] = ecef(lat * radians, lon * radians).map((v, i) => v - center[i]);
    return {
        X: Math.round(10 * (-Math.sin(lon0) * x + Math.cos(lon0) * y)),
        Y: Math.round(10 * (-Math.sin(lat0) * (Math.cos(lon0) * x + Math.sin(lon0) * y) + Math.cos(lat0) * z))
    };
}
const same = (a, b) => a.X === b.X && a.Y === b.Y;

export function surface(element) {
    if (element.type === 'way') {
        const points = (element.geometry || []).map(project);
        return points.length >= 4 && same(points[0], points.at(-1)) ? [points] : [];
    }
    const rings = [];
    for (const role of ['outer', 'inner']) {
        const paths = (element.members || [])
            .filter((m) => m.geometry?.length >= 2 && (m.role || 'outer') === role)
            .map((m) => m.geometry.map(project));
        while (paths.length) {
            const path = paths.pop();
            while (!same(path[0], path.at(-1))) {
                const end = path.at(-1);
                const i = paths.findIndex((p) => same(p[0], end) || same(p.at(-1), end));
                if (i < 0) break;
                const next = paths.splice(i, 1)[0];
                if (!same(next[0], end)) next.reverse();
                path.push(...next.slice(1));
            }
            if (path.length >= 4 && same(path[0], path.at(-1))) rings.push(path);
        }
    }
    return rings;
}

export function bufferedBoundary(rings, metres) {
    const offset = new ClipperLib.ClipperOffset(2, 2);
    const result = [];
    offset.AddPaths(rings, ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon);
    offset.Execute(result, metres * 10);
    return result;
}

export function clip(paths, mask, closed) {
    const clipper = new ClipperLib.Clipper();
    if (!clipper.AddPaths(paths, ClipperLib.PolyType.ptSubject, closed)) return [];
    clipper.AddPaths(mask, ClipperLib.PolyType.ptClip, true);
    const tree = new ClipperLib.PolyTree();
    clipper.Execute(ClipperLib.ClipType.ctIntersection, tree);
    return closed
        ? ClipperLib.Clipper.ClosedPathsFromPolyTree(tree)
        : ClipperLib.Clipper.OpenPathsFromPolyTree(tree);
}

export function inside(point, mask) {
    return mask.some((path) => ClipperLib.Clipper.PointInPolygon(point, path) !== 0);
}

function simplify(path, tolerance) {
    if (path.length < 3) return path;
    const keep = new Set([0, path.length - 1]);
    const stack = [[0, path.length - 1]];
    while (stack.length) {
        const [lo, hi] = stack.pop(),
            a = path[lo],
            b = path[hi];
        const dx = b.X - a.X,
            dy = b.Y - a.Y;
        let worst = tolerance ** 2,
            split = -1;
        for (let i = lo + 1; i < hi; i++) {
            const px = path[i].X - a.X,
                py = path[i].Y - a.Y;
            const t = Math.max(0, Math.min(1, (px * dx + py * dy) / (dx * dx + dy * dy || 1)));
            const d = (px - t * dx) ** 2 + (py - t * dy) ** 2;
            if (d > worst) {
                worst = d;
                split = i;
            }
        }
        if (split >= 0) {
            keep.add(split);
            stack.push([lo, split], [split, hi]);
        }
    }
    return path.filter((_, i) => keep.has(i));
}

export function metres(path, closed = false) {
    const source = closed && !same(path[0], path.at(-1)) ? [...path, path[0]] : path;
    const simple = simplify(source, 3);
    const result = closed && simple.length < 4 ? source : simple;
    return result.map((p) => [p.X / 10, p.Y / 10]);
}
