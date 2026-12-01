/**
 * Автоматический аудит сгенерированной карты без браузера: только план (layout). Считает нарушения по группам G2 (геометрия плана),
 * G3 (размещение), G6 (разнообразие). Используется и тестом tests/map-generation-audit.test.ts, и tools/check-map-generation.mjs.
 */
import type { TrainingLayout, TrainingProp } from '../../public/modules/environment/training/layout.js';
import { distanceToRect, footprintRect } from '../../public/modules/environment/training/settlement-policy.js';
import { distanceToPath, insidePolygon, nearestOnPath, segmentCrossing, type Point2 } from '../../public/modules/environment/training/geography.js';
import { distanceToWater, trainingHeightAt, type WorldPath } from '../../public/modules/environment/training/world-plan.js';
import { LESSON_BOX } from '../../public/modules/environment/training/road-network.js';
import { yardsOf } from '../../public/modules/environment/training/yards.js';
import { blockEntrancePoints } from '../../public/modules/environment/training/town-frontage.js';
import { spacingViolations } from './layout-rules.js';
import { buildTerrain, type TerrainMesh } from '../../public/modules/environment/training/terrain-mesh.js';
import { GROUND_LAYER, GROUND_LAYER_Z } from '../../public/modules/environment/ground/layers.js';
import { boundsOverlap, clipPolygon, polygonBounds } from '../../public/modules/environment/training/decal-geometry.js';
import { decalsCompatible, type Decal } from '../../public/modules/environment/training/decal-plan.js';

export type Violations = Record<string, string[]>;

const HOMES: TrainingProp['type'][] = ['house', 'building'];
const NEEDS_ROAD: TrainingProp['type'][] = ['house', 'building', 'school', 'hospital', 'church', 'fire-station', 'police-station', 'restaurant', 'mall', 'office', 'gas-station', 'warehouse', 'hangar', 'barn'];
const near = (a: Point2, b: Point2, d: number) => Math.hypot(a.x - b.x, a.y - b.y) < d;
const hasVertex = (points: Point2[], p: Point2, d = .6) => points.some(q => near(q, p, d));

function turnAngle(a: Point2, b: Point2, c: Point2): number {
    const u = Math.atan2(b.y - a.y, b.x - a.x), v = Math.atan2(c.y - b.y, c.x - b.x);
    let d = Math.abs(v - u); if (d > Math.PI) d = Math.PI * 2 - d;
    return d;
}

