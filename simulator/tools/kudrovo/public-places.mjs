import { inside, metres, project } from './geometry.mjs';

const words = text => new Set(text.split(' '));
const food = words('bar biergarten cafe fast_food food_court hookah_lounge ice_cream pub restaurant');
const services = words('bank bicycle_rental car_rental car_wash dentist fuel photo_booth veterinary');
const shopServices = words('beauty car_repair copyshop dry_cleaning glaziery hairdresser laundry massage pet_grooming rental shoe_repair tailor travel_agency');
const offices = words('estate_agent employment_agency financial insurance notary travel_agent');
const sports = words('fitness_centre fitness_station ice_rink pitch sports_centre sports_hall stadium swimming_pool track');
const culture = words('arts_centre cinema community_centre fountain library place_of_worship theatre');
const privateRetail = words('no vacant closed disused vacant_shop warehouse wholesale weapons guns hunting pyrotechnics military_surplus');
const notPublic = words('no private military restricted');

export function placeType(t) {
    if (notPublic.has(t.access) || t.disused === 'yes' || t.abandoned === 'yes') return;
    if (t.shop === 'outpost' || t.amenity === 'parcel_locker') return ['pickup', t.shop || t.amenity];
    if (food.has(t.amenity)) return ['food', t.amenity];
    if (t.amenity === 'pharmacy' || t.shop === 'chemist') return ['pharmacy', t.amenity || t.shop];
    if (shopServices.has(t.shop)) return ['services', t.shop];
    if (t.shop && !privateRetail.has(t.shop)) return ['retail', t.shop];
    if (t.amenity === 'post_office') return ['services', t.amenity];
    if (services.has(t.amenity)) return ['services', t.amenity];
    if (offices.has(t.office)) return ['services', t.office];
    if (t.craft && !['no', 'industrial', 'gunsmith'].includes(t.craft)) return ['services', t.craft];
    if (sports.has(t.leisure)) return ['sport', t.leisure];
    if (culture.has(t.amenity)) return ['culture', t.amenity];
    if (['museum', 'gallery', 'attraction', 'artwork'].includes(t.tourism)) return ['culture', t.tourism];
    if (['park', 'garden', 'nature_reserve'].includes(t.leisure)) return ['park', t.leisure];
    if (t.highway === 'bus_stop' || t.public_transport === 'platform') return ['transport', 'bus_stop'];
    if (['townhall', 'public_service'].includes(t.amenity)) return ['civic', t.amenity];
}

export function retailBrand(category, kind, t) {
    const name = (t.brand || t.name || '').trim().toLowerCase().replaceAll('ё', 'е');
    if (['supermarket', 'convenience'].includes(kind) && /^(пятерочка|pyat[ye]rochka|5ka)$/u.test(name)) return 'pyaterochka';
    if (!(category === 'pickup' || kind === 'post_office')) return;
    if (/^(ozon|озон)$/u.test(name)) return 'ozon';
    if (/^(wildberries|вайлдберриз|вб|wb)$/u.test(name)) return 'wildberries';
}

export const osmKey = e => e.type[0] + e.id;

export function covers(rings, [x, y]) {
    let contained = false;
    for (const ring of rings) for (let i = 1; i < ring.length; i++) {
        const [ax, ay] = ring[i - 1], [bx, by] = ring[i];
        if ((ay > y) !== (by > y) && x < ax + (bx - ax) * (y - ay) / (by - ay)) contained = !contained;
    }
    return contained;
}

function centre(rings) {
    const points = rings.flat();
    if (!points.length) return;
    return [0, 1].map(axis => {
        const values = points.map(p => p[axis]);
        return Math.round((Math.min(...values) + Math.max(...values)) * 5) / 10;
    });
}

// Directory entries establish the building only. An interior POI cannot identify an exterior window.
function reviewVenues(places, stores, areas, venues, counts) {
    const key = name => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    for (const venue of venues) {
        const building = areas.get(venue.building);
        const mall = places.find(p => p.osm === venue.building && p.kind === 'mall');
        if (!building || !mall) continue;
        const tenant = p => p.osm !== mall.osm && p.category !== 'transport' && covers(building.rings, p.point);
        const indoor = places.filter(tenant);
        places = places.filter(p => !tenant(p));
        stores = stores.filter(p => !tenant(p));
        const verified = new Set();
        for (const list of venue.lists) for (const name of list.names) {
            const id = key(name);
            if (verified.has(id)) continue;
            verified.add(id);
            const mapped = indoor.find(p => key(p.name) === id);
            places.push({ osm: mapped?.osm ?? 'operator:' + mall.osm + ':' + id, category: list.category ?? 'retail',
                kind: list.kind ?? mapped?.kind ?? 'shop', name, point: mall.point, venue: venue.name,
                street: mall.street, streetSource: mall.street && 'building', origin: 'operator', source: list.source });
        }
        counts.unconfirmedIndoor += indoor.filter(p => !verified.has(key(p.name))).length;
        counts.confirmedTenants += verified.size;
    }
    return { places, stores, counts };
}

