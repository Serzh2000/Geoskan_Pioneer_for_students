import { distanceToBox, distanceToPath, insidePolygon, nearestOnPath, pointAtLength, polylineLength, seededRandom, type Point2 } from './geography.js';
import type { Cell } from './patterns.js';
import { ROAD_WIDTH } from './road-network.js';
import { residentialNeighbors } from './settlement-policy.js';
import { around, centrality, hierarchyBonus, majorRoads, placeBest, type SiteRequest } from './town-sites.js';
import { clamp, type Env, type Settlement } from './world-env.js';
import { parcelFits, parkedCarContour, type Parcel, type Parking } from './town-parcels.js';
import { polygonBounds, polygonsNear, quad } from './decal-geometry.js';
import type { WorldPath } from './world-plan.js';

/*
 * What a place consists of besides its houses: parks and squares, lanes through the blocks, the public buildings (fire and
 * police stations first, with an open forecourt on the road), and the check that a school or church really serves homes.
 */
const mid = (a: Point2, b: Point2): Point2 => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const distToHole = (s: Settlement, c: Cell) => s.hole ? distanceToBox({ x: c.cx, y: c.cy }, s.hole) : 1e9;
/**
 * Внутренний контур выпуклого квартала: каждая сторона сдвинута внутрь на `margin` метров (вершина - пересечение сдвинутых
 * сторон). Раньше углы просто тянулись к центру, и у вытянутого квартала дорожка ложилась на проезжую часть длинной улицы.
 */
function insetCell(c: Cell, margin: number): Point2[] {
    const pts = c.pts, n = pts.length, area = pts.reduce((sum, p, i) => sum + p.x * pts[(i + 1) % n].y - pts[(i + 1) % n].x * p.y, 0), sign = area > 0 ? 1 : -1;
    const lines = pts.map((a, i) => {
        const b = pts[(i + 1) % n], dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1, nx = -dy / l * sign, ny = dx / l * sign;
        return { p: { x: a.x + nx * margin, y: a.y + ny * margin }, d: { x: dx / l, y: dy / l } };
    });
    const out = lines.map((cur, i) => {
        const prev = lines[(i + n - 1) % n], den = prev.d.x * cur.d.y - prev.d.y * cur.d.x;
        if (Math.abs(den) < 1e-6) return cur.p;
        const t = ((cur.p.x - prev.p.x) * cur.d.y - (cur.p.y - prev.p.y) * cur.d.x) / den;
        return { x: prev.p.x + prev.d.x * t, y: prev.p.y + prev.d.y * t };
    });
    // Квартал уже двух отступов: контур вырождается - берём середину вместо вывернутого многоугольника.
    return out.every(q => insidePolygon(q, pts)) ? out : pts.map(q => ({ x: c.cx + (q.x - c.cx) * .3, y: c.cy + (q.y - c.cy) * .3 }));
}

