import { ObjectIndex, WaterProbe, distanceToPath, type Box, type Point2 } from './geography.js';
import type { TrainingLayout } from './layout.js';
import { LESSON_BOX, RAIL_WIDTH, ROAD_WIDTH, type RoadSpec } from './road-network.js';
import { assignZones, planCourtyards, planLandmarks, planLanes, planParks, placeServices, verifyCivic } from './town-plan.js';
import { fillFrontage, finishTown, frontage } from './town-frontage.js';
import { createContext, hashString, seededRandom } from './world-context.js';
import { clamp, rank, type Env, type Settlement, type Skeleton } from './world-env.js';
import { planExtras, planPower } from './world-extras.js';
import { addOverpass, addPromenade, addSidewalks, closeDeadEnds, finishTurnarounds, planTurnarounds } from './world-network.js';
import { createPlacers } from './world-places.js';
import type { WaterBody } from './world-plan.js';
import { LESSON_HALF_WIDTH } from './lesson-reserve.js';
import { polygonBounds } from './decal-geometry.js';
import { forgetParcelGrid, forgetPlacementBounds } from './town-parcels.js';


/*
 * The procedural world. One pipeline for every inhabited profile:
 *   geography (river, lake, ponds)  ->  railway and station  ->  highway and trunk roads  ->  settlements (street patterns)
 *   ->  industry / farm / airfield plans  ->  one connected road network with junctions and bridges
 *   ->  power line  ->  public buildings with a forecourt on the road  ->  housing along the streets  ->  parks, stops, trees.
 * Pure and seeded; every prop goes through Ctx.fits, which enforces the layout contract (corridor, start radius, bounds,
 * water, path clearance, pairwise spacing). The pieces live in world-places (where towns go), world-network (road finishing),
 * town-plan / town-sites / town-frontage (what a town consists of) and world-extras (industry, farms, airfield, power, woods).
 */
