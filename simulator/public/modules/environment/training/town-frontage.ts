import { ObjectIndex, insidePolygon, nearestOnPath, pointAtLength, polylineLength, type Point2 } from './geography.js';
import type { TrainingProp } from './layout.js';
import type { Cell } from './patterns.js';
import { MODEL_FOOTPRINTS, residentialNeighbors } from './settlement-policy.js';
import { BLOCK_SPECS, HOUSE_SPECS, blockHalfExtents, blockSize } from '../obstacles/buildings/city-specs.js';
import { centrality, lessonOrPark } from './town-sites.js';
import { dbg } from './world-context.js';
import { clamp, rank, type Env, type Settlement } from './world-env.js';
import type { WorldPath } from './world-plan.js';
import { parcelFits, stripBetween } from './town-parcels.js';
import { plotDepth, yardOf } from './yards.js';

/*
 * Houses along the streets: each one set back from the carriageway, its front (local -Y) turned to the street. Apartments
 * stand toward the middle of a place and houses toward its rim; an industrial estate gets warehouses instead.
 */
const R = { house: 4.6 } as const;

/**
 * Какой тип многоэтажки поставить: башни и современные дома ближе к центру, кирпичные и панельные к окраине. Соседний того же
 * типа выпадает реже (вес 0.6), но выпадает: два-три дома одной серии подряд - обычная застройка, а не клонирование.
 */
function pickBlock(c: number, last: number, random: () => number): number {
    const w = BLOCK_SPECS.map((s, i) => i === last ? (s.style === 'tower' ? 0 : .6) : s.style === 'tower' ? (c > .5 ? 2 * c : 0) : s.style === 'modern' ? .5 + c : s.style === 'brick' ? 1.2 * (1 - c) + .2 : s.style === 'stalin' ? .8 : 1);
    let roll = random() * w.reduce((a, b) => a + b, 0);
    for (let i = 0; i < w.length; i++) { roll -= w[i]; if (roll <= 0) return i; }
    return 0;
}

/**
 * Длинный корпус первым: в трети многоэтажных кварталов дом на 3-4 подъезда встаёт посередине самой длинной стороны квартала,
 * а уже потом улицы застраиваются вокруг него. Иначе длинный дом пробуется на случайном месте, не влезает и укорачивается,
 * и сверху город - россыпь мелких крыш.
 */
function anchors(env: Env, s: Settlement): void {
    if (!s.zones) return;
    const { ctx } = env, { book, random } = ctx;
    const roads = s.roads.map(id => book.get(id)).filter((r): r is WorldPath => !!r && r.kind === 'road');
    for (const [cell, zone] of s.zones) {
        if (zone !== 'apartments' || random() > .38) continue;
        let a = cell.pts[0], b = cell.pts[1], best = 0;
        for (let i = 0; i < cell.pts.length; i++) { const p = cell.pts[i], q = cell.pts[(i + 1) % cell.pts.length], l = Math.hypot(q.x - p.x, q.y - p.y); if (l > best) { best = l; a = p; b = q; } }
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, hit = book.nearestRoad(mid, roads);
        if (!hit || hit.distance > 3) continue;
        const d = { x: (b.x - a.x) / best, y: (b.y - a.y) / best };
        let n = { x: -d.y, y: d.x };
        if ((cell.cx - mid.x) * n.x + (cell.cy - mid.y) * n.y < 0) n = { x: -n.x, y: -n.y };
        const c = centrality(s, mid), pick = c > .45 && random() < .5 ? 2 : 0, spec = BLOCK_SPECS[pick];
        const walks = s.sidewalks.has(hit.path.id) ? 2.4 : 0;
        // Углы квартала оставляем домам поперечных улиц: по 22 м с каждого конца.
        for (let k = Math.min(spec.maxSections, Math.floor((best - 44) / spec.width)); k >= 2; k--) {
            const { hd } = blockHalfExtents(spec, k), off = hit.path.width / 2 + walks + .6 + hd + .5 + random();
            const prop: TrainingProp = { type: 'building', x: mid.x + n.x * off, y: mid.y + n.y * off, scale: 1, radius: blockSize(spec, k).radius, rotation: Math.atan2(-n.x, n.y),
                variant: pick, sections: k, floors: Math.round(clamp(spec.minFloors + (spec.maxFloors - spec.minFloors) * clamp(c * .8 + random() * .4, 0, 1), spec.minFloors, spec.maxFloors)), color: ctx.pick(spec.palette) };
            if (ctx.add(prop, .6)) { planEntrances(env, prop, hit.path); dbg('anchor:ok'); break; }
        }
    }
}