export function planParks(env: Env, s: Settlement): void {
    if (s.kind === 'village' || s.kind === 'estate') return;
    const { ctx } = env, { book, random } = ctx, lesson = s.lessonCell;
    if (lesson) {
        ctx.district({ id: 'district-park-lesson', kind: 'park', x: lesson.cx, y: lesson.cy, width: Math.max(10, lesson.w - 8), depth: Math.max(10, lesson.d - 8), roadId: s.main });
        s.parks.push(lesson);
    }
    const cellCount = s.cells.length;
    const candidates = s.cells.filter(c => c !== lesson && c.area > 2200 && centrality(s, { x: c.cx, y: c.cy }) > .05 && distToHole(s, c) > 20);
    // Зелень - примерно каждый восьмой квартал (у города ещё парк урока и площадь): остальное застроено.
    const want = s.kind === 'city' ? Math.max(1, Math.min(3, Math.floor(cellCount * .13))) : cellCount >= 12 ? 2 : cellCount >= 6 ? 1 : 0;
    for (let i = candidates.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [candidates[i], candidates[j]] = [candidates[j], candidates[i]]; }
    const civicWant = s.kind === 'city' ? Math.min(4, Math.max(2, Math.floor(cellCount * .2))) : Math.max(1, Math.min(2, Math.floor(cellCount / 4)));
    s.civic = [...s.cells].filter(c => c !== lesson && c.pts.length === 4 && c.area > 2300 && centrality(s, { x: c.cx, y: c.cy }) > .12 && distToHole(s, c) > 12)
        .sort((p, q) => q.area - p.area + (random() - .5) * 500).slice(0, civicWant);
    const chosen: Cell[] = [];
    for (const c of candidates) {
        if (chosen.length >= want) break;
        if (chosen.some(o => Math.hypot(o.cx - c.cx, o.cy - c.cy) < 90) || s.civic.includes(c)) continue;
        chosen.push(c);
    }
    // The cell nearest the middle becomes the central square.
    const core = s.cells.filter(c => c !== lesson && !chosen.includes(c) && c.area > 1500).sort((p, q) => centrality(s, { x: q.cx, y: q.cy }) - centrality(s, { x: p.cx, y: p.cy }))[0];
    if (core && ((s.kind === 'city' && cellCount >= 9) || (cellCount >= 9 && random() < .6))) s.plazas.push(core);
    chosen.forEach((c, i) => {
        s.parks.push(c);
        // Отступ от осей улиц: полпроспекта (5 м), тротуар (до 2.4 м) и газон.
        const inner = insetCell(c, 9.5);
        ctx.district({ id: `district-park-${s.id}-${i}`, kind: 'park', x: c.cx, y: c.cy, width: Math.max(12, c.w - 8), depth: Math.max(12, c.d - 8), roadId: s.main });
        book.add({ id: `walk-park-${s.id}-${i}`, kind: 'footpath', width: 1.6, points: [...inner, inner[0]], label: 'Парковая дорожка' });
        if (inner.length >= 4) book.add({ id: `walk-park-${s.id}-${i}-cross`, kind: 'footpath', width: 1.6, points: [mid(inner[0], inner[1]), mid(inner[2], inner[3])], label: 'Парковая аллея' });
    });
    s.plazas.forEach((c, i) => {
        ctx.district({ id: `district-plaza-${s.id}-${i}`, kind: 'park', x: c.cx, y: c.cy, width: Math.max(12, c.w - 14), depth: Math.max(12, c.d - 14), roadId: s.main });
        const inner = insetCell(c, 10);
        book.add({ id: `walk-park-${s.id}-plaza${i}`, kind: 'footpath', width: 1.8, points: [...inner, inner[0]], label: 'Площадь' });
    });
}

/**
 * Каждый квартал застраивается одним типом домов: многоэтажки к центру, частные дома к окраине. Так высотка не встаёт
 * вплотную к коттеджу, а улица между разными кварталами - естественная граница.
 */
export function assignZones(env: Env, s: Settlement): void {
    if (s.kind === 'estate' || s.kind === 'village') return;
    const { random } = env.ctx;
    s.zones = new Map();
    for (const c of s.cells) {
        if (c === s.lessonCell || s.parks.includes(c) || s.plazas.includes(c)) continue;
        const cent = centrality(s, { x: c.cx, y: c.cy });
        const p = s.kind === 'city' ? clamp((cent - .05) * 2.2 + (c.ring === undefined ? .48 : .35), 0, .97) : s.style === 'urban' ? clamp((cent - .2) * 2 + .25, 0, .9) : clamp((cent - .45) * 2, 0, .6);
        s.zones.set(c, random() < p ? 'apartments' : 'houses');
    }
}

/** A lane through the middle of a big block doubles its frontage. */
export function planLanes(env: Env, s: Settlement): void {
    if (s.kind === 'estate') return;
    const { ctx } = env;
    if (env.isCity && s.kind === 'village' && !s.cells.length) planBackstreet(env, s);
    let n = 0;
    for (const c of s.cells) {
        if (s.parks.includes(c) || s.plazas.includes(c)) continue;
        const addLane = (points: Point2[]) => {
            const lane = ctx.book.add({ id: `${s.id}-lane-${n++}`, kind: 'road', hierarchy: 'lane', width: ROAD_WIDTH.lane, points, label: 'Переулок' });
            if (lane) { s.roads.push(lane.id); env.roadOwner.set(lane.id, s); }
        };
        if (s.kind === 'city' && c.ring !== undefined && c.ring > 0) {
            // A wide radial block gets a short spoke between its two ring streets.
            const count = c.pts.length / 2;
            const outer = c.pts.slice(count), inner = c.pts.slice(0, count);
            const width = Math.hypot(outer[0].x - outer[count - 1].x, outer[0].y - outer[count - 1].y);
            const arcMid = (arc: Point2[]) => count % 2 ? arc[(count - 1) / 2] : mid(arc[count / 2 - 1], arc[count / 2]);
            const a = arcMid(inner), b = arcMid(outer);
            if (c.area > 2650 && width > 68 && Math.hypot(b.x - a.x, b.y - a.y) > 34) addLane([a, b]);
            continue;
        }
        if (c.pts.length !== 4) continue;
        const [p0, p1, p2, p3] = c.pts, L0 = Math.hypot(p1.x - p0.x, p1.y - p0.y), L1 = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        // Квартал под школу или больницу не режется, если он не огромный: половины квартала больше 110 м хватает и им.
        if (s.civic?.includes(c) && Math.max(L0, L1) < 110) continue;
        // Многоэтажный квартал длиннее 105 м получает внутриквартальный проезд: дома встают и вдоль него, а между задними
        // фасадами двух рядов остаётся двор 15 м и больше (при 84 м было 3-6 м). Частный квартал режется с 54-62 м.
        const apartments = s.zones?.get(c) === 'apartments';
        if (Math.max(L0, L1) < (apartments ? 105 : s.kind === 'city' ? 54 : 62) || c.area < 2300) continue;
        addLane(L0 >= L1 ? [mid(p0, p1), mid(p3, p2)] : [mid(p1, p2), mid(p0, p3)]);
    }
}

