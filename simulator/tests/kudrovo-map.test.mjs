import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { convert, noFootTraffic, permitsTwoWayCars } from '../tools/kudrovo/convert.mjs';
import { verifyPublishedPlan } from '../tools/kudrovo/snapshot.mjs';
import { origin, project, surface } from '../tools/kudrovo/geometry.mjs';
import { applyPublicPlaces } from '../tools/kudrovo/shopfronts.mjs';
import { residentialEntranceCounts } from '../tools/kudrovo/entrances.mjs';
import { assignFacades } from '../tools/kudrovo/facades/assign.mjs';

const read = (name) => readFileSync(new URL(name, import.meta.url));
const dir = '../public/assets/maps/kudrovo/';
const json = read(dir + 'kudrovo-plan.json');
const plan = JSON.parse(json);

test('prebuild rejects a stale snapshot and an out-of-sync compressed map', () => {
    const snapshot = '2026-12-01T10:00:00Z';
    const updated = JSON.stringify({ ...plan, snapshot });
    const oldGzip = read(dir + 'kudrovo-plan.json.gz');
    expect(() => verifyPublishedPlan(json, oldGzip, snapshot)).toThrow('последнему снимку');
    expect(() => verifyPublishedPlan(updated, oldGzip, snapshot)).toThrow('разные планы');
    expect(() => verifyPublishedPlan(updated, gzipSync(updated), snapshot)).not.toThrow();
});

test('a substantial multi-storey school-site shell uses classroom windows without reclassifying ancillary buildings', () => {
    const rect = (x, y, w, h) => [[[x,y],[x+w,y],[x+w,y+h],[x,y+h],[x,y]]];
    const shell = { kind: 'yes', rings: rect(4,4,36,24), sections:[{part:'w1'}] };
    const buildings = [
        { ...shell, id:'w2' }, { ...shell, id:'w3' }, { ...shell, id:'w4', kind:'service' },
        { ...shell, id:'w5', sections:[], levels:1 }, { ...shell, id:'w6', rings:rect(4,4,5,5) },
        { ...shell, id:'w7', rings:rect(94,94,36,24) }, { ...shell, id:'w8', rings:rect(120,4,36,24) }
    ];
    const synthetic = { buildings, parts:[{id:'w1',levels:3}], roads:[], water:[],
        zones:[{kind:'school',rings:rect(0,0,100,100)}] };
    assignFacades(synthetic, { elements:[{type:'way',id:3,tags:{power:'substation'}},
        {type:'way',id:8,tags:{'building:use':'school'}}] });
    expect(buildings.map(b => b.style)).toEqual(['classroom','utility','utility','utility','utility','utility','classroom']);
    expect(buildings[0].styleFrom).toBe('site');
    expect(buildings[0].kind).toBe('yes');
});

test('residential counts require explicit home or staircase tags and aggregate individual tags only once', () => {
    const data = {
        buildings: [{ id: 'a', kind: 'apartments', entrances: 4 }, { id: 'b', kind: 'yes', style: 'homes', entrances: 2 },
            { id: 'c', kind: 'house', entrances: 1 }, { id: 'd', kind: 'office', entrances: 1 }],
        facadeStyles: [{ id: 'homes', family: 'home' }]
    };
    const nodes = new Map([['a', new Set([1, 2, 3, 4])], ['b', new Set([4, 5])], ['c', new Set([6])], ['d', new Set([7])]]);
    const kinds = new Map([[1, 'shop'], [2, 'main'], [3, 'staircase'], [4, 'service'], [5, 'home'], [6, 'yes'], [7, 'home']]);
    expect(residentialEntranceCounts(data, nodes, kinds)).toEqual({
        total: 6, tags: { shop: 1, main: 1, staircase: 1, service: 1, home: 1, yes: 1 }
    });
    expect(data.buildings.map(b => b.residentialEntrances)).toEqual([1, 1, undefined, undefined]);
    expect(data.buildings.map(b => b.entrances)).toEqual([4, 2, 1, 1]);
});