/** G2: чистота плана. Дороги пересекаются только в вершинах обеих дорог, без изломов, двойного асфальта, торчащих концов. */
export function roadViolations(layout: TrainingLayout): Violations {
    const out: Violations = { crossing: [], selfCross: [], kink: [], tinySegment: [], doubleAsphalt: [], noTurnaround: [], water: [], lessonStrip: [], footpathFloating: [] };
    const half = layout.size / 2, roads = layout.paths.filter(p => p.kind === 'road');
    const solid = layout.paths.filter(p => p.kind === 'road');
    for (let a = 0; a < solid.length; a++) for (let b = a + 1; b < solid.length; b++) {
        const A = solid[a], B = solid[b];
        for (let i = 1; i < A.points.length; i++) for (let j = 1; j < B.points.length; j++) {
            const h = segmentCrossing(A.points[i - 1], A.points[i], B.points[j - 1], B.points[j]);
            if (h && !(hasVertex(A.points, h) && hasVertex(B.points, h))) out.crossing.push(`${A.id} x ${B.id} @${h.x.toFixed(0)},${h.y.toFixed(0)}`);
        }
    }
    for (const r of layout.paths) {
        if (r.kind === 'rail' || r.kind === 'runway') continue;
        const closed = near(r.points[0], r.points[r.points.length - 1], .01);
        for (let i = 1; i < r.points.length; i++) {
            const a = r.points[i - 1], b = r.points[i];
            if (Math.hypot(b.x - a.x, b.y - a.y) < .3) out.tinySegment.push(`${r.id}#${i}`);
            for (let j = i + 2; j < r.points.length; j++) {
                if (closed && i === 1 && j === r.points.length - 1) continue;
                if (segmentCrossing(a, b, r.points[j - 1], r.points[j])) out.selfCross.push(`${r.id} ${i}/${j}`);
            }
        }
        // Излом: поворот > 100 градусов в вершине, не являющейся перекрёстком (развороты кольца и ответвления не считаем).
        if (r.kind === 'road') for (let i = 1; i < r.points.length - 1; i++) {
            const turn = turnAngle(r.points[i - 1], r.points[i], r.points[i + 1]);
            const junction = roads.some(o => o !== r && hasVertex(o.points, r.points[i], .6));
            if (turn > Math.PI * .56 && !junction) out.kink.push(`${r.id}#${i} ${(turn * 180 / Math.PI).toFixed(0)}deg`);
        }
    }
    // Двойной асфальт: две дороги идут рядом так, что их полотна перекрываются на отрезке длиннее 6 м (вне перекрёстка).
    for (let a = 0; a < roads.length; a++) for (let b = a + 1; b < roads.length; b++) {
        const A = roads[a], B = roads[b];
        let run = 0, worst = 0;
        const total = A.points.reduce((t, q, i) => i ? t + Math.hypot(q.x - A.points[i - 1].x, q.y - A.points[i - 1].y) : 0, 0);
        let walked = 0;
        for (let i = 1; i < A.points.length; i++) {
            const p = A.points[i - 1], q = A.points[i], len = Math.hypot(q.x - p.x, q.y - p.y), steps = Math.max(1, Math.ceil(len / 1.5));
            for (let k = 0; k < steps; k++) {
                const s = { x: p.x + (q.x - p.x) * (k + .5) / steps, y: p.y + (q.y - p.y) * (k + .5) / steps };
                const along = walked + len * (k + .5) / steps;
                // The first and last 6 m of a road are where it joins the network (a shallow T-junction may run beside its host).
                if (along < 6 || along > total - 6) { run = 0; continue; }
                const hit = nearestOnPath(s, B.points), d = hit.distance, lim = (A.width + B.width) / 2 * .8;
                // Только параллельный ход (угол < 20 градусов): поперечный перекрёсток не двойной асфальт.
                const bb = B.points[hit.segment], bc = B.points[hit.segment + 1];
                const dot = Math.abs(((q.x - p.x) * (bc.x - bb.x) + (q.y - p.y) * (bc.y - bb.y)) / ((len || 1) * (Math.hypot(bc.x - bb.x, bc.y - bb.y) || 1)));
                if (d < lim && dot > .94) { run += len / steps; worst = Math.max(worst, run); } else run = 0;
            }
            walked += len;
        }
        if (worst > 8 && !(A.id.startsWith('turn-') || B.id.startsWith('turn-'))) out.doubleAsphalt.push(`${A.id} ~ ${B.id} ${worst.toFixed(0)} m`);
    }
    const turnarounds = layout.turnarounds ?? [];
    for (const r of roads) {
        for (const end of [r.points[0], r.points[r.points.length - 1]]) {
            if (Math.abs(end.x) > half - 12 || Math.abs(end.y) > half - 12) continue;
            const joined = layout.paths.some(o => o !== r && o.kind !== 'rail' && distanceToPath(end, o.points) < .6);
            if (joined) continue;
            if (/^turn-/.test(r.id)) continue;
            if (!turnarounds.some(t => near(t, end, 1.5))) out.noTurnaround.push(`${r.id} @${end.x.toFixed(0)},${end.y.toFixed(0)}`);
        }
    }
    const approaches = new Map(layout.town?.parcels.filter(p => p.kind === 'approach' && p.pathId).map(p => [p.pathId, p]));
    const pathsById = new Map(layout.paths.map(p => [p.id, p]));
    // Обычная дорожка примыкает к сети с обеих сторон. Дорожку к подъезду
    // проверяем строже: один конец у настоящего входа, другой в вершине тротуара.
    for (const f of layout.paths.filter(p => p.kind === 'footpath')) {
        if (f.id.startsWith('entry-')) {
            const approach = approaches.get(f.id);
            const owner = approach?.owner;
            const sidewalk = approach?.sidewalkId ? pathsById.get(approach.sidewalkId) : undefined;
            const start = f.points[0], end = f.points[f.points.length - 1];
            if (!owner || !layout.objects.includes(owner) || !blockEntrancePoints(owner).some(door => near(start, door, 1e-5))) {
                out.footpathFloating.push(`${f.id}: нет примыкания к подъезду`);
            }
            if (sidewalk?.kind !== 'footpath' || sidewalk === f || !hasVertex(sidewalk.points, end, 1e-5)) {
                out.footpathFloating.push(`${f.id}: нет общей вершины с тротуаром`);
            }
            continue;
        }
        for (const end of [f.points[0], f.points[f.points.length - 1]]) {
            if (Math.abs(end.x) > half - 12 || Math.abs(end.y) > half - 12) continue;
            if (near(f.points[0], f.points[f.points.length - 1], .01)) continue;
            const joined = layout.paths.some(o => o !== f && o.kind !== 'rail' && distanceToPath(end, o.points) < o.width / 2 + f.width / 2 + 2.5) || distanceToWater(layout, end) < 8
                || layout.objects.some(o => o.type === 'station' && near(o, end, o.radius + 6));
            if (!joined) out.footpathFloating.push(`${f.id} @${end.x.toFixed(0)},${end.y.toFixed(0)}`);
        }
    }
    for (const p of layout.paths) {
        if (p.kind === 'runway') continue;
        for (let i = 1; i < p.points.length; i++) {
            const a = p.points[i - 1], b = p.points[i], steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 2);
            for (let k = 0; k <= steps; k++) {
                const s = { x: a.x + (b.x - a.x) * k / steps, y: a.y + (b.y - a.y) * k / steps };
                if (p.kind !== 'rail' && distanceToWater(layout, s) < .1 && !layout.bridges.some(br => br.pathId === p.id && near(br, s, br.length / 2 + 2))) { out.water.push(`${p.id}@${s.x.toFixed(0)},${s.y.toFixed(0)}`); k = steps; i = p.points.length; }
                if (p.kind !== 'rail' && s.x > LESSON_BOX.x0 && s.x < LESSON_BOX.x1 && s.y > LESSON_BOX.y0 && s.y < LESSON_BOX.y1 && !/^(lesson|walk-park)/.test(p.id)) { out.lessonStrip.push(`${p.id}@${s.x.toFixed(0)},${s.y.toFixed(0)}`); k = steps; i = p.points.length; }
            }
        }
    }
    return out;
}

