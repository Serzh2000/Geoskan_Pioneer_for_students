import type { Plan } from './plan.js';
import type { XY } from './spatial.js';

export type AtlasPlace = { name: string; label: string; detail: string; point: XY; colour: string; zoom: number; keywords: string };
const themes: Record<string, [string, string, number]> = {
    retail: ['Магазин', '#714124', 7], pickup: ['Пункт выдачи', '#603d78', 7], food: ['Кафе и рестораны', '#934827', 7],
    pharmacy: ['Аптека', '#216354', 7], services: ['Услуги', '#59524c', 8], sport: ['Спорт', '#285b58', 5],
    culture: ['Культура', '#664c6d', 4], park: ['Парк', '#376245', 2], transport: ['Транспорт', '#305c79', 6],
    civic: ['Общественное место', '#3d5573', 5], school: ['Школа', '#735133', 4],
    kindergarten: ['Детский сад', '#735133', 5], hospital: ['Медицина', '#256052', 5],
};
const normal = (text: string) => text.toLocaleLowerCase('ru').replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function atlasPlaces(plan: Plan): AtlasPlace[] {
    const items: AtlasPlace[] = [], seen = new Set<string>();
    function add(id: string, name: string, category: string, point: XY, detail?: string, brand?: string, venue?: string) {
        if (seen.has(id)) return;
        const [type, colour, zoom] = themes[category] ?? themes.civic;
        const extra = brand === 'wildberries' ? ' вб wb вайлдберриз' : brand === 'ozon' ? ' озон' : '';
        const display = name.length > 49 ? name.slice(0, 46).trimEnd() + '…' : name;
        items.push({ name, label: display, colour, zoom: venue ? Infinity : zoom, point, detail: venue ? 'В ТЦ «' + venue + '»' : detail || type,
            keywords: normal([name, detail, venue, type, brand, extra].join(' ')) });
        seen.add(id);
    }
    for (const p of plan.places ?? []) {
        // Tenants with building-level provenance are searchable individually. Only the
        // shopping centre itself labels its footprint until a visitor selects a business.
        add(p.osm, p.name, p.category, p.point, p.address || p.street, p.brand, p.venue);
    }
    for (const area of [...plan.zones, ...plan.buildings]) {
        if (!area.name || !(area.kind in themes) || seen.has(area.id)) continue;
        // Existing institution/park polygons are labelled at their footprint, including in older offline plans.
        const ring = area.rings[0];
        if (!ring?.length) continue;
        const centre = ring.reduce<XY>((p, q) => [p[0] + q[0] / ring.length, p[1] + q[1] / ring.length], [0, 0]);
        if (!items.some(p => p.name === area.name && Math.hypot(p.point[0] - centre[0], p.point[1] - centre[1]) < 100))
            add(area.id, area.name, area.kind, centre);
    }
    return items.sort((a, b) => a.zoom - b.zoom || a.name.localeCompare(b.name, 'ru'));
}

export function findPlaces(places: AtlasPlace[], query: string) {
    const terms = normal(query).split(' ').filter(Boolean);
    if (!terms.length) return [];
    return places.filter(p => terms.every(t => p.keywords.includes(t)))
        .sort((a,b) => Number(normal(b.name).startsWith(terms[0])) - Number(normal(a.name).startsWith(terms[0])));
}
