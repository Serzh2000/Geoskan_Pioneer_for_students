import type { Plan, Road } from './plan.js';
import { distanceSquared, extent, inside, type Rings, type XY } from './spatial.js';

export type PilotRoute = { id: string; points: XY[]; width: number; ways?: string[] };
export type PilotSite = {
    routes: PilotRoute[]; crossing: PilotRoute; vehicle: PilotRoute; signal: XY; stop: XY; center: XY;
    bench?: XY; benchAccess?: PilotRoute; parcel?: XY; work?: XY;
};

const distance = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const nearWalk = (point: XY, route: PilotRoute) => distanceSquared([route.points], ...point);

/** Preserve every bend of the original OSM route inside the pilot's circular viewport. */
function clip(points: XY[], center: XY, radius: number): XY[][] {
    const parts: XY[][] = [];
    let line: XY[] = [];
    for (let i = 1; i < points.length; i++) {
        const [x, y] = points[i-1], dx = points[i][0] - x, dy = points[i][1] - y;
        const a = dx*dx + dy*dy;
        if (a < 1e-8) continue;
        const b = (x-center[0])*dx + (y-center[1])*dy;
        const d = b*b - a*((x-center[0])**2 + (y-center[1])**2 - radius*radius);
        if (d <= 0) continue;
        const from = Math.max(0, (-b-Math.sqrt(d))/a), to = Math.min(1, (-b+Math.sqrt(d))/a);
        if (to <= from) continue;
        const p: XY = [x+from*dx,y+from*dy], q: XY = [x+to*dx,y+to*dy];
        if (!line.length || distance(line[line.length-1], p) > .01) {
            line = [p];
            parts.push(line);
        }
        line.push(q);
    }
    return parts;
}

/** Keep clear subpaths, retaining the original vertices and using short samples only to cut their ends. */
function trimWalk(points: XY[], halfWidth: number, isClear: (point: XY, clearance: number) => boolean): XY[][] {
    const parts: XY[][] = [];
    let current: XY[] = [];
    const append = (point: XY) => {
        if (!current.length || distance(current[current.length - 1], point) > 1e-5) current.push(point);
    };
    // A .25 m sample step and .14 m of additional clearance also cover the intervals between samples.
    const clearance = halfWidth + .14;
    for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i];
        const subdivisions = Math.ceil(distance(a, b) / .25);
        let prior = a, priorClear = isClear(a, clearance);
        if (priorClear) append(a);
        for (let k = 1; k <= subdivisions; k++) {
            const t = k / subdivisions;
            const point: XY = k === subdivisions ? b : [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
            const clear = isClear(point, clearance);
            if (clear && (!priorClear || k === subdivisions)) append(point);
            if (!clear && priorClear) {
                append(prior);
                if (current.length > 1) parts.push(current);
                current = [];
            }
            prior = point;
            priorClear = clear;
        }
    }
    if (current.length > 1) parts.push(current);
    return parts;
}

