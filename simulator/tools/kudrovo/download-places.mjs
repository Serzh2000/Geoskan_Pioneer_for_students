import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { placeType } from './public-places.mjs';

const endpoint = 'https://overpass.private.coffee/api/interpreter';
const bbox = '59.8843,30.4921,59.9270,30.5323';
const keys = ['shop', 'office', 'craft', 'tourism'];
const fields = ['name', 'name:ru', 'brand', 'shop', 'office', 'craft', 'tourism', 'amenity', 'leisure',
    'building', 'level', 'location', 'indoor', 'addr:street', 'addr:housenumber'];

export function placeSnapshot(response, timestamp) {
    if (response.remark || !Array.isArray(response.elements) || !response.osm3s?.timestamp_osm_base) throw new Error('Incomplete Overpass response');
    if (response.osm3s.timestamp_osm_base < timestamp) throw new Error('The server database predates the requested snapshot');
    const elements = [];
    for (const { type, id, lat, lon, center, tags = {} } of response.elements) {
        if (!placeType(tags)) continue;
        const kept = Object.fromEntries(fields.filter(key => tags[key]).map(key => [key, tags[key]]));
        elements.push({ type, id, lat, lon, center, tags: kept });
    }
    return { timestamp, copyright: response.osm3s.copyright, endpoint, bbox, keys, elements };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const stamp = process.argv[2] ?? '2026-06-01T08:52:28Z';
    const iso = new Date(stamp).toISOString().replace('.000Z','Z');
    const query = `[out:json][timeout:90][date:"${iso}"];(${keys.map(k => `nwr["${k}"](${bbox});`).join('')});out center;`;
    const response = await fetch(endpoint + '?' + new URLSearchParams({ data: query }), {
        headers: { 'User-Agent': 'PioneerSchoolMap/1.0' }, signal: AbortSignal.timeout(120000),
    });
    if (!response.ok) throw new Error('Overpass HTTP ' + response.status);
    const snapshot = placeSnapshot(await response.json(), stamp);
    await writeFile(new URL('./raw/kudrovo-public-places-' + stamp.slice(0, 10) + '.json', import.meta.url), JSON.stringify(snapshot) + '\n');
    console.log(stamp, snapshot.elements.length, 'public place records');
}
