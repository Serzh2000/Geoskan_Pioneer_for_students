import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { clip, inside } from './geometry.mjs';

const json = await readFile(new URL('../../public/assets/maps/kudrovo/kudrovo-plan.json', import.meta.url));
const p = JSON.parse(json);
const raw = await readFile(new URL('./raw/kudrovo-osm-' + p.snapshot.slice(0, 10) + '.json', import.meta.url));
const area = (ring) => ring.slice(1).reduce((s, b, i) => s + (ring[i][0] * b[1] - ring[i][1] * b[0]) / 2, 0);
const length = (line) =>
    line.slice(1).reduce((s, b, i) => s + Math.hypot(b[0] - line[i][0], b[1] - line[i][1]), 0);
const sum = (rows, fn) => rows.reduce((n, r) => n + fn(r), 0);
const metres = (roads) => sum(roads, (r) => sum(r.lines, length));
const integers = (line) => line.map(([x, y]) => ({ X: Math.round(x * 10), Y: Math.round(y * 10) }));
// Independent local approximation for checking raw OSM vertices against the simplified plan.
// Meridian arc by midpoint quadrature, longitude arc along the source point's parallel.
function referencePoint({ lat, lon }) {
    const rad = Math.PI / 180,
        phi = lat * rad,
        phi0 = p.origin.lat * rad;
    const dl = (lon - p.origin.lon) * rad,
        a = 6378137,
        e2 = 0.0066943799901413165;
    const meridian = (a * (1 - e2)) / (1 - e2 * Math.sin((phi + phi0) / 2) ** 2) ** 1.5;
    const parallel = (a * Math.cos(phi)) / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
    return [parallel * Math.sin(dl), (phi - phi0) * meridian + parallel * Math.sin(phi0) * (1 - Math.cos(dl))];
}
function pointSegment([x, y], [ax, ay], [bx, by]) {
    const dx = bx - ax,
        dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx ** 2 + dy ** 2 || 1)));
    return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}
const source = JSON.parse(raw);
const ways = new Map(source.elements.filter((e) => e.type === 'way').map((e) => ['w' + e.id, e]));
const mask = p.extent.map(integers);
let checkedVertices = 0,
    maxFootprintError = 0;