/** Прямоугольник (двор) пересекает дорогу/дорожку, воду или чужой двор, дом или здание: плоские слои друг на друге. */
export function decalViolations(layout: TrainingLayout, fit = true): Violations {
    const out: Violations = { yardOnRoad: [], yardOverlap: [], yardOnObject: [] };
    const yards = yardsOf(layout, fit);
    const cell = 24, grid = new Map<string, number[]>();
    yards.forEach((y, i) => { const k = `${Math.floor(y.cx / cell)},${Math.floor(y.cy / cell)}`; (grid.get(k) ?? grid.set(k, []).get(k)!).push(i); });
    for (const [i, y] of yards.entries()) {
        for (const c of y.samples) for (const path of layout.paths) {
            if (path.kind === 'rail' && distanceToPath(c, path.points) > path.width) continue;
            if (distanceToPath(c, path.points) < path.width / 2 + .05) { out.yardOnRoad.push(`${y.owner}->${path.id}`); break; }
        }
        for (const o of layout.objects) {
            if (o === y.prop || o.radius <= 0 || !near(o, { x: y.cx, y: y.cy }, y.r + 2 + o.radius)) continue;
            const rect = footprintRect(o);
            if (y.samples.some(c => rect ? distanceToRect(rect, c) < .1 : near(c, o, o.radius - .2))) { out.yardOnObject.push(`${y.owner}->${o.type}`); break; }
        }
        const gx = Math.floor(y.cx / cell), gy = Math.floor(y.cy / cell);
        for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) for (const j of grid.get(`${gx + dx},${gy + dy}`) ?? []) {
            if (j <= i) continue;
            const z = yards[j];
            if (Math.hypot(y.cx - z.cx, y.cy - z.cy) > y.r + z.r) continue;
            if (y.samples.some(c => insidePolygon(c, z.poly)) || z.samples.some(c => insidePolygon(c, y.poly))) out.yardOverlap.push(`${y.owner}~${z.owner}`);
        }
    }
    return out;
}

