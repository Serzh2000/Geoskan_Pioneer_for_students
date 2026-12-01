import { readFileSync } from 'node:fs';
import { covers } from './public-places.mjs';

const plan = JSON.parse(readFileSync(new URL('../../public/assets/maps/kudrovo/kudrovo-plan.json', import.meta.url), 'utf8'));
const sorted = map => Object.fromEntries([...map].sort((a,b) => b[1] - a[1] || a[0].localeCompare(b[0],'ru')));
function counts(records, key) {
    const result = new Map();
    for (const item of records) {
        const value = key(item) ?? '(не указано)';
        result.set(value, (result.get(value) ?? 0) + 1);
    }
    return sorted(result);
}
const signed = new Set(plan.shops.map(s => s.osm));
const overlapping = '(пересечение нескольких контуров)';
const districts = plan.zones.filter(z => z.name && z.kind === 'residential');
const neighborhoods = counts(plan.places,p => {
    const found = [...new Set(districts.filter(z => covers(z.rings,p.point)).map(z => z.name))];
    return found.length === 1 ? found[0] : found.length ? overlapping : undefined;
});
const institutions = ['school', 'kindergarten', 'hospital', 'college', 'university'];
const polygons = new Map([...plan.buildings, ...plan.zones].filter(p => institutions.includes(p.kind)).map(p => [p.id,p]));
console.log(JSON.stringify({
    coverage: plan.placeCoverage,
    namedPoints: plan.places.length, namedWithFacade: plan.places.filter(p => signed.has(p.osm)).length,
    byCategory: counts(plan.places,p => p.category),
    facadesByCategory: counts(plan.shops,p => p.category),
    byStreet: counts(plan.places,p => p.street),
    streetEvidence: counts(plan.places,p => p.streetSource),
    byMappedResidentialArea: neighborhoods, existingInstitutionPolygons: counts([...polygons.values()],p => p.kind),
    namedBrands: counts(plan.places.filter(p => p.brand),p => p.brand),
    brandsOnFacades: counts(plan.shops.filter(p => p.brand),p => p.brand),
},null,2));