/** A single-street village can use a rear lane on dry land to serve a second row of plots. */
function planBackstreet(env: Env, s: Settlement): void {
    const { ctx } = env, main = ctx.book.get(s.main);
    if (!main) return;
    const total = polylineLength(main.points), [start, end] = s.range ?? [0, total];
    if (end - start < 49) return;
    const from = pointAtLength(main.points, start + 7);
    const to = pointAtLength(main.points, end - 7);
    for (const side of [1, -1]) for (const depth of [42, 38, 32]) {
        const back = ({ p, tangent }: typeof from) => ({ x: p.x - tangent.y * depth * side, y: p.y + tangent.x * depth * side });
        const corners = [from.p, back(from), back(to), to.p];
        const points = corners.flatMap((p, i) => {
            if (i === 0 || i === corners.length - 1) return [p];
            const a = corners[i - 1], b = corners[i + 1];
            const ax = a.x - p.x, ay = a.y - p.y, bx = b.x - p.x, by = b.y - p.y;
            const legA = Math.hypot(ax, ay), legB = Math.hypot(bx, by);
            // Bevel the inside of an acute corner so a crooked main street
            // cannot turn the backstreet into a hairpin.
            if (ax * bx + ay * by <= Math.cos(80 * Math.PI / 180) * legA * legB) return [p];
            const cut = Math.min(8, legA / 4, legB / 4);
            const before = cut / legA, after = cut / legB;
            return [{ x: p.x + ax * before, y: p.y + ay * before }, { x: p.x + bx * after, y: p.y + by * after }];
        });
        const bounds = polygonBounds(points);
        if (ctx.taken.some(t => t !== s.box && bounds.x0 < t.x1 + 7 && bounds.x1 > t.x0 - 7 && bounds.y0 < t.y1 + 7 && bounds.y1 > t.y0 - 7)) continue;
        const lane = ctx.book.add({ id: `${s.id}-backstreet`, kind: 'road', hierarchy: 'lane', width: ROAD_WIDTH.lane, points, label: 'Задняя улица' });
        if (lane) { s.roads.push(lane.id); env.roadOwner.set(lane.id, s); return; }
    }
}