/** Audit the contours actually selected for rendering, including the interpolated terrain underneath. */
export function plannedDecalViolations(decals: readonly Decal[], terrain: TerrainMesh): Violations {
    const out: Violations = { coplanarDecals: [], buriedDecals: [], overlappingPasses: [] };
    const name = (d: Decal) => `${d.pass}/${d.layer}@${d.points[0].x.toFixed(1)},${d.points[0].y.toFixed(1)}`;
    const bounds = decals.map(d => polygonBounds(d.points));
    for (const [i, a] of decals.entries()) {
        const ground = a.draped ? GROUND_LAYER_Z.terrain : terrain.maxHeight(a.points);
        if (a.z < ground - 1e-5) out.buriedDecals.push(name(a));
        for (let j = 0; j < i; j++) {
            const b = decals[j];
            if (!boundsOverlap(bounds[i], bounds[j]) || !clipPolygon(a.points, b.points).length) continue;
            const pair = `${name(a)} ~ ${name(b)}`;
            if (a.color !== b.color && GROUND_LAYER[a.layer] === GROUND_LAYER[b.layer] && Math.abs(a.z - b.z) < 1e-5) {
                if (!!a.draped === !!b.draped || Math.abs(terrain.maxHeight(clipPolygon(a.points, b.points)) - GROUND_LAYER_Z.terrain) < 1e-5) {
                    out.coplanarDecals.push(pair);
                }
            }
            if (a.pass !== b.pass && !decalsCompatible(a, b)) out.overlappingPasses.push(pair);
        }
    }
    return out;
}

/** G3: размещение. Здания не пересекаются, у каждого есть выход к дороге, кварталы не пустуют и не набиты. */
export function placementViolations(layout: TrainingLayout): Violations {
    const out: Violations = { spacing: spacingViolations(layout), noRoad: [], emptyBlock: [], crowded: [], districtMissing: [], turnaroundBlocked: [] };
    const roads = layout.paths.filter(p => p.kind === 'road');
    for (const p of layout.objects) {
        if (!NEEDS_ROAD.includes(p.type)) continue;
        if (p.districtId?.includes('farm') || p.districtId?.includes('airfield')) continue;
        const best = roads.reduce((m, r) => Math.min(m, nearestOnPath(p, r.points).distance), Infinity);
        if (best > Math.max(30, p.radius + 22)) out.noRoad.push(`${p.type}@${p.x.toFixed(0)},${p.y.toFixed(0)} ${best.toFixed(0)} m`);
    }
    // Пустоты внутри застройки: окно 48x48 м внутри центра города/посёлка без объектов, дорог, воды, парка и учебной полосы.
    const settled = layout.districts.filter(d => d.kind === 'center' || d.kind === 'suburb');
    const win = 24, step = 12;
    for (const d of settled) {
        let holes = 0; const holeAt: string[] = [];
        // The outer 30 m of a district box is its fringe (woods, gardens), not a block: only the interior is checked.
        const fringe = win + 30;
        for (let x = d.x - d.width / 2 + fringe; x < d.x + d.width / 2 - fringe; x += step) for (let y = d.y - d.depth / 2 + fringe; y < d.y + d.depth / 2 - fringe; y += step) {
            if (Math.abs(x) < 20 || (x > LESSON_BOX.x0 - 24 && x < LESSON_BOX.x1 + 24 && y > LESSON_BOX.y0 - 24 && y < LESSON_BOX.y1 + 24)) continue;
            if (distanceToWater(layout, { x, y }) < win + 4) continue;
            if (layout.districts.some(o => (o.kind === 'park') && Math.abs(x - o.x) < o.width / 2 + win && Math.abs(y - o.y) < o.depth / 2 + win)) continue;
            if (layout.districts.some(o => (o.kind === 'industry' || o.kind === 'farmland' || o.kind === 'airfield') && Math.abs(x - o.x) < o.width / 2 + win && Math.abs(y - o.y) < o.depth / 2 + win)) continue;
            if (layout.objects.some(o => o.radius > 0 && Math.abs(o.x - x) < win + o.radius && Math.abs(o.y - y) < win + o.radius)) continue;
            if (layout.paths.some(p => p.kind !== 'rail' && distanceToPath({ x, y }, p.points) < win * .5)) continue;
            holes++; holeAt.push(`${x.toFixed(0)},${y.toFixed(0)}`);
        }
        if (holes > 0) out.emptyBlock.push(`${d.id}: ${holes} windows at ${holeAt.slice(0, 3).join(' ')}`);
    }
    // Нагромождение: слишком много зданий на 1000 м2 в центре посёлка.
    for (const d of settled) {
        const inside = layout.objects.filter(o => HOMES.includes(o.type) && Math.abs(o.x - d.x) < d.width / 2 && Math.abs(o.y - d.y) < d.depth / 2);
        const area = d.width * d.depth, density = inside.length / area * 1000;
        if (density > 4.5) out.crowded.push(`${d.id}: ${density.toFixed(1)} per 1000 m2`);
    }
    for (const t of layout.turnarounds ?? []) for (const o of layout.objects) if (o.radius > 0 && (footprintRect(o) ? distanceToRect(footprintRect(o)!, t) < t.r - .05 : Math.hypot(o.x - t.x, o.y - t.y) < t.r + o.radius - .05)) out.turnaroundBlocked.push(`${t.roadId}: ${o.type}@${o.x.toFixed(0)},${o.y.toFixed(0)}`);
    for (const p of layout.objects) if (HOMES.includes(p.type) && !p.districtId) out.districtMissing.push(`${p.type}@${p.x.toFixed(0)},${p.y.toFixed(0)}`);
    return out;
}

