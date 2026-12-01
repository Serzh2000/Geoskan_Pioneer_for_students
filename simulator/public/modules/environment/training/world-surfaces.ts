import * as THREE from 'three';
import { batchStaticMeshes } from '../obstacles/batching.js';
import { createRoadMesh, createRailwayMesh, groundPolygons, worldAsphaltMaterial } from '../obstacles/linear.js';
import { analyzeRoads, crossPolylines, overpassLift, overpassSpans, projectOnPolyline, roadAnchors, roadSurfaceOf, type RoadPlan, type RoadSurfaceAt } from '../../world/roads.js';
import { junctionWalkways, roadCells, roadGeometry, roadPoint, roadStations, SIDEWALK_OFFSET, SIDEWALK_WIDTH,
    type RoadGeometry, type StationRange, type WalkSection } from '../../world/junctions.js';
import { buildWalkNet } from '../../world/walknet.js';
import { applyGroundLayer, GROUND_LAYER_Z, layerMaterial, type GroundLayer } from '../ground/layers.js';
import { pavingTexture, TILE_ASPHALT, TILE_PAVING } from '../ground/surface-textures.js';
import { boundsOverlap, clipPolygon, polygonBounds, subtractPolygon } from './decal-geometry.js';
import { trimRailBallast } from './rail-ballast.js';
import { buildSurroundings, buildTerrain } from './terrain-mesh.js';
import type { TrainingLayout } from './layout.js';
import { distanceToSegment, type Point2 } from './geography.js';

export { batchStaticMeshes };

const BOX_FACES = ['+x', '-x', '+y', '-y', '+z', '-z'] as const;
type BoxFace = typeof BOX_FACES[number];

/** Remove hidden contact faces from a box before the pieces are batched. */
export function openBoxGeometry(width: number, depth: number, height: number, hidden: BoxFace[]): THREE.BoxGeometry {
    const box = new THREE.BoxGeometry(width, depth, height);
    const source = box.index!.array, indices: number[] = [];
    for (const [i, face] of box.groups.entries()) {
        if (!hidden.includes(BOX_FACES[i])) indices.push(...source.subarray(face.start, face.start + face.count));
    }
    box.setIndex(indices); box.clearGroups();
    return box;
}

/**
 * Плоский слой земли по многоугольнику. `layer` задаёт и высоту, и порядок отрисовки (ground/layers.ts); материал общий
 * для всех заплаток одного цвета и слоя. Без `layer` берётся высота `z` и слой по ближайшей высоте.
 */
export function flatPolygon(points: Point2[], color: number, z: number, layer?: GroundLayer, roughness = .9, side: THREE.Side = THREE.DoubleSide): THREE.Mesh {
    const shape = new THREE.Shape();
    shape.moveTo(points[0].x, points[0].y);
    points.slice(1).forEach(p => shape.lineTo(p.x, p.y)); shape.closePath();
    const rank = layer ?? (Object.entries(GROUND_LAYER_Z).filter(([name]) => name !== 'terrain').sort((a, b) => Math.abs(a[1] - z) - Math.abs(b[1] - z))[0][0] as GroundLayer);
    const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), layerMaterial(color, rank, roughness, { side }));
    mesh.position.z = z; mesh.receiveShadow = true; mesh.userData.collidable = false;
    return mesh;
}

function riverOutline(points: Point2[], width: number): Point2[] {
    const banks = [-1, 1].map(side => points.map((p, i) => {
        const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)];
        const angle = Math.atan2(b.y - a.y, b.x - a.x), w = width / 2 * (1 + Math.sin(i * .7) * .06);
        return { x: p.x - Math.sin(angle) * w * side, y: p.y + Math.cos(angle) * w * side };
    }));
    return [...banks[0], ...banks[1].reverse()];
}