/** Courtyards and their parking are allocated before frontage, after the road geometry is fixed. */
export function planCourtyards(env: Env, s: Settlement): void {
    const { ctx, layout } = env, town = layout.town!;
    const roads = s.roads.map(id => ctx.book.get(id)).filter((road): road is WorldPath => road?.kind === 'road');
    const random = seededRandom(layout.seed ^ 0x4d3b21);
    let courtNumber = 0;
    for (const [cell, zone] of s.zones ?? []) {
        if (zone !== 'apartments' || s.civic?.includes(cell)) continue;
        const centre = { x: cell.cx, y: cell.cy };
        const frontages = cell.pts.map((a, i) => {
            const b = cell.pts[(i + 1) % cell.pts.length];
            return { a, b, length: Math.hypot(a.x - b.x, a.y - b.y) };
        }).sort((a, b) => b.length - a.length);
        const angle = Math.atan2(frontages[0].b.y - frontages[0].a.y, frontages[0].b.x - frontages[0].a.x);
        const candidates = [centre, ...frontages.map(({ a, b }) => mid(centre, mid(a, b)))];
        const court = candidates.map(p => quad(p, angle, 6, 4.5)).find(points => points.every(p => insidePolygon(p, cell.pts))
            && parcelFits(layout, points));
        if (!court) continue;
        town.parcels.push({ kind: 'court', points: court });
        const box = polygonBounds(court);
        ctx.district({ id: `district-court-${s.id}-${courtNumber++}`, kind: 'neighborhood', x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2,
            width: box.x1 - box.x0, depth: box.y1 - box.y0, roadId: s.main });
        if (town.parking.some(p => Math.hypot(p.centre.x - centre.x, p.centre.y - centre.y) < 50)) continue;
        const parking = findParking();
        if (parking) {
            town.parcels.push(parking.parcel);
            town.parking.push(parking);
        }

        function findParking(): Parking | undefined {
            for (const { a, b, length } of frontages) {
                if (length < 39) continue;
                const hit = ctx.book.nearestRoad(mid(a, b), roads);
                if (!hit || hit.distance > 3) continue;
                const road = hit.path;
                if (road.hierarchy === 'arterial') continue;
                const tx = (b.x - a.x) / length, ty = (b.y - a.y) / length;
                for (const side of [1, -1]) for (const shift of [0, -9, 9, -17, 17]) {
                    if (Math.abs(shift) + 11 > length / 2) continue;
                    const edge = nearestOnPath({ x: (a.x + b.x) / 2 + tx * shift, y: (a.y + b.y) / 2 + ty * shift }, road.points).point;
                    const nx = -ty * side, ny = tx * side, rotation = Math.atan2(ty, tx);
                    const along = (u: number, v: number): Point2 => ({ x: edge.x + tx * u + nx * v, y: edge.y + ty * u + ny * v });
                    const curb = road.width / 2, inner = curb + 5 + 5.5, start = curb - .65;
                    if ([-2, 0, 2].some(u => distanceToPath(along(u, start), road.points) > curb - .1)) continue;
                    const points = quad(along(0, (inner + start) / 2), rotation, 7.5, (inner - start) / 2);
                    if (!insidePolygon(along(0, inner), cell.pts) || !points.every(p => insidePolygon(p, cell.pts))) continue;
                    if (!parcelFits(layout, points, undefined, road.id, true)) continue;
                    const parcel: Parcel = { kind: 'parking', points };
                    const centre = along(0, inner - 2.5), bays: Point2[][] = [], cars: Parking['cars'] = [];
                    const makeCurb = (u: number, v: number, width: number, depth: number) => {
                        const point = along(u, v);
                        return { ...point, width, depth, points: quad(point, rotation, width / 2, depth / 2) };
                    };
                    const curbs = [makeCurb(0, inner - .025, 15, .05), ...[-7.475, 7.475].map(u => makeCurb(u, inner - 2.5, .05, 5))];
                    for (let k = 0; k < 6; k++) {
                        const spot = along(-6.25 + k * 2.5, inner - 2.5);
                        const bay = quad(spot, rotation, 1.25, 2.5);
                        bays.push(bay);
                        const kinds = ['hatchback', 'sedan', 'suv'] as const;
                        const kind = kinds[Math.floor(random() * kinds.length)];
                        const heading = rotation + (random() < .5 ? -1 : 1) * Math.PI / 2;
                        const car = { ...spot, kind, heading, id: town.parking.length * 6 + k };
                        const contour = parkedCarContour(car);
                        if ((k === 0 || random() < .58) && contour.every(p => insidePolygon(p, bay))
                            && !curbs.some(c => polygonsNear(c.points, contour, .005))) cars.push({ ...car, contour });
                    }
                    return { parcel, roadId: road.id, centre, angle: rotation, bays, cars, curbs,
                        apron: quad(along(0, (inner - 5 + start) / 2), rotation, 7.5, (inner - 5 - start) / 2) };
                }
            }
            return undefined;
        }
    }
}

/** Fire and police stations of the hub: on a main street, front toward the carriageway, forecourt kept open. */
export function placeServices(env: Env): void {
    const hubs = env.settlements.filter(s => s.hub);
    const stationScore = (type: 'fire-station' | 'police-station') => (st: Settlement, site: Parameters<ReturnType<typeof around>>[1]) => around(type === 'fire-station' ? .55 : .4)(st, site) + hierarchyBonus(site.road);
    for (const s of hubs) for (const type of ['fire-station', 'police-station'] as const) {
        const req: SiteRequest = { type, extra: 1.6, forecourt: true, roadsOf: st => majorRoads(env, st), score: stationScore(type) };
        if (!placeBest(env, s, req)) for (const other of env.settlements) if (other !== s && other.kind !== 'estate' && placeBest(env, other, { ...req, score: around(.45) })) break;
    }
}