const signedBin = (value: number, step: number) => Math.sign(value) * Math.round(Math.abs(value) / step);

function topologyOf(roads: WorldPath[]): string {
    const through = new Map<string, number>();
    const paths = roads.map(road => {
        const vertices = road.points.map(p => `${signedBin(p.x, .1)},${signedBin(p.y, .1)}`);
        for (const key of new Set(vertices)) through.set(key, (through.get(key) ?? 0) + 1);
        return { hierarchy: road.hierarchy ?? 'street', vertices };
    });
    const graph = new Map<string, Array<{ to: string; hierarchy: string }>>();
    const connect = (from: string, to: string, hierarchy: string) => {
        const edges = graph.get(from);
        if (edges) edges.push({ to, hierarchy }); else graph.set(from, [{ to, hierarchy }]);
    };
    for (const { hierarchy, vertices } of paths) {
        // Keep dead ends and shared junctions. Extra curve samples do not
        // create intersections or change the connectivity of the network.
        let previous = vertices[0];
        for (let i = 1; i < vertices.length; i++) {
            const key = vertices[i];
            if (i === vertices.length - 1 || through.get(key)! > 1) {
                connect(previous, key, hierarchy);
                connect(key, previous, hierarchy);
                previous = key;
            }
        }
    }
    const degree = new Map([...graph].map(([key, edges]) => [key, edges.map(edge => edge.hierarchy).sort().join(',')]));
    return [...graph.values()].map(edges =>
        edges.map(edge => `${edge.hierarchy}>${degree.get(edge.to)}`).sort().join(';')
    ).sort().join('|');
}

function waterPatternOf(layout: TrainingLayout): string {
    // Canonicalise the water bodies together so that, for example, a pond on
    // the opposite bank stays distinguishable after mirroring the whole map.
    const step = layout.size / 16;
    const variants = [-1, 1].flatMap(mx => [-1, 1].map(my => layout.water.map(body => {
        const box = polygonBounds(body.points);
        const x = mx * (box.x0 + box.x1) / 2, y = my * (box.y0 + box.y1) / 2;
        return `${body.kind}:${signedBin(x, step)},${signedBin(y, step)}`;
    }).sort().join('|')));
    return variants.sort()[0];
}

