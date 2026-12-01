import { readFileSync } from 'node:fs';
import { collectPlaces } from './public-places.mjs';
import { resolveStorefronts } from './storefront-anchors.mjs';

const read = file => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));
const retail = read('./raw/kudrovo-public-places-2026-06-01.json');
const review = read('./place-sources.json');

export function applyPublicPlaces(plan, raw, mask) {
    // Future complete city queries replace the historical supplement, including deleted OSM objects.
    const complete = retail.keys.every(key => raw.pioneerQuery?.filters?.includes(key));
    const supplement = complete ? { timestamp: plan.snapshot, elements: [] } : retail;
    const { places, stores, counts } = collectPlaces(plan, raw, supplement, review, mask);
    plan.places = places;
    const mallBuildings = new Set(review.venues.map(v => v.building));
    plan.shops = resolveStorefronts(plan, stores).filter(s => !mallBuildings.has(s.building) || s.osm === s.building);
    plan.placeCoverage = { retailSnapshot: supplement.timestamp, mapSnapshot: plan.snapshot, ...counts,
        storefrontCandidates: stores.length, storefronts: plan.shops.length };
}