export function collectPlaces(plan, raw, extra, review, mask) {
    // The local map has a newer full snapshot. Its tags win even when a business has closed.
    const elements = new Map(extra.elements.map(e => [osmKey(e), e]));
    for (const e of raw.elements) elements.set(osmKey(e), e);
    const areas = new Map([...plan.zones, ...plan.buildings].map(b => [b.id, b]));
    const addresses = plan.buildings.flatMap(b => {
        const street = elements.get(b.id)?.tags?.['addr:street'];
        if (!street) return [];
        const points = b.rings.flat(), xs = points.map(p => p[0]), ys = points.map(p => p[1]);
        return [{ street, rings: b.rings, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] }];
    });
    const refs = new Map(review.observations.filter(r => r.osm).map(r => [r.osm, r]));
    const places = [], stores = [];
    const counts = { outside: 0, unlocated: 0, unnamed: 0, closed: 0, aboveGroundFloor: 0,
        unconfirmedIndoor: 0, confirmedTenants: 0 };
    for (const [osm, e] of elements) {
        const t = e.tags ?? {}, type = placeType(t);
        if (!type) continue;
        const [category, kind] = type, brand = retailBrand(category, kind, t);
        const name = (t['name:ru'] || t.name || t.brand || '').trim().slice(0, 120);
        const ref = refs.get(osm);
        if (ref?.closed && ref.name === name) { counts.closed++; continue; }
        let point;
        const mapped = areas.get(osm);
        if (e.type === 'node') point = metres([project(e)])[0];
        else if (mapped) point = centre(mapped.rings);
        else if (e.center) point = metres([project(e.center)])[0];
        else if (e.geometry?.length) point = centre([metres(e.geometry.map(project))]);
        if (!point) { counts.unlocated++; continue; }
        if (!inside({ X: Math.round(point[0] * 10), Y: Math.round(point[1] * 10) }, mask)) { counts.outside++; continue; }
        const [x,y] = point;
        const enclosing = new Set(addresses.filter(a => x >= a.box[0] && y >= a.box[1] && x <= a.box[2] && y <= a.box[3] && covers(a.rings,point)).map(a => a.street));
        const givenStreet = ref?.street || t['addr:street'];
        const street = givenStreet || (enclosing.size === 1 ? [...enclosing][0] : undefined);
        const house = ref?.house || t['addr:housenumber'];
        const address = givenStreet && house ? givenStreet + ', ' + house : undefined;
        const place = { osm, category, kind, name: name || undefined, point, brand, street, address, origin: 'osm',
            streetSource: street && (givenStreet ? 'place' : 'building'),
            source: ref && !ref.closed ? ref.source : undefined };
        if (name) places.push(place); else counts.unnamed++;
        if (!['retail', 'pickup', 'food', 'pharmacy', 'services'].includes(category)) continue;
        if (t.location === 'underground' || (t.level && !t.level.split(';').some(l => l.trim() === '0'))) { counts.aboveGroundFloor++; continue; }
        if (!name && !['retail','food','pharmacy'].includes(category)) continue;
        stores.push({ ...place, building: mapped && t.building ? osm : undefined,
            placement: mapped && t.building ? 'address' : undefined });
    }
    for (const ref of review.observations.filter(r => r.operatorId)) {
        const building = areas.get(ref.building);
        if (!building) continue;
        const street = ref.street, address = street + ', ' + ref.house;
        // Refuse to attach a stale directory entry if the source address no longer matches the OSM building.
        const tags = elements.get(ref.building)?.tags;
        if (tags?.['addr:street'] !== street || tags?.['addr:housenumber'] !== ref.house) continue;
        if (places.some(p => p.brand === ref.brand && p.address === address)) continue;
        const point = centre(building.rings);
        const place = { osm: ref.operatorId, category: 'pickup', kind: 'outpost', name: ref.name,
            point, brand: ref.brand, street, address, streetSource: 'operator', origin: 'operator', source: ref.source };
        places.push(place);
        stores.push({ ...place, building: ref.building, placement: 'address' });
    }
    // A named area and a shop node explicitly inside it sometimes describe the same business.
    const namedNodes = places.filter(p => p.osm.startsWith('n'));
    const duplicateAreas = new Set(places.filter(p => {
        const area = areas.get(p.osm);
        return area && namedNodes.some(n => n.kind === p.kind && n.name === p.name && covers(area.rings, n.point));
    }).map(p => p.osm));
    return reviewVenues(places.filter(p => !duplicateAreas.has(p.osm)), stores.filter(p => !duplicateAreas.has(p.osm)),
        areas, review.venues ?? [], { ...counts, duplicateAreas: duplicateAreas.size });
}