/** G6: topology, adopted city scheme, water placement and built-up coverage. */
export function fingerprint(layout: TrainingLayout) {
    const roads = layout.paths.filter(p => p.kind === 'road');
    const kinds = new Set(layout.districts.map(d => d.kind));
    const builtUp = layout.objects.reduce((area, prop) => {
        if (!NEEDS_ROAD.includes(prop.type)) return area;
        const rect = footprintRect(prop);
        return area + (rect ? 4 * rect.hw * rect.hd : Math.PI * prop.radius ** 2);
    }, 0) / layout.size ** 2;
    const builtUpBand = Math.round(builtUp * 200) / 2;
    const topology = topologyOf(roads), waterPattern = waterPatternOf(layout), cityScheme = layout.cityScheme ?? 'none';
    return {
        roads: roads.length, homes: layout.objects.filter(o => HOMES.includes(o.type)).length, kinds: [...kinds].sort().join(','),
        topology, cityScheme, waterPattern, builtUpBand, signature: `${cityScheme}/${topology}/${waterPattern}/${builtUpBand}`
    };
}

export function all(layout: TrainingLayout): Violations {
    return { ...roadViolations(layout), ...decalViolations(layout), ...placementViolations(layout), ...terrainViolations(layout) };
}

/**
 * G5: рельеф как ПОСТРОЕННЫЙ меш (треугольники сетки), а не формула trainingHeightAt: высота под каждой точкой дорог, дорожек и
 * разворотных кругов не выше 1.5 см над базовым уровнем, иначе склон перекрывает асфальт (разрыв/«ступенька» на стыке слоёв).
 */
export function terrainViolations(layout: TrainingLayout): Violations {
    const out: Violations = { terrainOverRoad: [], terrainEdge: [], groundContact: [] };
    const mesh = buildTerrain(layout), pos = mesh.geometry.attributes.position, res = Math.round(Math.sqrt(pos.count)) - 1, half = layout.size / 2, step = layout.size / res;
    const z = (ix: number, iy: number) => pos.getZ(iy * (res + 1) + ix) - GROUND_LAYER_Z.terrain;
    const at = (x: number, y: number): number => {
        const ix = Math.max(0, Math.min(res - 1, Math.floor((x + half) / step))), iy = Math.max(0, Math.min(res - 1, Math.floor((half - y) / step)));
        const u = (x + half) / step - ix, v = (half - y) / step - iy;   // u to the east, v to the south; cell corners (ix,iy) NW .. (ix+1,iy+1) SE
        // three's PlaneGeometry: triangles (a,b,d) and (b,c,d) with a = NW, b = SW, c = SE, d = NE.
        const a = z(ix, iy), b = z(ix, iy + 1), c = z(ix + 1, iy + 1), d = z(ix + 1, iy);
        return u + v <= 1 ? a + (d - a) * u + (b - a) * v : c + (b - c) * (1 - u) + (d - c) * (1 - v);
    };
    for (const p of layout.paths) {
        if (p.kind === 'rail' || p.kind === 'runway') continue;
        for (let i = 1; i < p.points.length; i++) {
            const A = p.points[i - 1], B = p.points[i], n = Math.max(1, Math.ceil(Math.hypot(B.x - A.x, B.y - A.y) / 1.5));
            for (let k = 0; k <= n; k++) {
                const x = A.x + (B.x - A.x) * k / n, y = A.y + (B.y - A.y) * k / n, h = at(x, y);
                if (h > .015) { out.terrainOverRoad.push(`${p.id}@${x.toFixed(0)},${y.toFixed(0)} ${h.toFixed(2)} m`); k = n; i = p.points.length; }
            }
        }
    }
    for (let t = -half; t <= half; t += 10) for (const [x, y] of [[t, half], [t, -half], [half, t], [-half, t]]) if (Math.abs(at(x, y)) > 1e-6) { out.terrainEdge.push(`${x},${y}`); break; }
    for (const prop of layout.objects) {
        const gap = trainingHeightAt(layout, prop.x, prop.y) - at(prop.x, prop.y);
        if (Math.abs(gap) > .001) out.groundContact.push(`${prop.type}@${prop.x.toFixed(1)},${prop.y.toFixed(1)} ${gap.toFixed(3)} m`);
    }
    mesh.geometry.dispose();
    return out;
}
