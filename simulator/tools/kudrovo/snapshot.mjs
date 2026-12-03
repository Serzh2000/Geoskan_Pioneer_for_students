import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const rawDir = new URL('./raw/', import.meta.url);
const assets = new URL('../../public/assets/maps/kudrovo/', import.meta.url);

export async function readLatestSnapshot() {
    const latest = (await readdir(rawDir))
        .filter(name => /^kudrovo-osm-\d{4}-\d\d-\d\d\.json$/.test(name))
        .sort()
        .at(-1);
    if (!latest) throw new Error('No dated OSM snapshot in tools/kudrovo/raw');
    return JSON.parse(await readFile(new URL(latest, rawDir), 'utf8'));
}

export function verifyPublishedPlan(json, gzip, snapshot) {
    const plan = JSON.parse(json);
    const time = Date.parse(snapshot);
    if (plan.version !== 1 || typeof snapshot !== 'string' || !Number.isFinite(time) ||
        new Date(time).toISOString() !== snapshot.replace(/Z$/, '.000Z') || plan.snapshot !== snapshot ||
        !plan.extent?.length || !plan.buildings?.length) {
        throw new Error('Кудрово: план не соответствует последнему снимку. Запустите node tools/kudrovo/convert.mjs');
    }
    if (!gunzipSync(gzip).equals(Buffer.from(json))) {
        throw new Error('Кудрово: gzip и JSON содержат разные планы. Запустите node tools/kudrovo/convert.mjs');
    }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const [json, gzip, raw] = await Promise.all([
        readFile(new URL('kudrovo-plan.json', assets)),
        readFile(new URL('kudrovo-plan.json.gz', assets)),
        readLatestSnapshot()
    ]);
    verifyPublishedPlan(json, gzip, raw.osm3s.timestamp_osm_base);
}