export function addWorldSurfaces(group: THREE.Group, layout: TrainingLayout, terrain = buildTerrain(layout)): void {
    group.add(terrain);
    group.add(buildSurroundings(layout, riverOutline, (points, color, z, layer) => flatPolygon(points, color, z, layer, layer === 'water' ? .26 : .9)));

    for (const water of layout.water) {
        const points = water.kind === 'river' ? riverOutline(water.points, water.width) : water.points;
        const cx = points.reduce((sum, p) => sum + p.x, 0) / points.length;
        const cy = points.reduce((sum, p) => sum + p.y, 0) / points.length;
        const banks = water.kind === 'river' ? riverOutline(water.points, water.width + 2)
            : points.map(p => ({ x: cx + (p.x - cx) * 1.08, y: cy + (p.y - cy) * 1.08 }));
        const shore = flatPolygon(banks, 0xaf9e79, GROUND_LAYER_Z.shore, 'shore'); shore.name = 'Берег'; group.add(shore);
        const surface = flatPolygon(points, water.kind === 'river' ? 0x527c80 : 0x487582, GROUND_LAYER_Z.water, 'water', .26);
        surface.name = water.kind === 'river' ? 'Река' : 'Озеро';
        group.add(surface);
    }
    const plan = analyzeRoads(layout.paths), geometry = roadGeometry(plan), spans = overpassSpans(layout.paths, layout.bridges);
    const rails = layout.paths.filter(p => p.kind === 'rail');
    const roadSurface = roadSurfaceOf(layout.paths, layout.bridges);
    const raisedRoutes = new Set(layout.bridges.map(bridge => bridge.pathId));
    const asphalt = worldAsphaltMaterial();
    const trim = surfaceTrim(geometry);
    const zebraGaps = new Map<number, StationRange[]>();
    if (layout.paths.some(p => p.kind === 'footpath') && plan.roads.length) {
        for (const { marking } of buildWalkNet(layout).crossings) {
            if (!marking) continue;
            (zebraGaps.get(marking.road) ?? zebraGaps.set(marking.road, []).get(marking.road)!).push(marking.range);
        }
    }
    const gapsOf = (roadIndex: number): StationRange[] => {
        const road = plan.roads[roadIndex], gaps = [...(zebraGaps.get(roadIndex) ?? [])];
        for (const rail of rails) for (const hit of crossPolylines(road.points, rail.points)) {
            if (overpassLift(spans, road.id, hit.x, hit.y) >= .5) continue;
            const { s } = projectOnPolyline(road.points, road.lengths, hit);
            gaps.push([s - 2.6, s + 2.6]);
        }
        return gaps;
    };
    // A road is drawn in the pieces the road analysis kept of it (a stretch that lies on a wider road is left out), along
    // the rounded, snapped centre line the traffic drives on.
    const drawables: Array<{ route: typeof layout.paths[number]; source: Point2[]; roadIndex: number }> = [];
    for (const route of layout.paths) if (route.kind === 'rail' || route.kind === 'runway') {
        drawables.push({ route, source: route.points, roadIndex: -1 });
    }
    plan.roads.forEach((road, roadIndex) => drawables.push({ route: layout.paths[road.index], source: road.points, roadIndex }));
    const ballast: THREE.Mesh[] = [];
    for (const { route, source, roadIndex } of drawables) {
        // Sample straight planning segments so rounding cannot cut into a house plot.
        const points: THREE.Vector3[] = [];
        for (let i = 1; i < source.length; i++) {
            const a = source[i - 1], b = source[i], steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 2));
            for (let step = i === 1 ? 0 : 1; step <= steps; step++) {
                const t = step / steps, x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
                const z = roadSurface(route.id, x, y) - GROUND_LAYER_Z.asphalt;
                points.push(new THREE.Vector3(x, y, z));
            }
        }
        const elevation = (x: number, y: number) => roadSurface(route.id, x, y) - GROUND_LAYER_Z.asphalt;
        const feature = route.kind === 'rail' ? createRailwayMesh({ points }) : roadIndex < 0
            ? createRoadMesh({ points, roadWidth: route.width })
            : createRoadMesh({ points, roadWidth: plan.roads[roadIndex].width, planned: {
                geometry, road: roadIndex, gaps: gapsOf(roadIndex), asphalt, elevation, raised: raisedRoutes.has(route.id),
                clipAsphalt: poly => trim(poly, roadIndex)
            } });
        feature.userData.label = route.label; feature.userData.worldPathId = route.id;
        feature.userData.presetObjectId = `path:${route.id}`;
        if (route.kind === 'rail') {
            const bed = feature.children.find(child => child.name === 'Балласт');
            if (bed instanceof THREE.Mesh) ballast.push(bed);
        }
        batchStaticMeshes(feature); group.add(feature);
    }
    if (ballast.length > 1) trimRailBallast(ballast);
    addPaving(group, layout, plan, trim, zebraGaps);
    addJunctionSurfaces(group, layout, plan, geometry, spans, roadSurface, asphalt, raisedRoutes);
}