test('ordinary traffic requires public motor access in both directions; foot access has its own override', () => {
    const street = { highway: 'residential' };
    expect(permitsTwoWayCars(street)).toBe(true);
    for (const restriction of [
        { highway: 'footway' }, { highway: 'service' }, { oneway: '-1' }, { junction: 'roundabout' },
        { motor_vehicle: 'no' }, { indoor: 'yes' }, { access: 'customers' }, { 'motorcar:forward': 'no' },
        { 'access:conditional': 'no @ (something)' }
    ]) expect(permitsTwoWayCars({ ...street, ...restriction })).toBe(false);
    expect(permitsTwoWayCars({ ...street, access: 'no', motorcar: 'yes' })).toBe(true);
    expect(noFootTraffic({ access: 'private', foot: 'yes' })).toBe(false);
    expect(noFootTraffic({ access: 'yes', foot: 'permit' })).toBe(true);
    expect(noFootTraffic({ indoor: 'yes', foot: 'yes' })).toBe(true);
});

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
        .filter((n) => /^kudrovo-osm-\d{4}-\d\d-\d\d\.json$/.test(n))
        .sort()
        .at(-1);
    const raw = JSON.parse(readFileSync(new URL(source, rawDir)));
    expect(JSON.stringify(convert(raw)) === json.toString()).toBe(true);
    const gz = read(dir + 'kudrovo-plan.json.gz');
    expect(gunzipSync(gz).equals(json)).toBe(true);
    expect(gz.length).toBeLessThan(3_000_000);
});

test('named places preserve their source, ground-floor eligibility and address-only placement', () => {
    const points = new Map(plan.places.map(p => [p.osm,p]));
    const fronts = new Map(plan.shops.map(p => [p.osm,p]));
    expect(points.size).toBe(plan.places.length);
    expect([...points.values()].every(p => p.name?.trim() && p.point.every(Number.isFinite))).toBe(true);
    expect(new Set(plan.places.map(p => p.category))).toEqual(new Set(['retail','food','pickup','services','pharmacy','transport','sport','culture','park','civic']));
    expect(points.get('n7141605874')).toMatchObject({ brand: 'pyaterochka', category: 'retail', streetSource: 'place' });
    expect(points.get('n9843966885')).toMatchObject({ brand: 'wildberries', category: 'pickup', origin: 'osm' });
    expect(points.get('operator:ozon:2596714')).toMatchObject({ brand: 'ozon', origin: 'operator', source: 'https://www.ozon.ru/geo/kudrovo/2596714/' });
    expect(fronts.get('operator:ozon:2596714')).toMatchObject({ building: 'r6124871', display: 'plaque' });
    for (const id of ['n1614530593','n13362662278','n13874694922','n13995593795']) {
        expect(points.has(id)).toBe(false);
        expect(fronts.has(id)).toBe(false);
    }
    const snapshot = JSON.parse(read('../tools/kudrovo/raw/kudrovo-public-places-2026-06-01.json'));
    const upstairs = snapshot.elements.filter(e => e.tags.level && !e.tags.level.split(';').some(level => level.trim() === '0'))
        .map(e => e.type[0] + e.id).filter(k => points.has(k));
    expect(upstairs.length).toBeGreaterThan(10);
    expect(upstairs.every(k => !fronts.has(k))).toBe(true);
    expect(plan.placeCoverage.retailSnapshot).toBe(snapshot.timestamp);
});

test('the mall directory locates confirmed tenants at the venue and only signs the mall exterior', () => {
    const mall = plan.places.find(p => p.osm === 'w27601418');
    const tenants = plan.places.filter(p => p.venue);
    expect(tenants.length).toBe(plan.placeCoverage.confirmedTenants);
    expect(tenants).toEqual(expect.arrayContaining([
        expect.objectContaining({ name: 'Ашан', kind: 'supermarket' }),
        expect.objectContaining({ name: 'ALBIONE' }),
        expect.objectContaining({ name: 'Синема Парк', category: 'culture' }),
    ]));
    for (const p of tenants) {
        expect(p).toMatchObject({ venue: 'МЕГА Дыбенко', point: mall.point, origin: 'operator' });
        expect(p.source).toMatch(/^https:\/\//u);
    }
    expect(plan.places.some(p => p.osm === 'n1610998356')).toBe(false); // Superseded Massimo Dutti point.
    expect(plan.shops.filter(s => s.building === mall.osm).map(s => s.osm)).toEqual([mall.osm]);
});

test('a later complete city snapshot does not bring back deleted places from the older supplement', () => {
    const updated = { snapshot: '2027-01-02T00:00:00Z', buildings: [], zones: [] };
    const raw = { elements: [], pioneerQuery: { filters: ['shop','office','craft','tourism'] } };
    applyPublicPlaces(updated, raw, []);
    expect(updated.places).toEqual([]);
    expect(updated.placeCoverage.retailSnapshot).toBe(updated.snapshot);
    expect(updated.placeCoverage.outside).toBe(0);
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