export function buildWorld(layout: TrainingLayout, density: number): TrainingLayout {
    const { size, profile } = layout, half = size / 2, isCity = profile === 'city' && size >= 240;
    layout.town = { parcels: [], parking: [], fields: [] };
    const random = seededRandom((layout.seed ^ hashString(profile)) >>> 0);
    const phase = random() * Math.PI * 2;
    const m: 1 | -1 = random() < .5 ? -1 : 1;
    layout.mirror = m;
    // Вторая ось разнообразия: весь мир строится как обычно и отражается по Y, кроме урока (старт, коридор, маркеры на +Y).
    // Поэтому строим с отражённой полосой урока, а в конце отражаем всё обратно: урок возвращается на место, мир - нет.
    const flip: 1 | -1 = random() < .5 ? -1 : 1;
    if (flip < 0) { layout.flip = -1; flipWorldY(layout); }
    const lesson = flip < 0 ? { x0: LESSON_BOX.x0, x1: LESSON_BOX.x1, y0: -LESSON_BOX.y1, y1: -LESSON_BOX.y0 } : LESSON_BOX;

    // ------------------------------------------------------------------ geography
    const riverBase = size * (isCity ? .34 + random() * .04 : .335 + random() * .065), meander = size * (.025 + random() * .035), wave = 3 + random() * 2.4;
    const lean = (random() - .5) * size * .07;
    const river = Array.from({ length: 33 }, (_, i) => ({ x: -m * (riverBase + Math.sin(i / wave + phase) * meander + lean * (i / 16 - 1)), y: -half + i * size / 32 }));
    const riverWidth = size * (.03 + random() * .014);
    layout.water.push({ id: 'river', kind: 'river', width: riverWidth, points: river });
    const lakeX = -m * size * (.2 + random() * .07), lakeY = -size * (isCity ? .37 + random() * .05 : .2 + random() * .12);
    const lakeRx = size * (.075 + random() * .04), lakeRy = size * (.05 + random() * .03), tilt = (random() - .5) * 1.2, lakeFreq = 2 + Math.floor(random() * 3);
    const blob = (cx: number, cy: number, rx: number, ry: number, rot: number, freq: number): Point2[] => Array.from({ length: 48 }, (_, i) => {
        const a = i / 48 * Math.PI * 2, ripple = 1 + .1 * Math.sin(a * freq + phase) + .07 * Math.cos(a * 7 - phase);
        const ex = Math.cos(a) * rx * ripple, ey = Math.sin(a) * ry * ripple;
        return { x: cx + ex * Math.cos(rot) - ey * Math.sin(rot), y: cy + ex * Math.sin(rot) + ey * Math.cos(rot) };
    });
    // Озеро не касается реки: иначе на стыке угловатый берег и обрезанный песок. Отодвигаем его к середине карты, но не на коридор урока.
    // Упёрлось в коридор - озеро становится меньше.
    let lakeAt = lakeX, rx = lakeRx, ry = lakeRy, lake = blob(lakeAt, lakeY, rx, ry, tilt, lakeFreq);
    for (let k = 0; k < 24 && Math.min(...lake.map(p => distanceToPath(p, river))) < riverWidth / 2 + 18; k++) {
        const next = blob(lakeAt + m * 8, lakeY, rx, ry, tilt, lakeFreq);
        if (Math.min(...next.map(p => Math.abs(p.x))) < 34) { rx *= .88; ry *= .88; lake = blob(lakeAt, lakeY, rx, ry, tilt, lakeFreq); continue; }
        lakeAt += m * 8; lake = next;
    }
    layout.water.push({ id: 'lake', kind: 'lake', width: 0, points: lake });
    // A pond on the dry side now and then: a second water body changes where the towns can stand.
    if (size >= 400 && random() < .45) {
        const px = m * size * (.18 + random() * .22), py = -size * (isCity ? .38 : .08 + random() * .3);
        const pond: WaterBody = { id: 'pond', kind: 'lake', width: 0, points: blob(px, py, size * (.03 + random() * .02), size * (.025 + random() * .02), random() * 3, 3) };
        layout.water.push(pond);
    }
    const probe = new WaterProbe(layout.water, size);
    const ctx = createContext(layout, density, m, probe, random, lesson);
    const { book } = ctx;

    // ------------------------------------------------------------------ land that is already spoken for
    // Железная дорога и вокзал: их место задаёт сид (раньше на каждой карте одни и те же y = 0.39 и x = 0.22 размера).
    ctx.railY = size * (.37 + random() * .04); ctx.stationX = m * size * (.16 + random() * .11);
    const railY = ctx.railY, xs = ctx.stationX, stationY = railY - size * .05;
    // The lesson strip, and the whole flight corridor (|x| < 14 at every y): no settlement, farm or yard is laid across it.
    ctx.taken.push({ x0: lesson.x0 - 8, x1: lesson.x1 + 8, y0: lesson.y0 - 8, y1: lesson.y1 + 8 }, { x0: -LESSON_HALF_WIDTH, x1: LESSON_HALF_WIDTH, y0: -half, y1: half });
    if (ctx.hasRail) ctx.taken.push({ x0: xs - 26, x1: xs + 26, y0: railY - size * .135, y1: railY - size * .03 }, { x0: -half, x1: half, y0: railY - 16, y1: half });
    const settlements: Settlement[] = [], roadOwner = new Map<string, Settlement>();
    const env: Env = {
        ctx, layout, size, half, f: size / 600, isCity, settlements, roadOwner,
        touches: (b: Box, margin = 16) => ctx.taken.some(t => b.x0 < t.x1 + margin && b.x1 > t.x0 - margin && b.y0 < t.y1 + margin && b.y1 > t.y0 - margin),
        dry: (b: Box, margin = 10) => {
            for (let x = b.x0 - margin; x <= b.x1 + margin + 8; x += 14) for (let y = b.y0 - margin; y <= b.y1 + margin + 8; y += 14) if (probe.distance({ x, y }, margin) < margin) return false;
            return true;
        },
        adopt: (s: Settlement, specs: RoadSpec[]) => {
            let n = 0;
            for (const spec of specs) { const road = book.add(spec); if (road) { s.roads.push(road.id); roadOwner.set(road.id, s); n++; } }
            return n;
        }
    };

    // ------------------------------------------------------------------ railway and station
    let stationRoadFrom: Point2 | null = null;
    if (ctx.hasRail) {
        book.add({ id: 'rail-main', kind: 'rail', width: RAIL_WIDTH, points: [{ x: -size * .48, y: railY }, { x: 0, y: railY }, { x: size * .48, y: railY }], label: 'Железнодорожная магистраль', bridge: true });
        book.add({ id: 'rail-siding', kind: 'rail', width: RAIL_WIDTH, points: [{ x: m * size * .1, y: railY }, { x: m * size * .17, y: railY + size * .04 }, { x: m * size * .37, y: railY + size * .04 }, { x: m * size * .44, y: railY }], label: 'Станционный путь', bridge: true });
        stationRoadFrom = { x: xs, y: railY - size * .1 };
    }
    const power = planPower(ctx);

    // ------------------------------------------------------------------ highway ("avenue"), city, towns, trunk roads
    const highwayLow = size * .185, highwayHigh = isCity ? size * .2 : size * (profile === 'industrial' ? .225 : .25);
    const avenueY = highwayLow + random() * (highwayHigh - highwayLow);
    const heights = [-.485, -.3, -.15, 0, .15, .3, .485].map((_, i) => isCity ? 0 : (random() - .5) * size * .05 * (i === 3 ? .3 : 1));
    const highwayPoints = [-.485, -.3, -.15, 0, .15, .3, .485].map((k, i) => ({ x: size * k, y: clamp(avenueY + heights[i], highwayLow, highwayHigh + size * .02) }));
    const sk: Skeleton = { avenueY, highwayPoints, riverBase, riverWidth, meander, lean, river, xs, heightAt: x => {
        for (let i = 1; i < highwayPoints.length; i++) if (x <= highwayPoints[i].x) return highwayPoints[i - 1].y + (highwayPoints[i].y - highwayPoints[i - 1].y) * (x - highwayPoints[i - 1].x) / (highwayPoints[i].x - highwayPoints[i - 1].x);
        return highwayPoints[highwayPoints.length - 1].y;
    } };
    const places = createPlacers(env, sk);
    if (isCity) places.buildCity();
    places.placeHighway();
    // The industrial zone along the railway is claimed before the towns, which then take what is left.
    const extras = planExtras(ctx, { settlements, avenueY: () => sk.heightAt(0), heightAt: sk.heightAt, citySettlement: places.city(), trunks: places.trunks }, power);
    places.placeTowns();
    const citySettlement = places.city();

    for (const s of settlements) {
        ctx.district({ id: `district-${s.id}`, kind: s.kind === 'city' ? 'center' : s.kind === 'town' ? 'suburb' : s.kind === 'estate' ? 'industry' : 'village', x: (s.box.x0 + s.box.x1) / 2, y: (s.box.y0 + s.box.y1) / 2, width: s.box.x1 - s.box.x0 + 28, depth: s.box.y1 - s.box.y0 + 28, roadId: s.main });
        if (s.kind === 'city' || s.kind === 'town') ctx.district({ id: `district-${s.id}-core`, kind: 'center', x: s.c.x, y: s.c.y, width: s.a * .8, depth: s.b * .8, roadId: s.main });
    }

    // ------------------------------------------------------------------ the road network becomes one network
    for (const s of settlements) { planParks(env, s); assignZones(env, s); planLanes(env, s); }
    for (const s of settlements) addSidewalks(env, s);
    book.connectAll('avenue');
    if (stationRoadFrom) {
        // Station approach: the shortest road from the station front to the network, then a footpath to the platform.
        const hit = book.nearestRoad(stationRoadFrom, layout.paths.filter(p => p.kind === 'road'));
        if (hit && hit.distance > 1) book.add({ id: 'station-road', kind: 'road', hierarchy: 'link', width: ROAD_WIDTH.link, points: [{ ...stationRoadFrom }, hit.point], label: 'Подъезд к станции' });
        book.add({ id: 'station-walk', kind: 'footpath', width: 1.8, points: [{ ...stationRoadFrom }, { x: xs, y: stationY - 3.5 }], label: 'Переход к вокзалу' });
    }
    closeDeadEnds(env);
    book.stitch();
    book.connectAll('avenue');
    extras.late();
    book.stitch();
    layout.paths.sort((p, q) => rank(p) - rank(q));
    book.bridges();
    if (isCity && ctx.hasRail) addOverpass(env, sk, citySettlement);
    addPromenade(env, sk);
    ctx.rebuildPaths();
    planTurnarounds(env);
    if (ctx.hasRail) ctx.add({ type: 'station', x: xs, y: stationY, scale: .85, radius: 6.4, rotation: 0 }, .5);
    extras.powerLine();
    for (const s of settlements) planCourtyards(env, s);

    // ------------------------------------------------------------------ public buildings, housing, and the rest
    const weight = (k: Settlement['kind']) => k === 'city' ? 3 : k === 'town' ? 2 : k === 'village' ? 1 : 0;
    const hubs = [...settlements].sort((x, y) => weight(y.kind) * 1e4 + y.a * y.b - (weight(x.kind) * 1e4 + x.a * x.b));
    if (hubs[0]) hubs[0].hub = true;
    placeServices(env);
    for (const s of settlements) planLandmarks(env, s);
    extras.build();
    for (const s of settlements) frontage(env, s);
    if (isCity || density >= .5) for (const s of settlements) fillFrontage(env, s);
    for (const s of settlements) finishTown(env, s);
    verifyCivic(env);
    ctx.index = new ObjectIndex(layout.objects);
    // Запас в одну ячейку рельефа: сетка не должна приподнимать края участков и площадок.
    for (const [i, parcel] of layout.town.parcels.entries()) {
        if (parcel.kind === 'approach' || parcel.kind === 'court') continue;
        const { x0, x1, y0, y1 } = polygonBounds(parcel.points);
        const centre = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
        const road = book.nearestRoad(centre);
        if (road) layout.districts.push({ id: `town-plot-${i}`, kind: 'plot', ...centre,
            width: x1 - x0 + 8, depth: y1 - y0 + 8, roadId: road.path.id });
    }
    // Под постройкой, что выступает за рамку своего района (дом на краю посёлка), - свой выровненный участок: рельеф под ним
    // ровный (trainingHeightAt), и дом не встаёт на склон холма. Рамку района не раздуваем: в неё попало бы пустое поле.
    const plots: typeof layout.districts = [];
    for (const d of layout.districts) {
        if (d.kind === 'park' || d.kind === 'neighborhood') continue;
        for (const o of layout.objects) if (o.districtId === d.id && o.type !== 'tree' && o.radius > 0
            && (Math.abs(o.x - d.x) + o.radius > d.width / 2 || Math.abs(o.y - d.y) + o.radius > d.depth / 2)) {
            plots.push({ id: `${d.id}-plot-${plots.length}`, kind: 'plot', x: o.x, y: o.y, width: 2 * o.radius + 6, depth: 2 * o.radius + 6, roadId: d.roadId });
        }
    }
    layout.districts.push(...plots);
    layout.landforms.push(...extras.landforms());
    extras.vegetation(settlements);
    finishTurnarounds(env);
    // Чистки сети (сшивка, обрезка у рельсов) могут оставить от короткого подъезда одну точку: такой «дороги» нет.
    for (let i = layout.paths.length - 1; i >= 0; i--) if (layout.paths[i].points.length < 2) layout.paths.splice(i, 1);
    if (layout.turnarounds) layout.turnarounds = layout.turnarounds.filter(t => layout.paths.some(p => p.id === t.roadId));
    if (flip < 0) flipWorldY(layout);
    return layout;
}