function pathRows(points: Point2[], width: number): WalkSection[] {
    return points.map((p, i) => {
        const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)];
        const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const dx = -(b.y - a.y) * width / (2 * d), dy = (b.x - a.x) * width / (2 * d);
        return { centre: p, inner: { x: p.x + dx, y: p.y + dy }, outer: { x: p.x - dx, y: p.y - dy } };
    });
}

function surfaceTrim(geometry: RoadGeometry) {
    const trim = [
        ...geometry.junctions.flatMap(j => j.patches.flatMap(poly => {
            const faces = THREE.ShapeUtils.triangulateShape(poly.map(p => new THREE.Vector2(p.x, p.y)), []);
            return faces.map(face => ({ poly: face.map(i => poly[i]), road: -1 }));
        })),
        ...geometry.strips.flatMap((strips, i) => strips.flatMap(s => roadCells(geometry.profiles[i], ...s.range).map(poly => ({ poly, road: i }))))
    ].map(item => ({ ...item, box: polygonBounds(item.poly) }));
    const cells = new Map<string, typeof trim>();
    const cellKeys = (box: ReturnType<typeof polygonBounds>) => {
        const keys: string[] = [];
        for (let x = Math.floor(box.x0 / 24); x <= Math.floor(box.x1 / 24); x++) {
            for (let y = Math.floor(box.y0 / 24); y <= Math.floor(box.y1 / 24); y++) keys.push(`${x}:${y}`);
        }
        return keys;
    };
    for (const item of trim) for (const key of cellKeys(item.box)) (cells.get(key) ?? cells.set(key, []).get(key)!).push(item);
    const owns = (other: number, road: number) => {
        if (other < 0) return true;
        if (other === road) return false;
        const a = geometry.profiles[other].road, b = geometry.profiles[road].road;
        return a.width > b.width || (a.width === b.width && (a.length > b.length || (a.length === b.length && other < road)));
    };
    return (poly: Point2[], road?: number) => {
        const box = polygonBounds(poly);
        const nearby = new Set(cellKeys(box).flatMap(key => cells.get(key) ?? []));
        let parts = [poly];
        for (const cut of nearby) {
            if ((road !== undefined && !owns(cut.road, road)) || !boundsOverlap(box, cut.box)) continue;
            parts = parts.flatMap(p => subtractPolygon(p, cut.poly));
            if (!parts.length) break;
        }
        return parts;
    };
}

function addPaving(group: THREE.Group, layout: TrainingLayout, plan: RoadPlan,
    clip: ReturnType<typeof surfaceTrim>, crossings: Map<number, StationRange[]>): void {
    const shapes = junctionWalkways(plan);
    const pavement = applyGroundLayer(new THREE.MeshStandardMaterial({ color: 0xc9bd9c, roughness: .95, map: pavingTexture() }), 'path');
    const kerb = layerMaterial(0xa79c80, 'path', .96);
    const paths = layout.paths.filter(p => p.kind === 'footpath' && !shapes.replace.has(p.id) && p.points.length > 1)
        .map(p => ({ id: p.id, sections: pathRows(p.points, p.width) }));
    const batches = new Map<string, { walk: Point2[][]; kerbs: Point2[][] }>();
    const offsets = (row: WalkSection, side: 'inner' | 'outer') => {
        const p = row[side], d = Math.hypot(p.x - row.centre.x, p.y - row.centre.y) || 1;
        const inset = Math.min(.12, d / 2);
        return { x: p.x + (row.centre.x - p.x) / d * inset, y: p.y + (row.centre.y - p.y) / d * inset };
    };
    for (const item of [...paths, ...shapes.walks]) {
        const id = item.id.startsWith('walk-approach-') || item.id.startsWith('walk-corner-') ? '' : item.id;
        const batch = batches.get(id) ?? { walk: [], kerbs: [] };
        batches.set(id, batch);
        for (let i = 1; i < item.sections.length; i++) {
            const a = item.sections[i - 1], b = item.sections[i];
            batch.walk.push(...clip([offsets(a, 'inner'), offsets(b, 'inner'), offsets(b, 'outer'), offsets(a, 'outer')]));
            for (const side of ['inner', 'outer'] as const) {
                batch.kerbs.push(...clip([a[side], offsets(a, side), offsets(b, side), b[side]]));
            }
        }
    }
    const landings = batches.get('') ?? { walk: [], kerbs: [] };
    const geometry = roadGeometry(plan);
    for (const [road, ranges] of crossings) {
        const profile = geometry.profiles[road], half = plan.roads[road].width / 2;
        for (const range of ranges) {
            const stations = roadStations(profile, ...range);
            for (let i = 1; i < stations.length; i++) for (const side of [-1, 1]) {
                const a = stations[i - 1], b = stations[i], inner = half * side;
                const outer = (half + SIDEWALK_OFFSET - SIDEWALK_WIDTH / 2) * side;
                landings.walk.push(...clip([roadPoint(profile, a, inner), roadPoint(profile, b, inner),
                    roadPoint(profile, b, outer), roadPoint(profile, a, outer)]));
            }
        }
    }
    if (landings.walk.length) batches.set('', landings);
    const sources = new Map(layout.paths.map(p => [p.id, p]));
    for (const [id, batch] of batches) {
        const feature = new THREE.Group();
        const label = sources.get(id)?.label ?? 'Тротуары перекрёстков';
        feature.name = label;
        feature.userData = { label, collidable: false, ...(id && { worldPathId: id, presetObjectId: `path:${id}` }) };
        if (batch.walk.length) feature.add(groundPolygons(batch.walk, pavement, () => GROUND_LAYER_Z.path, TILE_PAVING));
        if (batch.kerbs.length) feature.add(groundPolygons(batch.kerbs, kerb, () => GROUND_LAYER_Z.path));
        if (feature.children.length) group.add(feature);
    }
}

