import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Detail, Surface, sampled, shade, type Point } from './person-detail-geometry.js';

// Cloth sections from crown to hem. The last two columns locate the face opening for
// a scarf tied below the chin and for a kerchief tied at the nape, respectively.
const scarfRows = [
    [1, -.019, .013, .018, 0, 0],
    [.983, -.018, .035, .043, 0, 0],
    [.946, -.017, .057, .065, 0, 0],
    [.898, -.016, .072, .077, 0, 0],
    [.842, -.014, .082, .085, 0, 0],
    [.782, -.013, .088, .089, 0, 0],
    [.778, -.012, .089, .090, .20, .26],
    [.749, -.011, .090, .092, .43, .55],
    [.699, -.010, .092, .093, .65, .92],
    [.62, -.010, .093, .095, .85, 1.38],
    [.49, -.011, .094, .094, .93, 1.65],
    [.36, -.012, .094, .090, .88, 1.92],
    [.25, -.012, .089, .084, .75, 2.15],
    [.165, -.010, .080, .077, .57, 2.38],
    [.10, -.008, .073, .065, .32, 2.66],
    [.065, -.008, .067, .055, .15, 2.91],
];

function drapedKerchief(hat: THREE.BufferGeometry, cloth: THREE.Color, width: number) {
    const bounds = hat.boundingBox!, h = bounds.max.z, atNape = bounds.min.z / h > .12;
    const scale = width / (atNape ? .176 : .180);
    const positions: number[] = [], colors: number[] = [], indices: number[] = [], rows: number[][] = [];
    const edges: Point[][] = [[], []];
    const sectors = 36;
    function vertex(x: number, y: number, z: number, value: number) {
        positions.push(x, y, z);
        colors.push(cloth.r * value, cloth.g * value, cloth.b * value);
        return positions.length / 3 - 1;
    }
    for (const [level, center, rx, ry, chin, rear] of scarfRows) {
        const opening = atNape ? rear : chin, row: number[] = [];
        for (let j = 0; j <= sectors; j++) {
            if (j === sectors && opening === 0) { row.push(row[0]); continue; }
            const u = j / sectors, angle = opening + (2 * Math.PI - 2 * opening) * u;
            const back = (1 - Math.cos(angle)) / 2;
            const drape = THREE.MathUtils.smoothstep(1 - level, .04, .66);
            // Oblique, low ridges gently converge near the fastening. Both faces of a fold share the fabric dye.
            const wave = Math.cos(9 * angle + 3.2 * level + .65 * Math.sin(2 * angle - level));
            const broad = Math.cos(4 * angle - 2.7 * level + .3);
            const edge = Math.min(angle - opening, Math.PI * 2 - opening - angle);
            const bias = .22 + .24 * (1 - level) + .044 * Math.sin(angle);
            const crease = Math.exp(-(((edge - bias) / .16) ** 2))
                - .85 * Math.exp(-(((edge - bias - .27) / .15) ** 2));
            const gather = drape * (.0039 * wave + .0035 * broad + .005 * crease);
            const x = (center + (rx + gather) * Math.cos(angle)) * scale;
            const y = (ry + gather) * Math.sin(angle) * scale;
            // A tied scarf clears the nape even while its two front ends reach underneath the chin.
            const lower = THREE.MathUtils.smoothstep(1 - level, .50, .94);
            const z = h * (level + lower * (atNape ? .117 : .155 * back) + .008 * drape * broad);
            const value = .98 + drape * (.14 * wave + .095 * broad + .23 * crease);
            row.push(vertex(x, y, z, value));
            if (opening > 0 && (j === 0 || j === sectors)) edges[j === 0 ? 0 : 1].push(new THREE.Vector3(x, y, z));
        }
        rows.push(row);
    }
    const peak = vertex(-.019 * scale, 0, h, .96);
    for (let j = 0; j < sectors; j++) indices.push(peak, rows[0][j], rows[0][j + 1]);
    for (let i = 1; i < rows.length; i++) {
        for (let j = 0; j < sectors; j++) {
            const a = rows[i - 1][j], b = rows[i][j], c = rows[i][j + 1], d = rows[i - 1][j + 1];
            indices.push(a, b, d, b, c, d);
        }
    }
    if (!atNape) {
        const lower = rows[rows.length - 1], upper = rows[rows.length - 2];
        // The narrow folded ends overlap behind the knot, closing the underside of the kerchief.
        indices.push(upper[sectors], lower[sectors], upper[0], upper[0], lower[sectors], lower[0]);
    }
    const sheet = new THREE.BufferGeometry();
    sheet.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    sheet.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    sheet.setIndex(indices); sheet.computeVertexNormals();
    const detail = new Detail();
    // The hem is a continuous rolled edge from one end across the brow to the opposite end.
    const brow = new THREE.Vector3().fromBufferAttribute(sheet.getAttribute('position'), rows[5][0]);
    detail.tube([...edges[0].reverse(), brow, ...edges[1]], width * .0065, shade(cloth, .89), 5);
    if (!atNape) {
        // A small cloth knot joins the ends. Its low point is the original tied scarf's hem.
        const bottom = bounds.min.z;
        detail.loft([
            [.046 * scale, 0, bottom, .011 * scale, .008 * scale],
            [.046 * scale, -.002 * scale, .052 * h, .019 * scale, .016 * scale],
            [.044 * scale, .002 * scale, .10 * h, .015 * scale, .019 * scale],
            [.039 * scale, 0, .13 * h, .009 * scale, .011 * scale],
        ], shade(cloth, .86), 10);
    }
    const hem = detail.geometry()!;
    const result = mergeGeometries([sheet, hem])!;
    sheet.dispose(); hem.dispose();
    return result;
}