export function frontage(env: Env, s: Settlement): void {
    const { ctx } = env, { book, random } = ctx, dense = ctx.density;
    anchors(env, s);
    const order = s.roads.map(id => book.get(id)).filter((r): r is WorldPath => !!r && r.kind === 'road').sort((p, q) => rank(p) - rank(q));
    const urbanBias = s.kind === 'city' ? .25 : s.style === 'urban' ? .1 : -.05;
    for (const road of order) {
        const lane = road.hierarchy === 'lane', walks = s.sidewalks.has(road.id), total = polylineLength(road.points);
        const [s0, s1] = road.id === s.main && s.range ? s.range : [0, total];
        for (const side of [1, -1]) {
            let lastBlock = -1, lastHouse = -1, lastColor = -1, fails = 0;
            // Дом той же серии, что сосед, красится в другой цвет: два-три дома одной серии подряд - да, клоны - нет.
            const seriesColor = (palette: number[], variant: number) => {
                let color = ctx.pick(palette);
                if (variant === lastBlock && color === lastColor) color = palette[(palette.indexOf(color) + 1) % palette.length];
                return color;
            };
            let pos = s0 + 3 + random() * 4;
            while (pos < s1 - 3) {
                const { p, tangent } = pointAtLength(road.points, pos);
                const nrm = { x: -tangent.y * side, y: tangent.x * side };
                if (lessonOrPark(s, { x: p.x + nrm.x * 14, y: p.y + nrm.y * 14 })) { dbg('front:park'); pos += 6; continue; }
                if (s.kind !== 'village' && (p.x < s.box.x0 - 16 || p.x > s.box.x1 + 16 || p.y < s.box.y0 - 16 || p.y > s.box.y1 + 16)) { dbg('front:outside'); pos += 10; continue; }
                const c = centrality(s, p);
                // Beyond the built-up area a street thins out into gardens.
                const beyond = c <= 0 && s.kind !== 'village';
                // Квартал строится одним типом домов (assignZones): у многоэтажного квартала нет коттеджей, у частного - высоток.
                const zone = zoneAt(s, { x: p.x + nrm.x * 14, y: p.y + nrm.y * 14 });
                const pApartment = zone === 'apartments' ? .97 : zone === 'houses' || s.kind === 'village' ? 0
                    : s.kind === 'city' ? clamp((c - .1) * 2.4 + urbanBias + .3, 0, .97) : clamp((c - .25) * 1.9 + urbanBias + .45, 0, .97);
                const apartment = s.style !== 'industrial' && (!lane || zone === 'apartments' || (s.kind === 'city' && c > .3)) && random() < pApartment;
                const roll = random();
                const industrial: TrainingProp['type'] | null = s.style !== 'industrial' ? null : roll < .7 ? 'warehouse' : roll < .88 ? 'containers' : roll < .94 ? 'silo' : 'solar';
                const scale = industrial === 'warehouse' ? .72 : 1;
                const block = apartment ? pickBlock(c, lastBlock, random) : -1;
                const radius = industrial ? (MODEL_FOOTPRINTS[industrial] ?? 4) * scale : apartment ? BLOCK_SPECS[block].radius : R.house;
                const skip = apartment ? .02 : .02 + (1 - dense) * .1 + (beyond ? .2 : 0);
                if (random() < skip) { dbg('front:skip'); pos += radius * 2 + 1; continue; }
                const setback = apartment ? .5 + random() * 1.5 : 1.4 + random() * (s.kind === 'village' ? 4.5 : 2.8);
                // Участок не вместил выбранный дом: пробуем дом короче (меньше подъездов), потом типы поменьше, а не пропускаем участок.
                const attempts: Array<{ pick: number; sections: number }> = [];
                if (apartment) {
                    // Длина дома тянется к длинной: чаще всего полная серия, реже на один-два подъезда короче.
                    const spec = BLOCK_SPECS[block], max = lane ? 1 : Math.min(spec.maxSections, 3);
                    const want = Math.max(1, max - Math.floor(random() * random() * max));
                    for (let n = Math.min(spec.maxSections, want); n >= 1; n--) attempts.push({ pick: block, sections: n });
                    for (const i of BLOCK_SPECS.map((_, k) => k).filter(k => k !== block && BLOCK_SPECS[k].radius < spec.radius).sort((i, j) => BLOCK_SPECS[j].radius - BLOCK_SPECS[i].radius)) attempts.push({ pick: i, sections: 1 });
                    if (fails >= 1 && zone !== 'apartments') attempts.push({ pick: -1, sections: 0 });
                } else attempts.push({ pick: -1, sections: 0 });
                let placed: TrainingProp | null = null, along = 0;
                for (const { pick, sections } of attempts) {
                    const spec = pick >= 0 ? BLOCK_SPECS[pick] : null;
                    let prop: TrainingProp;
                    if (spec) {
                        // Многоэтажка - прямоугольник вдоль улицы: её левый торец на `pos`, фасад отступает от тротуара на глубину крыльца.
                        const { hw, hd } = blockHalfExtents(spec, sections), at = pos + hw;
                        if (at + hw > s1 - 2) continue;
                        const here = pointAtLength(road.points, at), n2 = { x: -here.tangent.y * side, y: here.tangent.x * side };
                        const off = road.width / 2 + (walks ? 2.4 : 0) + .6 + hd + setback;
                        prop = { type: 'building', x: here.p.x + n2.x * off, y: here.p.y + n2.y * off, scale, radius: blockSize(spec, sections).radius, rotation: Math.atan2(-n2.x, n2.y), variant: pick, sections,
                            floors: Math.round(clamp(spec.minFloors + (spec.maxFloors - spec.minFloors) * clamp(c * .8 + random() * .4 - .1, 0, 1), spec.minFloors, spec.maxFloors)), color: seriesColor(spec.palette, pick) };
                        along = 2 * hw;
                    } else {
                        const r = industrial ? radius : R.house, off = road.width / 2 + (walks ? 2.4 : 0) + .6 + r + setback;
                        prop = { type: industrial ?? 'house', x: p.x + nrm.x * off, y: p.y + nrm.y * off, scale, radius: r, rotation: Math.atan2(-nrm.x, nrm.y) };
                        along = 2 * r;
                        if (!industrial) {
                            // Частные дома: четыре формы и своя краска; соседний по улице не повторяет форму.
                            let variant = Math.floor(random() * HOUSE_SPECS.length); if (variant === lastHouse) variant = (variant + 1) % HOUSE_SPECS.length;
                            prop.variant = variant; prop.color = ctx.pick(HOUSE_SPECS[variant].palette);
                        }
                    }
                    if (prop.type === 'house' ? addHouse(env, prop) : ctx.add(prop, .6, industrial ? `district-${s.id}` : undefined)) {
                        if (prop.type === 'building') planEntrances(env, prop, road);
                        placed = prop;
                        break;
                    }
                }
                // Между подъездными домами разрыв 6-12 м (проезд во двор), между частными 2.5-6 м: участок 12-15 м по фасаду.
                if (placed) { fails = 0; if (placed.type === 'building') { lastBlock = placed.variant!; lastColor = placed.color ?? -1; } else if (!industrial) lastHouse = placed.variant!; dbg('front:ok'); pos += along + (placed.type === 'building' ? 6 + random() * 2 : industrial ? 1.5 + random() * 4 : 2.8 + random() * 1.4); }
                else { dbg('front:fail'); fails++; pos += 1.75; }
            }
        }
    }
}