const patchAsphalt = layerMaterial(0x303b40, 'patchAsphalt', .96);
const patchShoulder = layerMaterial(0x858b89, 'patchShoulder', .94);
const roadShoulder = layerMaterial(0x858b89, 'shoulder', .94);
const crossingMaterial = new THREE.MeshStandardMaterial({ color: 0x2a3135, roughness: .97 });

/**
 * Junction aprons, caps on open road ends, and decks at level railway crossings.
 */
function addJunctionSurfaces(group: THREE.Group, layout: TrainingLayout, plan: RoadPlan, geometry: RoadGeometry,
    spans: ReturnType<typeof overpassSpans>, roadSurface: RoadSurfaceAt, asphalt: THREE.Material, raised: Set<string>): void {
    const surfaces = new THREE.Group();
    surfaces.name = 'Перекрёстки'; surfaces.userData.collidable = false;
    const patches: Point2[][] = [], owners: RoadGeometry['junctions'] = [];
    const shoulders: Point2[][] = [], shoulderOwners: RoadGeometry['junctions'] = [];
    const claimed: Array<{ poly: Point2[]; box: ReturnType<typeof polygonBounds> }> = [];
    for (const shape of geometry.junctions) for (const patch of shape.patches) {
        const isSeam = (a: Point2, b: Point2, section: [Point2, Point2]) => section.every(p => distanceToSegment(p, a, b) < 1e-6);
        const outline = patch.flatMap((a, i) => {
            const b = patch[(i + 1) % patch.length];
            const seam = shape.seams.find(s => raised.has(plan.roads[s.road].id) && isSeam(a, b, s.points));
            if (!seam) return [a];
            const columns = Math.ceil(plan.roads[seam.road].width);
            return Array.from({ length: columns }, (_, k) => ({ x: a.x + (b.x - a.x) * k / columns, y: a.y + (b.y - a.y) * k / columns }));
        });
        const box = polygonBounds(outline);
        const cuts = claimed.filter(face => boundsOverlap(face.box, box));
        const faces = THREE.ShapeUtils.triangulateShape(outline.map(p => new THREE.Vector2(p.x, p.y)), [])
            .map(face => face.map(i => outline[i]));
        // A compound junction can touch a neighbouring apron. Keep each covered point on a single surface.
        const parts = cuts.some(({ poly }) => faces.some(face => clipPolygon(face, poly).length))
            ? faces.flatMap(face => cuts.reduce((left, { poly }) => left.flatMap(p => subtractPolygon(p, poly)), [face]))
            : [outline];
        for (const part of parts) { patches.push(part); owners.push(shape); }
        claimed.push(...faces.map(poly => ({ poly, box: polygonBounds(poly) })));
        if (shape.patches.length !== 1) continue;
        const normals = patch.map((a, i) => {
            const b = patch[(i + 1) % patch.length];
            if (shape.seams.some(seam => [a, b].every(p => distanceToSegment(p, ...seam.points) < 1e-6))) return;
            const length = Math.hypot(b.x - a.x, b.y - a.y);
            return { x: (b.y - a.y) / length, y: (a.x - b.x) / length };
        });
        const outside = patch.map((p, i) => {
            const prev = normals[(i + normals.length - 1) % normals.length], next = normals[i];
            const a = prev ?? next, b = next ?? prev;
            if (!a || !b) return p;
            const scale = .2 / Math.max(1, 1 + a.x * b.x + a.y * b.y);
            return { x: p.x + scale * (a.x + b.x), y: p.y + scale * (a.y + b.y) };
        });
        normals.forEach((n, i) => {
            if (!n) return;
            const k = (i + 1) % patch.length;
            shoulders.push([patch[i], outside[i], outside[k], patch[k]]);
            shoulderOwners.push(shape);
        });
    }
    const height = (shape: RoadGeometry['junctions'][number], x: number, y: number) => {
        const seam = shape.seams.find(s => distanceToSegment({ x, y }, ...s.points) < 1e-6);
        if (seam) return roadSurface(plan.roads[seam.road].id, x, y);
        return Math.max(GROUND_LAYER_Z.asphalt, ...shape.approaches.map(a => roadSurface(plan.roads[a.road].id, x, y)));
    };
    if (shoulders.length) surfaces.add(groundPolygons(shoulders, roadShoulder,
        (x, y, i) => height(shoulderOwners[i], x, y) - GROUND_LAYER_Z.asphalt + GROUND_LAYER_Z.shoulder));
    if (patches.length) {
        const surface = groundPolygons(patches, asphalt, (x, y, i) => height(owners[i], x, y), TILE_ASPHALT);
        surface.name = 'Асфальт узлов';
        surfaces.add(surface);
    }
    const capShoulders: Point2[][] = [], capAsphalt: Point2[][] = [];
    const addCap = (p: Point2, radius: number, out: Point2[][]) => {
        const count = radius > 3 ? 40 : 28;
        const outline = Array.from({ length: count }, (_, i) => {
            const angle = i * 2 * Math.PI / count;
            return { x: p.x + radius * Math.cos(angle), y: p.y + radius * Math.sin(angle) };
        });
        const box = polygonBounds(outline);
        let parts = [outline];
        for (const face of claimed) {
            if (!boundsOverlap(box, face.box)) continue;
            parts = parts.flatMap(piece => subtractPolygon(piece, face.poly));
            if (!parts.length) break;
        }
        out.push(...parts);
    };
    plan.roads.forEach((road, index) => {
        // An unconnected station-zero anchor on a ring is a seam, not a dead end.
        if (road.closed) return;
        for (const anchor of roadAnchors(plan, index)) {
            if (anchor.junction >= 0) continue;
            const p = anchor.free === 0 ? road.points[0] : road.points[road.points.length - 1];
            // A loose street end is a turning area (layout.turnarounds, kept clear of houses), not a bare rounded cap.
            const turn = (layout.turnarounds ?? []).find(t => Math.hypot(t.x - p.x, t.y - p.y) < 1.5);
            const r = Math.max(road.width / 2, turn?.r ?? 0);
            addCap(p, r + .2, capShoulders);
            addCap(p, r, capAsphalt);
        }
    });
    if (capShoulders.length) surfaces.add(groundPolygons(capShoulders, patchShoulder, () => GROUND_LAYER_Z.patchShoulder));
    if (capAsphalt.length) surfaces.add(groundPolygons(capAsphalt, patchAsphalt, () => GROUND_LAYER_Z.patchAsphalt));
    // Level crossings: the road is carried over the ballast on a plank deck, the rails stand proud of it.
    for (const road of plan.roads) for (const rail of layout.paths.filter(p => p.kind === 'rail')) {
        for (const hit of crossPolylines(road.points, rail.points)) {
            if (overpassLift(spans, road.id, hit.x, hit.y) > .5) continue;
            const hereAt = projectHeading(road.points, hit.x, hit.y);
            const deck = new THREE.Mesh(new THREE.BoxGeometry(3.4, road.width + .4, .1), crossingMaterial);
            deck.position.set(hit.x, hit.y, .085); deck.rotation.z = hereAt; deck.receiveShadow = true; deck.userData.collidable = false;
            surfaces.add(deck);
        }
    }
    group.add(surfaces);
}

function projectHeading(points: Point2[], x: number, y: number): number {
    let best = 0, bestD = Infinity;
    for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i], dx = b.x - a.x, dy = b.y - a.y, sq = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / sq)), d = Math.hypot(x - a.x - dx * t, y - a.y - dy * t);
        if (d < bestD) { bestD = d; best = Math.atan2(dy, dx); }
    }
    return best;
}