/** Stitch onto the outside of the original crown, cuff and visor, in head-local metres. */
export function hatTrim(style: string, hat: THREE.BufferGeometry): THREE.BufferGeometry {
    if (!['cap', 'knit', 'hat', 'kerchief'].includes(style)) return hat;
    const position = hat.getAttribute('position'), colors = hat.getAttribute('color');
    if (!position?.count || !colors || !hat.index?.count) return hat;
    hat.computeBoundingBox();
    const { min, max } = hat.boundingBox!;
    const height = max.z - min.z, width = max.y - min.y;
    if (height <= 0 || width <= 0) return hat;
    const zAt = (t: number) => min.z + height * t;
    const surface = new Surface(hat), detail = new Detail();

    // Sample the upper fabric separately from the felt hat's dark ribbon.
    const cloth = new THREE.Color(0, 0, 0), pixel = new THREE.Color();
    const layers = new Set<number>();
    let count = 0;
    for (let i = 0; i < position.count; i++) {
        const z = position.getZ(i);
        layers.add(z);
        if (z > zAt(.55)) {
            cloth.add(pixel.fromBufferAttribute(colors, i));
            count++;
        }
    }
    if (!count) return hat;
    cloth.multiplyScalar(1 / count);
    if (style === 'kerchief') return drapedKerchief(hat, cloth, width);
    const thread = shade(cloth, 1.28).lerp(new THREE.Color(0xdacfbf), .045);
    const fold = shade(cloth, .65);
    const relief = width * .011;

    function tube(points: Point[], radius: number, tone = thread) {
        if (points.length >= 2) detail.tube(points, radius * width, tone, 4);
    }
    function hem(level: number, tone: THREE.Color) {
        // Two arcs avoid a zero tangent reference at the join of a closed tube.
        for (const half of [0, Math.PI]) {
            tube(sampled(25, t => surface.radial(half + Math.PI * t, zAt(level), relief)), .006, tone);
        }
    }
    function crownLine(angle: number, start: number, end: number, radius: number, tone: THREE.Color) {
        // Include each change in slope of the authored crown so a thread cannot cut through a panel.
        const zs = [zAt(start), ...Array.from(layers).filter(z => z > zAt(start) && z < zAt(end)), zAt(end)];
        const points: Point[] = [];
        for (const z of zs.sort((a, b) => a - b)) {
            const p = surface.radial(angle, z, relief);
            if (!p) return;
            points.push(p);
        }
        tube(points, radius, tone);
    }
    if (style === 'knit') {
        hem(.32, fold);
        // Short, curved columns of rib knitting, dyed like the turned-up cuff.
        const yarn = shade(cloth, .87);
        for (let i = 0; i < 36; i++) {
            const angle = i * Math.PI / 18;
            const points = sampled(4, t => surface.radial(angle + .024 * Math.sin(Math.PI * t), zAt(.10 + .17 * t), relief * .46));
            if (points.length) detail.tube(points, .0038 * width, yarn, 3);
        }
        for (let i = 0; i < 8; i++) crownLine(i * Math.PI / 4, .39, .87, .0038, shade(cloth, 1.01));
    } else if (style === 'cap') {
        hem(.27, fold);
        for (let i = 0; i < 6; i++) crownLine((i + .5) * Math.PI / 3, .28, .96, .006, thread);
        // The peak is slightly domed or tilted depending on the outfit. Project both rows onto its upper face.
        for (const inset of [.030, .058]) {
            const points = sampled(15, t => {
                const edge = surface.radial((t - .5) * 1.0, zAt(.055), -inset * width);
                const top = edge && surface.top(edge.x, edge.y, .005 * width);
                return top && top.z < zAt(.23) ? top : undefined;
            });
            tube(points, .0037);
        }
    } else {
        hem(.10, thread);
        hem(.265, shade(cloth, .5));
        hem(.315, fold);
    }
    const trim = detail.geometry();
    if (!trim) return hat;
    const result = mergeGeometries([hat, trim])!;
    trim.dispose();
    return result;
}