function addHouse(env: Env, prop: TrainingProp): boolean {
    const { ctx, layout } = env;
    if (!ctx.fits(prop, .6)) return false;
    const full = plotDepth(prop);
    for (const depth of [full, full * .78, full * .6, full * .48, 7.5]) {
        const { poly } = yardOf(prop, 1, depth);
        if (!parcelFits(layout, poly) || !ctx.add(prop, .6)) continue;
        prop.plotDepth = depth;
        layout.town!.parcels.push({ kind: 'yard', points: poly, owner: prop });
        return true;
    }
    return false;
}

export function blockEntrancePoints(prop: TrainingProp): Point2[] {
    const spec = prop.type === 'building' && prop.variant !== undefined ? BLOCK_SPECS[prop.variant] : undefined;
    if (!spec) return [];
    const n = prop.sections ?? 1, front = blockHalfExtents(spec, n).hd + .12;
    const angle = prop.rotation ?? 0, c = Math.cos(angle), s = Math.sin(angle);
    return Array.from({ length: n }, (_, k) => {
        const u = (k + .5 - n / 2) * spec.width;
        return { x: prop.x + c * u + s * front, y: prop.y + s * u - c * front };
    });
}

function planEntrances(env: Env, prop: TrainingProp, road: WorldPath): void {
    const { ctx, layout } = env;
    const paths = layout.paths.filter(p => p.id === `walk-${road.id}-a` || p.id === `walk-${road.id}-b`);
    if (!paths.length) return;
    const angle = prop.rotation ?? 0, c = Math.cos(angle), s = Math.sin(angle);
    for (const [k, door] of blockEntrancePoints(prop).entries()) {
        for (const walk of paths) {
            const hit = nearestOnPath(door, walk.points);
            // Reuse a nearby pavement vertex instead of splitting off a
            // centimetre-long segment. Both routes still share the junction.
            const neighbour = [walk.points[hit.segment], walk.points[hit.segment + 1]]
                .find(p => Math.hypot(p.x - hit.point.x, p.y - hit.point.y) < .35);
            const end = { ...(neighbour ?? hit.point) };
            const distance = Math.hypot(end.x - door.x, end.y - door.y);
            const forward = (end.x - door.x) * s - (end.y - door.y) * c;
            if (distance < .4 || distance > 12 || forward < distance * .65) continue;
            const width = 1.1, points = stripBetween(door, end, width);
            if (!parcelFits(layout, points, prop, walk.id)) continue;
            const id = `entry-${layout.objects.length}-${k}`;
            if (!neighbour) walk.points.splice(hit.segment + 1, 0, { ...end });
            layout.paths.push({ id, kind: 'footpath', label: 'Дорожка к подъезду', width, points: [door, end] });
            ctx.addPath(id);
            layout.town!.parcels.push({ kind: 'approach', points, owner: prop, pathId: id, sidewalkId: walk.id });
            break;
        }
    }
}

