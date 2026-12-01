import { readFileSync } from 'node:fs';
import { stock } from './sample.mjs';

const read = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url)));
const styles = read('./styles.json');
const references = read('./references.json');
const catalog = new Map(styles.map((s) => [s.id, s]));
const normalize = (s) =>
    (s || '')
        .toLowerCase()
        .replace(/ё/g, 'е')
        .replace(/[«»!"\s-]/g, '')
        .replace(/^(жк|квартал|апартотель)/, '')
        .replace(/\(.*?\)/g, '');
const estates = new Map(styles.flatMap((s) => s.aliases.map((name) => [normalize(name), s.id])));
const verified = new Map(references.exact.map((r) => [r.id, r.style]));
const photographed = new Set(references.exact.filter((r) => r.evidence === 'photo').map((r) => r.id));
function typology(b) {
    if (b.id === 'w627600527') return 'chapel';
    if (b.kind === 'church') return 'john';
    if (b.name?.includes('Пожарная часть')) return 'fire';
    if (b.name?.includes('Поликлиника') || b.name === 'ФАП') return 'health';
    if (b.name?.includes('Горздрав')) return 'pharmacy';
    if (b.kind === 'school') return Number(b.id.slice(1)) % 2 ? 'classroom' : 'classroom-blue';
    if (b.kind === 'kindergarten') return Number(b.id.slice(1)) % 2 ? 'nursery' : 'nursery-light';
    if (b.kind === 'college') return 'college';
    if (b.kind === 'office' || b.kind === 'public' || b.name?.includes('продаж')) return 'business';
    if (['retail', 'commercial', 'kiosk', 'store', 'supermarket', 'pavilion'].includes(b.kind)) return 'retail';
    if (b.residential) return 'housing';
    if (['garages', 'garage', 'industrial', 'parking'].includes(b.kind)) return 'warehouse';
    return 'utility';
}
function crosses(a, b, c, d) {
    const side = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}
export function assignFacades(plan, raw) {
    const rows = stock(plan, raw);
    const assignments = rows.map((b) => {
        if (verified.has(b.id))
            return {
                style: verified.get(b.id),
                source: photographed.has(b.id) ? 'photo' : 'default'
            };
        if (b.classroomSource) return { style: 'classroom', source: b.classroomSource };
        const id = estates.get(normalize(b.complex));
        return id ? { style: id, source: 'complex' } : { style: typology(b), source: 'default' };
    });
    const anchors = rows
        .map((b, i) => ({ ...b, ...assignments[i] }))
        .filter((b) => b.residential && ['complex', 'photo'].includes(b.source));
    const barriers = [
        ...plan.roads.filter((r) => ['primary', 'secondary', 'tertiary', 'trunk', 'motorway'].includes(r.kind)),
        ...plan.water
    ]
        .flatMap((f) => f.lines ?? f.rings ?? [])
        .flatMap((line) => line.slice(1).map((p, i) => [line[i], p]));
    rows.forEach((b, i) => {
        const result = assignments[i];
        if (b.residential && result.source === 'default' && b.levels) {
            const ratio = b.width * b.depth;
            const candidates = anchors
                .filter(
                    (c) =>
                        c.levels &&
                        Math.abs(c.levels - b.levels) <= 3 &&
                        c.width * c.depth > ratio * 0.55 &&
                        c.width * c.depth < ratio * 1.8
                )
                .map((c) => ({
                    c,
                    d: Math.hypot(c.centre[0] - b.centre[0], c.centre[1] - b.centre[1])
                }))
                .filter((o) => o.d <= 160)
                .sort((x, y) => x.d - y.d || x.c.id.localeCompare(y.c.id));
            const near = candidates.find(({ c }) => !barriers.some(([p, q]) => crosses(b.centre, c.centre, p, q)));
            if (near) {
                result.style = near.c.style;
                result.source = 'neighbour';
            }
        }
        if (!catalog.has(result.style)) throw Error('Unknown facade ' + result.style);
        Object.assign(plan.buildings[i], {
            style: result.style,
            styleFrom: result.source
        });
        if (b.shop) plan.buildings[i].shop = true;
    });
    plan.facadeStyles = styles.map(({ aliases: _aliases, ...s }) => s);
}