export function planLandmarks(env: Env, s: Settlement): void {
    if (s.kind === 'estate') return;
    const { ctx } = env, { random } = ctx, profile = env.layout.profile;
    const place = (req: SiteRequest) => placeBest(env, s, { roadsOf: st => majorRoads(env, st), ...req });
    const centreOver = (limit: number, bonus = true) => (st: Settlement, site: Parameters<ReturnType<typeof around>>[1]) => centrality(st, site) > limit ? centrality(st, site) + (bonus ? hierarchyBonus(site.road) : 0) : null;
    // Ряд гаражей - у окраины, вдоль обычной улицы или проезда: граница района, а не витрина проспекта.
    const rimGarages = (st: Settlement, site: Parameters<ReturnType<typeof around>>[1]) => centrality(st, site) < .3 && site.road.hierarchy !== 'arterial' ? 1 - centrality(st, site) : null;
    const edgeOnAvenue = (st: Settlement, site: Parameters<ReturnType<typeof around>>[1]) => centrality(st, site) < .35 && (site.road.hierarchy === 'arterial' || site.road.hierarchy === 'collector') ? 1 - centrality(st, site) : null;
    if (s.kind === 'city') {
        place({ type: 'hospital', extra: 3, cells: true, score: (st, site) => around(.45)(st, site) + hierarchyBonus(site.road) });
        for (let i = 0; i < 2 + (random() < .5 ? 1 : 0); i++) place({ type: 'school', extra: 3, cells: true, score: around(.3) });
        place({ type: 'mall', extra: 3, samples: 3000, score: (st, site) => centrality(st, site) < .4 ? 1 + hierarchyBonus(site.road) - Math.abs(centrality(st, site) - .22) : null });
        place({ type: 'church', extra: 2, cells: true, score: around(.55) });
        // Офисы и кафе занимают места многоэтажек по улицам: их число по размеру города, а не столько, сколько влезет.
        const blocks = s.cells.length;
        for (let i = 0; i < clamp(Math.round(blocks / 5), 1, 4); i++) place({ type: 'office', extra: 2.5, cells: 'any', score: centreOver(.3) });
        for (let i = 0; i < clamp(Math.round(blocks / 4), 2, 6); i++) place({ type: 'restaurant', extra: 7, terrace: true, score: centreOver(.3) });
        for (let i = 0; i < 2; i++) place({ type: 'gas-station', extra: 1, score: edgeOnAvenue });
        place({ type: 'garages', extra: 1, score: rimGarages });
    } else if (s.kind !== 'village' || (s.hub && (profile === 'urban' || profile === 'mixed'))) {
        const big = s.a * s.b > 8000 * env.f * env.f, must = s.hub && (profile === 'urban' || profile === 'mixed');
        if (big || must || profile === 'urban') place({ type: 'school', extra: 3, cells: true, score: around(.35) });
        if (must || (big && random() < .4)) place({ type: 'hospital', extra: 3, cells: true, score: around(.4) });
        place({ type: 'church', extra: 2, cells: true, score: around(.55) });
        const cafes = 1 + Math.floor(random() * 3) + (profile === 'urban' ? 1 : 0);
        for (let i = 0; i < cafes; i++) place({ type: 'restaurant', extra: 7, terrace: true, score: centreOver(.3, false) });
        if (profile === 'urban') for (let i = 0; i < 2; i++) place({ type: 'office', extra: 2.5, score: centreOver(.12, false) });
        if (s.style === 'urban' || big) place({ type: 'garages', extra: 1, score: rimGarages });
        if (random() < .8) place({ type: 'gas-station', extra: 1, score: (st, site) => centrality(st, site) < .4 ? 1 - centrality(st, site) + hierarchyBonus(site.road) : null });
    } else if (random() < .6) {
        place({ type: 'church', extra: 2.5, score: around(.5, .5) });
    }
}

/** A school, hospital or church that ended up without homes around it is removed: skipping beats a church in a field. */
export function verifyCivic(env: Env): void {
    const { layout } = env;
    for (const type of ['school', 'hospital', 'church'] as const) {
        for (const prop of layout.objects.filter(p => p.type === type)) {
            if (residentialNeighbors(layout, prop) >= (type === 'church' ? 3 : 4)) continue;
            layout.objects.splice(layout.objects.indexOf(prop), 1);
            if (layout.town) {
                layout.town.fields = layout.town.fields.filter(f => f.parcel.owner !== prop);
                layout.town.parcels = layout.town.parcels.filter(p => p.owner !== prop);
            }
        }
    }
}