/** Close the short stretches left between corners, long blocks and planned civic sites. */
export function fillFrontage(env: Env, s: Settlement): void {
    if (s.kind === 'estate') return;
    const { ctx } = env;
    const compact = BLOCK_SPECS.reduce((best, spec, i) => spec.radius < BLOCK_SPECS[best].radius ? i : best, 0);
    const spec = BLOCK_SPECS[compact], { hd } = blockHalfExtents(spec), { radius } = blockSize(spec, 1);
    const existing = new ObjectIndex(ctx.layout.objects.filter(p => p.type === 'building' || p.type === 'house'));
    for (const id of s.roads) {
        const road = ctx.book.get(id);
        if (!road || road.kind !== 'road') continue;
        const [start, end] = id === s.main && s.range ? s.range : [0, polylineLength(road.points)];
        const verge = road.width / 2 + (s.sidewalks.has(id) ? 2.4 : 0) + .6;
        for (const side of [1, -1]) for (let pos = start + 5; pos < end - 5; pos += 1.5) {
            const { p, tangent } = pointAtLength(road.points, pos), nx = -tangent.y * side, ny = tangent.x * side;
            const rotation = Math.atan2(-nx, ny);
            const at = (distance: number) => ({ x: p.x + nx * distance, y: p.y + ny * distance });
            const site = at(14), zone = zoneAt(s, site);
            if (lessonOrPark(s, site)) continue;
            const neighboring = (type: 'building' | 'house', reach: number) =>
                existing.some(site.x, site.y, reach, o => o.type === type && Math.hypot(o.x - site.x, o.y - site.y) < reach);
            if (zone === 'apartments' || (!zone && s.kind === 'city' && neighboring('building', 38))) {
                for (const setback of [.65, 2.5, 4.3, 6.2, 8]) {
                    const prop: TrainingProp = { type: 'building', ...at(verge + hd + setback), rotation, scale: 1, radius,
                        variant: compact, sections: 1, floors: spec.minFloors, color: spec.palette[Math.floor(pos / 2.5) % spec.palette.length] };
                    if (lessonOrPark(s, prop) || !ctx.add(prop, .6)) continue;
                    planEntrances(env, prop, road);
                    pos += spec.width + 4;
                    break;
                }
            } else {
                if (!zone && centrality(s, site) < .12 && !neighboring('house', 38)) continue;
                const variant = Math.floor(pos / 2.5) % HOUSE_SPECS.length;
                for (const setback of [1.4, .8, 2.4, 3.5, 5, 6.5, 8]) {
                    const prop: TrainingProp = { type: 'house', ...at(verge + R.house + setback), rotation, scale: 1, radius: R.house, variant,
                        color: HOUSE_SPECS[variant].palette[0] };
                    if (lessonOrPark(s, prop) || !addHouse(env, prop)) continue;
                    pos += 10;
                    break;
                }
            }
        }
    }
}

