import { distanceToPolygon, distanceToSegment, insidePolygon, type Box, type Point2 } from './geography.js';

const EPS = 1e-7;
export function polygonBounds(points: readonly Point2[]): Box {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const { x, y } of points) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
    }
    return { x0, x1, y0, y1 };
}

export function boundsOverlap(a: Box, b: Box, margin = 0): boolean {
    return a.x0 <= b.x1 + margin && a.x1 >= b.x0 - margin && a.y0 <= b.y1 + margin && a.y1 >= b.y0 - margin;
}

function cross(a: Point2, b: Point2, p: Point2) {
    return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
}

function area(points: Point2[]) {
    return points.reduce((sum, a, i) => {
        const b = points[(i + 1) % points.length];
        return sum + a.x * b.y - a.y * b.x;
    }, 0) / 2;
}

export function quad(c: Point2, angle: number, hu: number, hv: number): Point2[] {
    const co = Math.cos(angle), si = Math.sin(angle);
    return [[-hu, -hv], [hu, -hv], [hu, hv], [-hu, hv]].map(([u, v]) => ({ x: c.x + u * co - v * si, y: c.y + u * si + v * co }));
}

function clipEdge(points: Point2[], a: Point2, b: Point2, sign: number): Point2[] {
    const out: Point2[] = [];
    for (let i = 0; i < points.length; i++) {
        const p = points[i], q = points[(i + 1) % points.length];
        const dp = sign * cross(a, b, p), dq = sign * cross(a, b, q);
        if (dp >= 0) out.push(p);
        if (dp * dq < 0) {
            const t = dp / (dp - dq);
            out.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
        }
    }
    return Math.abs(area(out)) > EPS ? out : [];
}

/** Exact area intersection with a convex contour. Shared edges have zero area. */
export function clipPolygon(points: Point2[], contour: Point2[]): Point2[] {
    const sign = Math.sign(area(contour));
    return contour.reduce((out, a, i) => clipEdge(out, a, contour[(i + 1) % contour.length], sign), points);
}

/** Subtract a convex contour, partitioning the remainder into disjoint convex pieces. */
export function subtractPolygon(points: Point2[], contour: Point2[]): Point2[][] {
    if (!clipPolygon(points, contour).length) return [points];
    const sign = Math.sign(area(contour)), out: Point2[][] = [];
    let remaining = points;
    for (let i = 0; i < contour.length && remaining.length; i++) {
        const a = contour[i], b = contour[(i + 1) % contour.length];
        const piece = clipEdge(remaining, a, b, -sign);
        if (piece.length) out.push(piece);
        remaining = clipEdge(remaining, a, b, sign);
    }
    return out;
}

export function segmentNearPolygon(a: Point2, b: Point2, polygon: Point2[], margin: number): boolean {
    if (insidePolygon(a, polygon) || insidePolygon(b, polygon)) return true;
    return polygon.some((p, i) => {
        const q = polygon[(i + 1) % polygon.length];
        const crosses = cross(a, b, p) * cross(a, b, q) < 0 && cross(p, q, a) * cross(p, q, b) < 0;
        return crosses || Math.min(distanceToSegment(p, a, b), distanceToSegment(a, p, q), distanceToSegment(b, p, q)) < margin;
    });
}

export function polygonsNear(a: Point2[], b: Point2[], margin: number): boolean {
    return insidePolygon(a[0], b) || b.some((p, i) => segmentNearPolygon(p, b[(i + 1) % b.length], a, margin));
}

export { distanceToPolygon };