/** Reviewed map features at Oblastnaya Street. Reject incompatible map snapshots explicitly. */
export function loadBehaviorSite(plan: Plan): PilotSite {
    function roadById(id: string) {
        const road = plan.roads.find(r => r.id === id);
        if (!road) throw new Error('В плане Кудрово отсутствует участок ' + id);
        return road;
    }
    const crossingWay = roadById('w353253321'), street = roadById('w78502052');
    if (!crossingWay.crossing || !crossingWay.path || !street.carTraffic) throw new Error('Изменилась разметка перехода');
    const points = crossingWay.lines[0], start = points[0], end = points[points.length - 1];
    const center: XY = [(start[0]+end[0])/2, (start[1]+end[1])/2];
    const crossing = {id:crossingWay.id, points, width:crossingWay.width};
    // OSM splits the same street at the traffic signal. Follow only the named, adjoining carriageway.
    const north = roadById('w770598511'), beyond = roadById('w406326672');
    const northLine = north.lines[0].slice().reverse(), approach = beyond.lines[0];
    if (north.street !== street.street || beyond.street !== street.street ||
        distance(approach[approach.length-1], northLine[0]) > .1 ||
        distance(northLine[northLine.length-1], street.lines[0][0]) > .1)
        throw new Error('Изменился северный подъезд к переходу');
    const lane = [...approach.slice(0,-1), ...northLine.slice(0,-1), ...street.lines[0]];
    const vehicle = {id:street.id, points:clip(lane, center, 70)[0], width:street.width,
        ways:[beyond.id, north.id, street.id]};
    if (!vehicle.points || nearWalk(center, vehicle) > 4) throw new Error('Проезжая часть не пересекает выбранный переход');
    function nearest(kind: string, limit: number, onRoad = false): XY | undefined {
        return (plan.streetItems ?? []).filter(o => o.kind === kind && distance(o.point, center) <= limit &&
            (!onRoad || nearWalk(o.point, vehicle) < 1)).sort((a,b) => distance(a.point, center) - distance(b.point, center))[0]?.point;
    }
    const stop = nearest('stop', 50), signal = nearest('signal', 35, true);
    if (!stop || !signal) throw new Error('Для пилота нужны подтверждённые остановка и светофор');
    const nearby = (rings: Rings, padding = 0) => {
        const [x0, y0, x1, y1] = extent(rings), reach = 72 + padding;
        return x0 < center[0] + reach && x1 > center[0] - reach && y0 < center[1] + reach && y1 > center[1] - reach;
    };
    const solidAreas = [...plan.buildings, ...plan.parts.filter(b => (b.minHeight ?? 0) < 2.1), ...plan.zones.filter(z => z.fence)]
        .filter(a => nearby(a.rings));
    const vehicleRoads = plan.roads.filter(r => !r.path && !r.layer && !r.bridge && nearby(r.lines, r.width / 2));
    const clearWalk = ([x, y]: XY, clearance: number) =>
        !solidAreas.some(a => inside(a.rings, x, y) || distanceSquared(a.rings, x, y) < clearance ** 2) &&
        !vehicleRoads.some(r => distanceSquared(r.lines, x, y) < (r.width / 2 + clearance) ** 2);
    const walkable = (r: Road) => r.path && ['footway', 'pedestrian', 'path'].includes(r.kind) && r.width >= 1.5 &&
        !r.crossing && !r.noFootTraffic && !r.covered && !r.bridge && !r.layer;
    const candidates = plan.roads.filter(walkable).flatMap(r => r.lines.flatMap(line => clip(line, center, 67))
        .flatMap(line => trimWalk(line, r.width / 2, clearWalk))
        .map((line, i) => ({id: r.id + '/' + i, points:line, width:r.width})));
    // Retain only pavements reachable from a kerb. A nearby footpath behind a fence is a separate component.
    const routes: PilotRoute[] = [];
    const linked = [crossing];
    for (let i = 0; i < linked.length; i++) {
        const current = linked[i];
        for (const path of candidates) {
            if (routes.includes(path)) continue;
            if (path.points.some(p => nearWalk(p, current) < .36) || current.points.some(p => nearWalk(p, path) < .36)) {
                routes.push(path);
                linked.push(path);
            }
        }
    }
    if (![start, end].every(p => routes.some(route => nearWalk(p, route) < .36))) throw new Error('Разорван подход к переходу');
    const frontage = plan.shops?.filter(shop => distance(shop.point,center) < 60 && routes.some(r => nearWalk(shop.point, r) < 9 ** 2))
        .sort((a,b) => distance(a.point,center) - distance(b.point,center))[0]?.point;
    // The bench itself is mapped. Project its short approach onto a connected path and
    // check the whole approach, including clearance for a pedestrian, before offering a seat.
    const parking = plan.zones.filter(z => z.kind === 'parking' && nearby(z.rings));
    const seats = (plan.streetItems ?? []).filter(s => s.kind === 'bench' && distance(s.point,center)<65)
        .sort((a,b) => distance(a.point,center)-distance(b.point,center));
    let benchAccess: PilotRoute | undefined;
    for (const seat of seats) {
        const b = seat.point;
        let best = Infinity, foot: XY | undefined;
        for (const r of routes) for (let i=1;i<r.points.length;i++) {
            const [x,y] = r.points[i-1], dx = r.points[i][0]-x, dy = r.points[i][1]-y;
            const t = Math.max(0,Math.min(1, ((b[0]-x)*dx+(b[1]-y)*dy)/(dx*dx+dy*dy || 1)));
            const q: XY = [x+t*dx,y+t*dy], d = distance(q,b);
            if (d < best) { best = d; foot = q; }
        }
        if (!foot || best>4) continue;
        const clear = Array.from({length:Math.ceil(best/.2)+1}, (_,i) => {
            const t = Math.min(1,i*.2/Math.max(best,.01));
            const x = foot![0]+(b[0]-foot![0])*t, y = foot![1]+(b[1]-foot![1])*t;
            return clearWalk([x, y], .3) && !parking.some(a => inside(a.rings,x,y) || distanceSquared(a.rings,x,y)<.3**2) &&
                !(plan.streetItems??[]).some(o => o.point !== b && distance(o.point,[x,y])<.55);
        }).every(Boolean);
        if (clear) { benchAccess = {id:'bench-access',points:[foot,b],width:.85}; break; }
    }
    return { routes, crossing, vehicle, signal, stop, center, parcel: frontage,
        bench: benchAccess?.points[1], benchAccess };
}
