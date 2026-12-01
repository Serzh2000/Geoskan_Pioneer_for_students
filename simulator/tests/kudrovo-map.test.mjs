import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { convert } from '../tools/kudrovo/convert.mjs';
import { origin, project, surface } from '../tools/kudrovo/geometry.mjs';

const read = (name) => readFileSync(new URL(name, import.meta.url));
const dir = '../public/assets/maps/kudrovo/';
const json = read(dir + 'kudrovo-plan.json');
const plan = JSON.parse(json);

test('facade assignments use the offline palette and only direct matches count as photographed', () => {
    const references = JSON.parse(read('../tools/kudrovo/facades/references.json'));
    const photoIds = references.exact
        .filter((r) => r.evidence === 'photo')
        .map((r) => r.id)
        .sort();
    const styles = new Map(plan.facadeStyles.map((s) => [s.id, s]));
    expect(styles.size).toBe(plan.facadeStyles.length);
    expect(styles.size).toBeLessThanOrEqual(64);
    expect(plan.buildings.every((b) => styles.has(b.style))).toBe(true);
    expect(
        plan.buildings
            .filter((b) => b.styleFrom === 'photo')
            .map((b) => b.id)
            .sort()
    ).toEqual(photoIds);
    expect(
        plan.buildings
            .filter((b) => ['school', 'kindergarten', 'college'].includes(b.kind))
            .every((b) => styles.get(b.style).family === 'education')
    ).toBe(true);
});
const length = (line) =>
    line.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - line[i][0], p[1] - line[i][1]), 0);
const area = (ring) => ring.slice(1).reduce((sum, b, i) => sum + (ring[i][0] * b[1] - ring[i][1] * b[0]) / 2, 0);

test('WGS84 projects east and north in decimetres around the origin', () => {
    expect(project(origin)).toEqual({ X: 0, Y: 0 });
    const east = project({ ...origin, lon: origin.lon + 0.01 });
    const north = project({ ...origin, lat: origin.lat + 0.01 });
    expect(Math.abs(east.X / 10 - 559.6)).toBeLessThan(0.5);
    expect(Math.abs(north.Y / 10 - 1114.1)).toBeLessThan(0.5);
    expect(Math.abs(north.X)).toBeLessThan(2);
    expect(() => project({ lon: NaN, lat: 0 })).toThrow();
});

test('a relation joins reversed ways and preserves the courtyard', () => {
    const p = (x, y) => ({
        lon: origin.lon + x * 0.001,
        lat: origin.lat + y * 0.001
    });
    const a = p(0, 0),
        b = p(2, 0),
        c = p(2, 2),
        d = p(0, 2),
        h = p(0.5, 0.5);
    const rings = surface({
        members: [
            { role: 'outer', geometry: [a, b, c] },
            { role: 'outer', geometry: [a, d, c] },
            { role: 'inner', geometry: [h, p(1, 0.5), p(1, 1), h] }
        ]
    });
    expect(rings.map((r) => r.length)).toEqual([5, 4]);
    expect(rings.every((r) => r[0].X === r.at(-1).X && r[0].Y === r.at(-1).Y)).toBe(true);
});

test('offline rebuild reproduces the distributed plan and compressed asset', () => {
    const rawDir = new URL('../tools/kudrovo/raw/', import.meta.url);
    const source = readdirSync(rawDir)
        .filter((n) => n.endsWith('.json'))
        .sort()
        .at(-1);
    const raw = JSON.parse(readFileSync(new URL(source, rawDir)));
    expect(JSON.stringify(convert(raw)) === json.toString()).toBe(true);
    const gz = read(dir + 'kudrovo-plan.json.gz');
    expect(gunzipSync(gz).equals(json)).toBe(true);
    expect(gz.length).toBeLessThan(3_000_000);
});

test('streets, footprints, town boundary and snapshot extents are plausible', () => {
    const rings = [
        ...plan.boundary,
        ...plan.extent,
        ...[...plan.buildings, ...plan.parts, ...plan.zones, ...plan.water].flatMap((f) => f.rings ?? [])
    ];
    expect(rings.every((r) => r.length >= 4 && r[0][0] === r.at(-1)[0] && r[0][1] === r.at(-1)[1])).toBe(true);
    const lines = [...rings, ...[...plan.roads, ...plan.water].flatMap((f) => f.lines ?? [])];
    expect(lines.every((l) => l.every((p) => p.length === 2 && p.every(Number.isFinite)))).toBe(true);
    expect(plan.roads.every((r) => r.width > 0 && (r.street === undefined || plan.streets[r.street]))).toBe(true);
    const footprint = plan.buildings.flatMap((b) => b.rings).reduce((s, r) => s + area(r), 0);
    expect(footprint).toBeGreaterThan(600_000);
    expect(footprint).toBeLessThan(1_500_000);
    const distance = plan.roads
        .filter((r) => !r.path)
        .flatMap((r) => r.lines)
        .reduce((s, l) => s + length(l), 0);
    expect(distance).toBeGreaterThan(100_000);
    expect(distance).toBeLessThan(250_000);
    expect(area(plan.boundary[0])).toBeGreaterThan(4_000_000);
    expect(area(plan.extent[0])).toBeGreaterThan(area(plan.boundary[0]));
    expect(plan.water.some((w) => w.name === 'Оккервиль')).toBe(true);
});

test('street detail keeps mapped points, ground-floor shops and horizon data finite and bounded', () => {
    expect(plan.roadMarks.some(m => m.kind === 'crossing')).toBe(true);
    expect(plan.roadMarks.every(m => m.point.every(Number.isFinite) && m.width > 0 && Number.isFinite(m.angle))).toBe(true);
    const footprints = new Set(plan.buildings.map(b => b.id));
    expect(plan.shops.length).toBeGreaterThan(10);
    expect(new Set(plan.shops.map(s => s.osm)).size).toBe(plan.shops.length);
    expect(plan.shops.every(s => footprints.has(s.building) && s.width >= 1 && Number.isFinite(s.angle))).toBe(true);
    expect(plan.treeRows.every(line => line.length >= 2)).toBe(true);
    expect(plan.zones.filter(z => z.fence).every(z => ['parking', 'commercial'].includes(z.kind))).toBe(true);
    expect(plan.horizon.polygons.some(p => p.kind === 'building')).toBe(true);
    expect(plan.horizon.polygons.every(p => p.height >= 0 && p.rings.every(r => r.length >= 4))).toBe(true);
});
