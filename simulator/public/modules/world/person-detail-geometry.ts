import * as THREE from 'three';

export type Point = THREE.Vector3;
export type RGB = THREE.Color;
export const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
export const shade = (color: RGB, light: number) => color.clone().multiplyScalar(light);

/** Small stitched and sculpted pieces appended to the same indexed, vertex-coloured draw. */
export class Detail {
    private positions: number[] = [];
    private colors: number[] = [];
    private indices: number[] = [];
    private vertex(p: Point, color: RGB): number {
        this.positions.push(p.x, p.y, p.z);
        this.colors.push(color.r, color.g, color.b);
        return this.positions.length / 3 - 1;
    }
    private quad(a: number, b: number, c: number, d: number) {
        this.indices.push(a, b, d, b, c, d);
    }

    tube(points: Point[], radii: number | number[], color: RGB, sides = 6) {
        const rows: number[][] = [];
        const main = points[points.length - 1].clone().sub(points[0]).normalize();
        for (const [i, p] of points.entries()) {
            const axis = points[Math.min(i + 1, points.length - 1)]
                .clone()
                .sub(points[Math.max(0, i - 1)])
                .normalize();
            // Use one transverse reference for all sections, including bent fingertips.
            const ref = Math.abs(main.x) < 0.75 ? v(1, 0, 0) : v(0, 1, 0);
            const u = ref.addScaledVector(axis, -ref.dot(axis)).normalize(),
                w = axis.clone().cross(u);
            const radius = typeof radii === 'number' ? radii : radii[i];
            rows.push(
                Array.from({ length: sides }, (_, j) => {
                    const a = (j * Math.PI * 2) / sides;
                    return this.vertex(
                        p
                            .clone()
                            .addScaledVector(u, radius * Math.cos(a))
                            .addScaledVector(w, radius * Math.sin(a)),
                        color
                    );
                })
            );
        }
        for (let i = 1; i < rows.length; i++)
            for (let j = 0; j < sides; j++) {
                const k = (j + 1) % sides;
                this.quad(rows[i - 1][j], rows[i - 1][k], rows[i][k], rows[i][j]);
            }
        for (let j = 1; j < sides - 1; j++) {
            this.indices.push(rows[0][0], rows[0][j + 1], rows[0][j]);
            const end = rows[rows.length - 1];
            this.indices.push(end[0], end[j], end[j + 1]);
        }
    }

    /** Moulded oval and tapered palm sections. Rows run from bottom to top. */
    loft(rows: number[][], color: RGB, sides = 12) {
        const ids = rows.map(([x, y, z, rx, ry]) =>
            Array.from({ length: sides }, (_, j) => {
                const a = (j * Math.PI * 2) / sides;
                return this.vertex(v(x + rx * Math.cos(a), y + ry * Math.sin(a), z), color);
            })
        );
        for (let i = 1; i < ids.length; i++)
            for (let j = 0; j < sides; j++) {
                const k = (j + 1) % sides;
                this.quad(ids[i - 1][j], ids[i - 1][k], ids[i][k], ids[i][j]);
            }
        const end = ids[ids.length - 1];
        for (let j = 1; j < sides - 1; j++)
            this.indices.push(ids[0][0], ids[0][j + 1], ids[0][j], end[0], end[j], end[j + 1]);
    }

    /** Surface patch extruded toward the viewer, with shade changes along the turned edges. */
    panel(columns: Point[][], color: RGB) {
        const ids = columns.map((col) =>
            col.map((p, k) => this.vertex(p, shade(color, k === 0 || k === col.length - 1 ? 0.9 : 1.05)))
        );
        for (let i = 1; i < ids.length; i++)
            for (let j = 1; j < ids[i].length; j++) {
                this.quad(ids[i - 1][j - 1], ids[i][j - 1], ids[i][j], ids[i - 1][j]);
            }
    }
    geometry() {
        if (!this.indices.length) return null;
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
        g.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
        g.setIndex(this.indices);
        g.computeVertexNormals();
        return g;
    }
}

const surfaceMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
/** Fit stitches to each outfit's own folded cloth, lapels and shoe last. Coordinates are in joint-local space. */
export class Surface {
    private mesh: THREE.Mesh;
    private ray = new THREE.Raycaster();
    constructor(base: THREE.BufferGeometry) {
        this.mesh = new THREE.Mesh(base, surfaceMaterial);
    }
    private hit(origin: Point, direction: Point, lift: number) {
        this.ray.set(origin, direction);
        const point = this.ray.intersectObject(this.mesh, false)[0]?.point;
        return point?.addScaledVector(direction, -lift);
    }
    front(y: number, z: number, lift: number) {
        return this.hit(v(1, y, z), v(-1, 0, 0), lift);
    }
    side(x: number, z: number, side: number, lift: number) {
        return this.hit(v(x, side, z), v(0, -side, 0), lift);
    }
    radial(angle: number, z: number, lift: number) {
        const x = Math.cos(angle),
            y = Math.sin(angle);
        return this.hit(v(x, y, z), v(-x, -y, 0), lift);
    }
    top(x: number, y: number, lift: number) {
        return this.hit(v(x, y, 1), v(0, 0, -1), lift);
    }
}
export function sampled(n: number, point: (t: number) => Point | undefined): Point[] {
    const points = Array.from({ length: n }, (_, i) => point(i / (n - 1)));
    return points.every((p): p is Point => !!p) ? points : [];
}
export function seam(detail: Detail, points: Point[], radius: number, color: RGB) {
    if (points.length > 1) detail.tube(points, radius, color);
}