for (const building of p.buildings) {
    const way = ways.get(building.id);
    if (!way) continue;
    for (const vertex of way.geometry.slice(0, -1).map(referencePoint)) {
        if (!inside(integers([vertex])[0], mask)) continue;
        let nearest = Infinity;
        for (const ring of building.rings)
            for (let i = 1; i < ring.length; i++) {
                nearest = Math.min(nearest, pointSegment(vertex, ring[i - 1], ring[i]));
            }
        maxFootprintError = Math.max(maxFootprintError, nearest);
        checkedVertices++;
    }
}
function bounds(lines) {
    const xs = lines.flat().map((p) => p[0]),
        ys = lines.flat().map((p) => p[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
function crossingPairs(roads, features) {
    const boxes = features
        .filter((rings) => rings.length)
        .map((rings) => ({ bounds: bounds(rings), rings: rings.map(integers) }));
    let overlaps = 0;
    for (const paths of roads) {
        if (!paths.length) continue;
        const [x0, y0, x1, y1] = bounds(paths),
            lines = paths.map(integers);
        for (const box of boxes) {
            const [a, b, c, d] = box.bounds;
            if (a > x1 || b > y1 || c < x0 || d < y0) continue;
            const intersection = clip(lines, box.rings, false);
            if (sum(intersection, (path) => length(path.map((p) => [p.X / 10, p.Y / 10]))) > 1) overlaps++;
        }
    }
    return overlaps;
}
const streets = p.roads.filter((r) => !r.bridge && !r.layer && !r.path);
const overlaps = crossingPairs(
    streets.map((r) => r.lines),
    p.buildings.map((b) => b.rings)
);
const partsById = new Map(p.parts.map((s) => [s.id, s]));
const ground = p.buildings
    .flatMap((b) => [
        { tags: b, rings: b.base ?? b.rings },
        ...(b.sections ?? []).map((s) => ({ tags: partsById.get(s.part), rings: s.rings }))
    ])
    .filter(({ tags }) => !(tags.minHeight > 0) && !['roof', 'shelter', 'bridge'].includes(tags.kind));
const paintedOverlaps = crossingPairs(
    streets.filter((r) => !r.covered).map((r) => r.surfaceLines ?? r.lines),
    ground.map((g) => g.rings)
);
console.log(
    JSON.stringify(
        {
            snapshot: p.snapshot,
            rawBytes: raw.length,
            rawSha256: createHash('sha256').update(raw).digest('hex'),
            sourceElements: source.elements.length,
            planBytes: json.length,
            gzipBytes: gzipSync(json, { level: 9 }).length,
            bounds: bounds(p.extent),
            cityM2: sum(p.boundary, area),
            extentM2: sum(p.extent, area),
            buildings: p.buildings.length,
            footprintM2: sum(p.buildings, (b) => sum(b.rings, area)),
            parts: p.parts.length,
            knownLevels: p.buildings.filter((b) => b.levels !== null).length,
            knownHeight: p.buildings.filter((b) => b.height !== null).length,
            buildingsWithMappedEntrances: p.buildings.filter((b) => b.entrances > 0).length,
            roads: p.roads.length,
            roadMetres: metres(p.roads.filter((r) => !r.path)),
            pathMetres: metres(p.roads.filter((r) => r.path)),
            namedRoads: p.streets.length,
            water: p.water.length,
            zones: p.zones.length,
            trees: p.trees.length,
            groundRoadBuildingPairsOverOneMetre: overlaps,
            paintedRoadSolidPairsOverOneMetre: paintedOverlaps,
            checkedVertices,
            maxFootprintError
        },
        null,
        2
    )
);

if (paintedOverlaps !== 0)
    throw new Error(
        `Painted road axes cross ${paintedOverlaps} ground-level building sections by more than one metre`
    );

if (process.argv.includes('--overlay')) {
    const pathData = (rings) =>
        rings
            .map(
                (ring) =>
                    ring.map(([x, y], i) => (i ? 'L' : 'M') + x.toFixed(1) + ' ' + (-y).toFixed(1)).join('') + 'Z'
            )
            .join('');
    const compared = p.buildings.filter((b) => ways.has(b.id));
    const reference = compared.map((b) => [ways.get(b.id).geometry.map(referencePoint)]);
    const quarter = compared.find((b) => b.kind === 'apartments' && Math.abs(b.rings[0][0][1]) < 700);
    const [cx, cy] = quarter.rings[0][0];
    const grid = [];
    for (let lat = 59.885; lat <= 59.93; lat += 0.005) {
        const [x0, y0] = referencePoint({ lat, lon: 30.48 }),
            [x1, y1] = referencePoint({ lat, lon: 30.55 });
        grid.push(`<path d="M${x0} ${-y0}L${x1} ${-y1}"/>`);
    }
    for (let lon = 30.495; lon < 30.535; lon += 0.005) {
        const [x0, y0] = referencePoint({ lat: 59.88, lon }),
            [x1, y1] = referencePoint({ lat: 59.94, lon });
        grid.push(`<path d="M${x0} ${-y0}L${x1} ${-y1}"/>`);
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 980 850" font-family="Segoe UI, sans-serif" fill="#263746">
<title>Кудрово. Сверка контуров с исходным снимком OpenStreetMap</title>
<defs><clipPath id="extent"><path d="${pathData(p.extent)}"/></clipPath>
<g id="compare" clip-path="url(#extent)"><path fill="#f3f4e9" d="${pathData(p.extent)}"/>
<g stroke="#c4cdc5" stroke-width="1" fill="none">${grid.join('')}</g>
<g fill="none" stroke-linejoin="round"><path stroke="#28879d" stroke-width="4" d="${reference.map(pathData).join('')}"/>
<path stroke="#a64a24" stroke-width="1.2" d="${compared.map((b) => pathData(b.rings)).join('')}"/>
<path stroke="#5a7262" stroke-width="1" d="${pathData(p.boundary)}"/></g></g></defs>
<rect width="980" height="850" fill="white"/><text x="25" y="48" font-size="32" font-weight="650">Кудрово</text>
<text x="25" y="78" font-size="18">Сверка контуров зданий · ${p.snapshot.slice(0, 10)}</text>
<svg x="20" y="105" width="374" height="690" viewBox="-1280 -2450 2560 4900"><use href="#compare"/>
<rect x="${cx - 250}" y="${-cy - 250}" width="500" height="500" fill="none" stroke="#343e49" stroke-width="9" stroke-dasharray="24 16"/></svg>
<text x="425" y="130" font-size="18" font-weight="600">Фрагмент 500 × 500 м</text>
<svg x="425" y="146" width="520" height="520" viewBox="${cx - 250} ${-cy - 250} 500 500"><use href="#compare"/></svg>
<path d="M425 699h44" stroke="#28879d" stroke-width="5"/><text x="480" y="705" font-size="17">Исходные пути OSM</text>
<path d="M425 730h44" stroke="#a64a24" stroke-width="2"/><text x="480" y="736" font-size="17">Контуры после упрощения</text>
<text x="425" y="773" font-size="15">Шаг сетки 0,005° по широте и долготе</text>
<text x="25" y="827" font-size="15">© участники OpenStreetMap · ODbL 1.0</text></svg>`;
    const dir = new URL('../../docs/kudrovo-shots/', import.meta.url);
    await mkdir(dir, { recursive: true });
    await writeFile(new URL('osm-overlay.svg', dir), svg);
}