/** Тип застройки квартала, в котором лежит точка (undefined вне кварталов: улица-лента, окраина). */
function zoneAt(s: Settlement, p: Point2): 'apartments' | 'houses' | undefined {
    if (!s.zones) return undefined;
    for (const [cell, zone] of s.zones) if (insidePolygon(p, cell.pts)) return zone;
    return undefined;
}

function inflate(cell: Cell, margin: number): Point2[] {
    return cell.pts.map(p => { const d = Math.hypot(p.x - cell.cx, p.y - cell.cy) || 1; return { x: p.x + (p.x - cell.cx) / d * margin, y: p.y + (p.y - cell.cy) / d * margin }; });
}

/** Bus stops on the main streets, benches along park paths, tables and benches on the squares. */
export function finishTown(env: Env, s: Settlement): void {
    if (s.kind === 'estate') return;
    const { ctx, layout } = env, { book, random, range } = ctx;
    const roads = s.roads.map(id => book.get(id)!).filter(r => r && (r.hierarchy === 'arterial' || r.hierarchy === 'collector' || r.hierarchy === 'street') && !/-rib/.test(r.id) && polylineLength(r.points) > 50);
    let stops = 0;
    for (const road of roads) {
        const total = polylineLength(road.points), walks = s.sidewalks.has(road.id), ribbon = road.id === s.main && s.range;
        for (let pos = range(25, 55) + (ribbon ? s.range![0] : 0); pos < (ribbon ? s.range![1] : total) - 10 && stops < (s.kind === 'city' ? 10 : 3); pos += range(85, 130)) {
            // Павильон между домами: если место у тротуара занято, пробуем чуть дальше или ближе по улице и на другой стороне.
            const first = random() < .5 ? 1 : -1;
            for (const [shift, side] of [[0, first], [7, first], [-7, first], [0, -first], [14, first], [-14, first], [7, -first], [-7, -first]]) {
                const at = pos + shift; if (at < 5 || at > total - 5) continue;
                const { p, tangent } = pointAtLength(road.points, at);
                const nrm = { x: -tangent.y * side, y: tangent.x * side }, off = road.width / 2 + (walks ? 2.4 : 0) + .6 + 2.8 + .6;
                const stop: TrainingProp = { type: 'bus-stop', x: p.x + nrm.x * off, y: p.y + nrm.y * off, scale: 1, radius: 2.8, rotation: Math.atan2(-nrm.x, nrm.y) };
                if (residentialNeighbors(layout, stop, 90) < 2) break;
                if (ctx.add(stop, .6)) { stops++; break; }
            }
        }
    }
    for (const cell of s.parks) {
        const path = layout.paths.find(p => p.id.startsWith(`walk-park-${s.id}-`) && !p.id.includes('cross') && insidePolygon(p.points[0], inflate(cell, 2)));
        if (path) for (let pos = 8; pos < polylineLength(path.points); pos += range(13, 20)) for (const side of [1, -1]) {
            if (random() < .35) continue;
            const { p, tangent } = pointAtLength(path.points, pos), nrm = { x: -tangent.y * side, y: tangent.x * side };
            // 3 м от оси дорожки: зазор от её края 2.2 м, скамейка не на границе допуска.
            ctx.add({ type: 'bench', x: p.x + nrm.x * 3, y: p.y + nrm.y * 3, scale: 1, radius: 1.2, rotation: Math.atan2(nrm.x, -nrm.y) }, .6);
        }
    }
    for (const cell of s.plazas) for (let n = 0, tries = 0; n < 6 && tries < 80; tries++) {
        const p = { x: cell.cx + (random() - .5) * cell.w * .6, y: cell.cy + (random() - .5) * cell.d * .6 };
        if (insidePolygon(p, cell.pts) && ctx.add({ type: n % 2 ? 'cafe-table' : 'bench', x: p.x, y: p.y, scale: 1, radius: n % 2 ? 2.41 : 1.2, rotation: random() * Math.PI }, .8)) n++;
    }
}
