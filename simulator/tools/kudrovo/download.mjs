import { mkdir, writeFile } from 'node:fs/promises';

// Bounding box of OSM relation 2571986 expanded by at least 250 m on every side.
const box = '59.8843,30.4921,59.9270,30.5323';
const filters = [
    'building',
    'building:part',
    'highway',
    'waterway',
    'landuse',
    'leisure',
    'amenity',
    'natural',
    'power',
    'public_transport',
    'entrance',
    'shop',
    'office',
    'craft',
    'tourism'
];
const query = `[out:json][timeout:180];(rel(2571986);
    ${filters.map((key) => `nwr["${key}"](${box});`).join('\n')}
);out geom;`;

const response = await fetch('https://overpass-api.de/api/interpreter', {
    method: 'POST',
    headers: { 'User-Agent': 'PioneerSchoolMap/1.0' },
    body: new URLSearchParams({ data: query }),
    signal: AbortSignal.timeout(240000)
});
if (!response.ok) throw new Error(`Overpass HTTP ${response.status}`);
const data = await response.json();
if (data.remark || !data.elements?.some((e) => e.type === 'relation' && e.id === 2571986)) {
    throw new Error(data.remark || 'Missing city boundary');
}
const date = data.osm3s.timestamp_osm_base.slice(0, 10);
const raw = JSON.stringify({ ...data, pioneerQuery: { filters } });
const dir = new URL('./raw/', import.meta.url);
await mkdir(dir, { recursive: true });
await writeFile(new URL(`kudrovo-osm-${date}.json`, dir), raw, { flag: 'wx' });
console.log(date, data.elements.length, Buffer.byteLength(raw));