/** Отражение всей карты по Y: точки, повороты предметов (фасад остаётся к дороге) и мостов. Дважды - тождество. */
function flipWorldY(layout: TrainingLayout): void {
    const point = (p: { y: number }) => { p.y = -p.y; };
    for (const o of layout.objects) { point(o); if (o.rotation !== undefined) o.rotation = Math.PI - o.rotation; }
    layout.checkpoints.forEach(point); point(layout.start);
    for (const p of layout.paths) p.points.forEach(point);
    for (const w of layout.water) { forgetPlacementBounds(w.points); w.points.forEach(point); }
    layout.districts.forEach(point); layout.landforms.forEach(point); (layout.turnarounds ?? []).forEach(point);
    for (const b of layout.bridges) { point(b); b.rotation = -b.rotation; }
    if (layout.town) {
        forgetParcelGrid(layout.town.parcels);
        for (const parcel of layout.town.parcels) { forgetPlacementBounds(parcel.points); parcel.points.forEach(point); }
    }
    for (const field of layout.town?.fields ?? []) { point(field.centre); field.angle = -field.angle; }
    for (const parking of layout.town?.parking ?? []) {
        point(parking.centre); parking.angle = -parking.angle;
        parking.bays.forEach(bay => bay.forEach(point)); parking.apron.forEach(point);
        for (const curb of parking.curbs) { point(curb); curb.points.forEach(point); }
        for (const car of parking.cars) { point(car); car.heading = -car.heading; car.contour.forEach(point); }
    }
}
