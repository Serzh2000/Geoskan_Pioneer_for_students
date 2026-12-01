type Point = [number, number];
export interface Footprint {
    rings: Point[][];
    height: number | null;
    levels: number | null;
}
interface Volume {
    roof: Path2D;
    sun: Path2D;
    shade: Path2D;
    bounds: [number, number, number, number];
}
// Fixed cartographic oblique view. No drone or perspective camera enters the model.
export const groundScale = Math.cos(Math.PI / 4);
const rise = Math.tan(Math.PI / 4);

export function buildVolumes(buildings: Footprint[]): Volume[] {
    const result: Volume[] = [];
    for (const b of buildings) {
        const height = b.height ?? (b.levels === null ? 0 : b.levels * 3);
        if (height <= 0) continue;
        const roof = new Path2D(),
            sun = new Path2D(),
            shade = new Path2D(),
            dy = height * rise;
        const bounds: Volume['bounds'] = [Infinity, Infinity, -Infinity, -Infinity];
        for (const ring of b.rings) {
            roof.moveTo(ring[0][0], ring[0][1] + dy);
            for (let i = 1; i < ring.length; i++) {
                const [a, b] = ring[i - 1],
                    [c, d] = ring[i];
                bounds[0] = Math.min(bounds[0], c);
                bounds[1] = Math.min(bounds[1], d);
                bounds[2] = Math.max(bounds[2], c);
                bounds[3] = Math.max(bounds[3], d + dy);
                roof.lineTo(c, d + dy);
                // Clipper outputs CCW exteriors and CW holes. Both have the filled side on the left.
                if (c <= a) continue;
                const wall = d >= b ? sun : shade;
                wall.moveTo(a, b);
                wall.lineTo(c, d);
                wall.lineTo(c, d + dy);
                wall.lineTo(a, b + dy);
                wall.closePath();
            }
            roof.closePath();
        }
        result.push({ roof, sun, shade, bounds });
    }
    return result.sort((a, b) => b.bounds[1] - a.bounds[1]);
}
export function paintVolumes(
    ctx: CanvasRenderingContext2D,
    volumes: Volume[],
    left: number,
    low: number,
    right: number,
    high: number
) {
    for (const v of volumes) {
        const [x0, y0, x1, y1] = v.bounds;
        if (x1 < left || x0 > right || y1 < low || y0 > high) continue;
        ctx.fillStyle = '#b3a697';
        ctx.fill(v.sun);
        ctx.fillStyle = '#9d958d';
        ctx.fill(v.shade);
        ctx.fillStyle = '#d9d4cb';
        ctx.fill(v.roof, 'evenodd');
        ctx.strokeStyle = '#ada69e';
        ctx.lineWidth = 0.65;
        ctx.stroke(v.roof);
    }
}
