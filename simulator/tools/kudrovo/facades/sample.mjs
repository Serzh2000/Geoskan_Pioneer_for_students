import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const seed = 'kudrovo-facades-2026-11-30';
function rank(id, salt) {
    let h = 2166136261;
    for (const c of seed + '/' + salt + '/' + id) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    return h >>> 0;
}
function inside([x, y], rings) {
    let hit = false;
    for (const ring of rings)
        for (let i = 1; i < ring.length; i++) {
            const [a, b] = ring[i - 1],
                [c, d] = ring[i];
            if (b > y !== d > y && x < a + ((c - a) * (y - b)) / (d - b)) hit = !hit;
        }
    return hit;
}

function schoolSiteFacade(b, t, centre, points, schoolSites, parts) {
    if (b.kind !== 'yes') return;
    if (t.amenity === 'school' || t['building:use'] === 'school') return 'default';
    // School sites can contain substations, sheds and other independent structures.
    if (['amenity', 'shop', 'office', 'power', 'man_made', 'industrial', 'leisure', 'sport', 'building:use'].some(k => t[k])) return;
    const multiStorey = (part) => part && (part.levels >= 2 || part.height >= 6);
    if (!multiStorey(b) && !b.sections?.some(s => multiStorey(parts.get(s.part)))) return;
    let twiceArea = 0;
    for (const ring of b.rings)
        for (let i = 1; i < ring.length; i++) {
            const [a, c] = ring[i-1], [x, y] = ring[i];
            twiceArea += a * y - x * c;
        }
    if (Math.abs(twiceArea) / 2 < 600) return;
    if (schoolSites.some(z => inside(centre, z.rings) &&
        points.filter(p => inside(p, z.rings)).length >= points.length * .9)) return 'site';
}

export function stock(plan, raw) {
    const tags = new Map(raw.elements.map((e) => [e.type[0] + e.id, e.tags || {}]));
    const zones = plan.zones.filter((z) => z.kind === 'residential' && z.name);
    const schoolSites = plan.zones.filter(z => z.kind === 'school');
    const parts = new Map(plan.parts.map(p => [p.id, p]));
    return plan.buildings.map((b) => {
        const t = tags.get(b.id) || {},
            points = b.rings.flat(),
            xs = points.map((p) => p[0]),
            ys = points.map((p) => p[1]);
        const w = Math.max(...xs) - Math.min(...xs),
            h = Math.max(...ys) - Math.min(...ys);
        const centre = [Math.min(...xs) + w / 2, Math.min(...ys) + h / 2];
        const residential =
            ['apartments', 'dormitory', 'residential', 'house'].includes(b.kind) ||
            (b.kind === 'yes' && Number(b.levels) >= 6 && !t.amenity && !t.office);
        const classroomSource = schoolSiteFacade(b, t, centre, points, schoolSites, parts);
        const zone =
            residential &&
            zones.find(
                (z) =>
                    inside(centre, z.rings) || points.filter((p) => inside(p, z.rings)).length > points.length / 2
            );
        return {
            id: b.id,
            kind: b.kind,
            name: b.name,
            street: t['addr:street'],
            number: t['addr:housenumber'],
            complex: zone?.name ?? t['building:name'] ?? null,
            residential,
            ...(classroomSource && { classroomSource }),
            levels: b.levels,
            centre,
            width: w,
            depth: h,
            shop: !!t.shop && t.shop !== 'no'
        };
    });
}
export function sample(rows) {
    const addresses = rows.filter((r) => r.residential && r.street && r.number);
    const choose = (pool, n, salt) =>
        pool
            .slice()
            .sort((a, b) => rank(a.id, salt) - rank(b.id, salt) || a.id.localeCompare(b.id))
            .slice(0, n);
    const picked = [...new Set(addresses.map((b) => b.complex).filter(Boolean))].sort().flatMap((z) =>
        choose(
            addresses.filter((b) => b.complex === z),
            3,
            z
        )
    );
    const extra = choose(
        addresses.filter((r) => !picked.includes(r)),
        18,
        'control'
    );
    return [
        ...picked.map((r) => ({ ...r, sample: 'complex' })),
        ...extra.map((r) => ({ ...r, sample: 'control' }))
    ];
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
    const json = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url)));
    const rows = stock(
        json('../../../public/assets/maps/kudrovo/kudrovo-plan.json'),
        json('../raw/kudrovo-osm-2026-11-29.json')
    );
    console.log(JSON.stringify(sample(rows), null, 2));
}
