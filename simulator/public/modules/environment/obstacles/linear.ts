import * as THREE from 'three';
import { ScenePathPoint, SceneObjectOptions } from './types.js';
import { setCommonMeta, applyShadows, clearGeneratedChildren } from './utils.js';
import { batchStaticMeshes } from './batching.js';
import { OBJECT_TYPE } from '../../shared/object-types.js';
import { GROUND_LAYER_Z, applyGroundLayer } from '../ground/layers.js';
import { asphaltTexture, pavingTexture, TILE_ASPHALT, TILE_PAVING } from '../ground/surface-textures.js';
import type { Point2 } from '../training/geography.js';
import { roadPoint, roadStations, type Approach, type RoadGeometry, type StationRange } from '../../world/junctions.js';

function toPointList(points?: ScenePathPoint[]) {
    if (points && points.length >= 2) {
        return points.map((point) => ({ x: point.x, y: point.y, z: point.z ?? 0 }));
    }
    return [
        { x: 0, y: 0, z: 0 },
        { x: 5, y: 0, z: 0 },
        { x: 9, y: 3, z: 0 }
    ];
}

function makePathCurve(points: ScenePathPoint[], closed = false) {
    const vertices = points.map(point => new THREE.Vector3(point.x, point.y, point.z));
    // CatmullRom's endpoint extrapolation shares scratch storage for a two-point curve.
    if (vertices.length === 2) vertices.splice(1, 0, vertices[0].clone().lerp(vertices[1], 0.5));
    return new THREE.CatmullRomCurve3(
        vertices,
        closed,
        'catmullrom',
        0.5
    );
}

/** A box placed along the route: centre, heading in the ground plane, and the height of its bottom. */
type BoxPlacement = { x: number; y: number; z: number; angle: number };

/**
 * Many identical boxes (sleepers, dashes of the centre line) as one indexed geometry: one mesh instead of a mesh per box.
 * A box is `length` along its heading, `width` across it and `height` tall, standing on its placement.
 */
function buildBoxBatch(length: number, width: number, height: number, placements: BoxPlacement[], material: THREE.Material) {
    const template = new THREE.BoxGeometry(length, width, height);
    const tp = template.attributes.position.array as ArrayLike<number>, tn = template.attributes.normal.array as ArrayLike<number>;
    const ti = template.index!.array as ArrayLike<number>, nv = tp.length / 3;
    const positions = new Float32Array(placements.length * tp.length), normals = new Float32Array(placements.length * tp.length);
    const indices = new Uint32Array(placements.length * ti.length);
    placements.forEach((place, k) => {
        const c = Math.cos(place.angle), s = Math.sin(place.angle), o = k * tp.length;
        for (let v = 0; v < nv; v++) {
            const x = tp[v * 3], y = tp[v * 3 + 1], z = tp[v * 3 + 2], nx = tn[v * 3], ny = tn[v * 3 + 1];
            positions[o + v * 3] = place.x + x * c - y * s; positions[o + v * 3 + 1] = place.y + x * s + y * c; positions[o + v * 3 + 2] = place.z + height / 2 + z;
            normals[o + v * 3] = nx * c - ny * s; normals[o + v * 3 + 1] = nx * s + ny * c; normals[o + v * 3 + 2] = tn[v * 3 + 2];
        }
        for (let i = 0; i < ti.length; i++) indices[k * ti.length + i] = ti[i] + k * nv;
    });
    template.dispose();
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    return new THREE.Mesh(geometry, material);
}

/** A rail: a strip of box section (top and both sides) along the sampled centre line, shifted `offset` to its left. */
function buildRailStrip(points: THREE.Vector3[], offset: number, z: number, width: number, height: number, material: THREE.Material) {
    const positions: number[] = [], indices: number[] = [];
    for (let i = 0; i < points.length; i++) {
        const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)];
        const tx = b.x - a.x, ty = b.y - a.y, l = Math.hypot(tx, ty) || 1, nx = -ty / l, ny = tx / l;
        const cx = points[i].x + nx * offset, cy = points[i].y + ny * offset, base = points[i].z + z;
        for (const [side, up] of [[-1, 0], [-1, height], [1, height], [1, 0]]) positions.push(cx + nx * side * width / 2, cy + ny * side * width / 2, base + up);
        if (i > 0) {
            const p = (i - 1) * 4, q = i * 4;
            for (const [u, v] of [[0, 1], [1, 2], [2, 3]]) indices.push(p + u, p + v, q + u, p + v, q + v, q + u);
        }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    return new THREE.Mesh(geometry, material);
}

/** Continuous ribbon, sampled by distance: no overlapping discs or coplanar seams. */
function buildRibbon(curve: THREE.CatmullRomCurve3, width: number, offset: number, z: number, material: THREE.Material, skip?: (p: THREE.Vector3) => boolean, uvTile = 0, elevation?: (x: number, y: number) => number) {
    const length = curve.getLength();
    const count = Math.max(32, Math.ceil(length * 5));
    // Bridge elevation is also sampled across the ribbon where the deck is skewed to the road.
    const columns = elevation ? Math.max(1, Math.ceil(width)) : 1, row = columns + 1;
    const vertices: number[] = [], indices: number[] = [], hidden: boolean[] = [], uvs: number[] = [];
    for (let i = 0; i <= count; i++) {
        const t = curve.closed && i === count ? 0 : i / count;
        const p = curve.getPointAt(t), tangent = curve.getTangentAt(t);
        const normal = new THREE.Vector3(-tangent.y, tangent.x, 0).normalize();
        hidden.push(!!skip && skip(p));
        for (let j = 0; j <= columns; j++) {
            const across = offset + (j / columns - .5) * width;
            const x = p.x + normal.x * across, y = p.y + normal.y * across;
            vertices.push(x, y, (elevation?.(x, y) ?? p.z) + z);
            // Текстура в метрах: поперёк - расстояние от оси, вдоль - пройденный путь (шов замкнутой ленты не рвётся: i, а не t).
            if (uvTile) uvs.push(across / uvTile, (i / count) * length / uvTile);
        }
        if (i > 0 && !(hidden[i - 1] || hidden[i])) {
            for (let j = 0; j < columns; j++) {
                const n = (i - 1) * row + j;
                indices.push(n, n + row, n + 1, n + 1, n + row, n + row + 1);
            }
        }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    if (uvTile) geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'continuous-surface';
    return mesh;
}

/** Draw already-planned polygons without fitting a new curve to their seams. */
export function groundPolygons(
    polygons: Point2[][], material: THREE.Material, zAt: (x: number, y: number, polygon: number) => number, tile = 1
) {
    const positions: number[] = [], indices: number[] = [], uv: number[] = [];
    polygons.forEach((polygon, i) => {
        if (polygon.length < 3) return;
        const start = positions.length / 3;
        const faces = THREE.ShapeUtils.triangulateShape(polygon.map(p => new THREE.Vector2(p.x, p.y)), []);
        for (const p of polygon) {
            positions.push(p.x, p.y, zAt(p.x, p.y, i));
            uv.push(p.x / tile, p.y / tile);
        }
        for (const [a, b, c] of faces) indices.push(start + a, start + b, start + c);
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.receiveShadow = true;
    mesh.userData.collidable = false;
    return mesh;
}

export function worldAsphaltMaterial() {
    return applyGroundLayer(new THREE.MeshStandardMaterial({ color: 0x303b40, roughness: .96, map: asphaltTexture() }), 'asphalt');
}

function subtractRanges(range: StationRange, gaps: StationRange[]): StationRange[] {
    return gaps.reduce((parts, [left, right]) => parts.flatMap(([a, b]): StationRange[] => {
        if (b <= left || a >= right) return [[a, b]];
        const rest: StationRange[] = [];
        if (a < left) rest.push([a, left]);
        if (b > right) rest.push([right, b]);
        return rest;
    }), [range]).filter(([a, b]) => b - a > 1e-5);
}

export type PlannedRoadMesh = {
    geometry: RoadGeometry; road: number; gaps: StationRange[]; asphalt: THREE.Material;
    elevation: (x: number, y: number) => number; raised: boolean;
    clipAsphalt: (polygon: Point2[]) => Point2[][];
};

function buildPlannedRoad(group: THREE.Group, { geometry, road, gaps, asphalt, elevation, raised, clipAsphalt }: PlannedRoadMesh) {
    const profile = geometry.profiles[road], half = profile.road.width / 2;
    const shoulder = applyGroundLayer(new THREE.MeshStandardMaterial({ color: 0x858b89, roughness: .94 }), 'shoulder');
    const marking = applyGroundLayer(new THREE.MeshStandardMaterial({ color: 0xe0dfce, roughness: .85 }), 'marking');
    const asphaltPanels: Point2[][] = [], shoulders: Point2[][] = [], paint: Point2[][] = [];
    const panel = (range: StationRange, widths: [number, number], out: Point2[][], columns = 1) => {
        const stations = roadStations(profile, ...range, raised ? .25 : Infinity);
        for (let i = 1; i < stations.length; i++) {
            const a = stations[i - 1], b = stations[i];
            if (b - a <= 1e-6) continue;
            for (let j = 0; j < columns; j++) {
                const [lo, hi] = widths, w0 = lo + (hi - lo) * j / columns, w1 = lo + (hi - lo) * (j + 1) / columns;
                out.push([roadPoint(profile, a, w0), roadPoint(profile, b, w0), roadPoint(profile, b, w1), roadPoint(profile, a, w1)]);
            }
        }
    };
    for (const strip of geometry.strips[road]) {
        const [from, to] = strip.range;
        if (to - from < 1e-5) continue;
        panel(strip.range, [-half, half], asphaltPanels, raised ? Math.ceil(half * 2) : 1);
        for (const side of [-1, 1]) {
            const h = side * half;
            panel(strip.range, [Math.min(h, h + side * .2), Math.max(h, h + side * .2)], shoulders);
            const tangent = (a: Approach | undefined, fallback: number) => a
                ? a.station + a.side * a.edges[side * a.side > 0 ? 1 : 0] : fallback;
            const offset = (half - .2) * side;
            for (const range of subtractRanges([tangent(strip.start, from), tangent(strip.finish, to)], gaps)) {
                panel(range, [offset - .06, offset + .06], paint);
            }
        }
        const stop = (a: Approach | undefined, seam: number) => {
            const shape = a && geometry.junctions[a.junction];
            return shape?.approaches.every(p => p.control) ? a?.control?.station ?? seam : seam;
        };
        for (const [lo, hi] of subtractRanges([stop(strip.start, from), stop(strip.finish, to)], gaps)) {
            // Preserve the centre-line dash phase along the original road.
            const first = Math.max(0, Math.ceil((lo - 1.5) / 3));
            for (let d = .6 + first * 3; d < hi; d += 3) panel([Math.max(lo, d), Math.min(hi, d + .9)], [-.06, .06], paint);
        }
    }
    for (const [polygons, material, z, tile] of [
        [shoulders, shoulder, GROUND_LAYER_Z.shoulder, 1],
        [asphaltPanels.flatMap(clipAsphalt), asphalt, GROUND_LAYER_Z.asphalt, TILE_ASPHALT],
        [paint, marking, GROUND_LAYER_Z.marking, 1]
    ] as const) {
        if (polygons.length) group.add(groundPolygons(polygons, material, (x, y) => elevation(x, y) + z, tile));
    }
    applyShadows(group);
}

/**
 * The exact centerline a road/rail is drawn along, in the group's local
 * space - vehicles (vehicles/engine.ts) drive along this same curve.
 */
export function getLinearFeatureCurve(group: THREE.Object3D) {
    return makePathCurve(toPointList(group.userData.points), !!group.userData.closed);
}

/** Height of the surface a vehicle rolls on, above the route's origin. */
export function getLinearFeatureSurfaceHeight(group: THREE.Object3D) {
    return group.userData.featureKind === 'rail' ? 0.19 : GROUND_LAYER_Z.asphalt;
}

export function rebuildLinearFeature(group: THREE.Group) {
    clearGeneratedChildren(group);

    const featureKind = group.userData.featureKind === 'rail' ? 'rail' : 'road';
    const points = toPointList(group.userData.points);
    const closed = !!group.userData.closed;
    const curve = makePathCurve(points, closed);

    if (featureKind === 'road' && group.userData.roadStyle === 'path') {
        // Пешеходная дорожка и тротуар: гладкая лента с тёмной каймой, без разметки и обочины (раньше это была копия дороги:
        // бежевый асфальт с тире и белыми линиями, которые просвечивали сквозь дорожку).
        const width = Number(group.userData.roadWidth) || 1.6;
        const kerb = applyGroundLayer(new THREE.MeshStandardMaterial({ color: 0xa79c80, roughness: 0.96 }), 'path');
        const surface = applyGroundLayer(new THREE.MeshStandardMaterial({ color: 0xc9bd9c, roughness: 0.95, map: pavingTexture() }), 'path');
        for (const side of [-1, 1]) group.add(buildRibbon(curve, .12, side * (width / 2 + .06), GROUND_LAYER_Z.path, kerb));
        group.add(buildRibbon(curve, width, 0, GROUND_LAYER_Z.path, surface, undefined, surface.map ? TILE_PAVING : 0));
    } else if (featureKind === 'road') {
        const width = Number(group.userData.roadWidth) || 3.2;
        const shoulderMaterial = applyGroundLayer(new THREE.MeshStandardMaterial({ color: 0x858b89, roughness: 0.94 }), 'shoulder');
        const asphaltMaterial = applyGroundLayer(new THREE.MeshStandardMaterial({ color: 0x303b40, roughness: 0.96, map: asphaltTexture() }), 'asphalt');
        const markingMaterial = applyGroundLayer(new THREE.MeshStandardMaterial({ color: 0xe0dfce, roughness: 0.85 }), 'marking');
        // Junctions and level crossings are covered by their own asphalt: no lines run through them.
        const gaps = (group.userData.markingGaps ?? []) as MarkingGap[];
        const inGap = (p: THREE.Vector3) => gaps.some(g => (p.x - g.x) * (p.x - g.x) + (p.y - g.y) * (p.y - g.y) < g.r * g.r);
        const elevation = group.userData.roadElevation as ((x: number, y: number) => number) | undefined;
        group.add(buildRibbon(curve, width + 0.4, 0, GROUND_LAYER_Z.shoulder, shoulderMaterial, undefined, 0, elevation));
        group.add(buildRibbon(curve, width, 0, GROUND_LAYER_Z.asphalt, asphaltMaterial, undefined, asphaltMaterial.map ? TILE_ASPHALT : 0, elevation));
        for (const side of [-1, 1]) {
            // Реальная разметка: краевая линия 12 см, осевая - штрих 0.9 м через 3 м, тоже 12 см (раньше 4.5 и 5.5 см: нитка на дороге).
            group.add(buildRibbon(curve, 0.12, side * (width / 2 - 0.2), GROUND_LAYER_Z.marking, markingMaterial, gaps.length ? inGap : undefined, 0, elevation));
        }
        const length = curve.getLength(), dashVertices: number[] = [], dashIndices: number[] = [];
        for (let distance = 0.6; distance + 0.9 < length; distance += 3.0) {
            const p0 = curve.getPointAt(distance / length);
            const p1 = curve.getPointAt((distance + 0.9) / length);
            if (gaps.length && (inGap(p0) || inGap(p1))) continue;
            const tangent = p1.clone().sub(p0);
            const normal = new THREE.Vector3(-tangent.y, tangent.x, 0).normalize();
            const n = dashVertices.length / 3;
            for (const p of [p0, p1]) for (const side of [-1, 1]) {
                const x = p.x + side * .06 * normal.x, y = p.y + side * .06 * normal.y;
                dashVertices.push(x, y, (elevation?.(x, y) ?? p.z) + GROUND_LAYER_Z.marking);
            }
            dashIndices.push(n, n + 2, n + 1, n + 1, n + 2, n + 3);
        }
        // Осевая разметка: плоские штрихи одной геометрией.
        if (dashIndices.length) {
            const geometry = new THREE.BufferGeometry();
            geometry.setAttribute('position', new THREE.Float32BufferAttribute(dashVertices, 3));
            geometry.setIndex(dashIndices);
            geometry.computeVertexNormals();
            group.add(new THREE.Mesh(geometry, markingMaterial));
        }
    } else {
        const ballastMaterial = new THREE.MeshStandardMaterial({ color: 0x8b7355, roughness: 0.95, metalness: 0.01 });
        const sleeperMaterial = new THREE.MeshStandardMaterial({ color: 0x5b4636, roughness: 0.95, metalness: 0.02 });
        const railMaterial = new THREE.MeshStandardMaterial({ color: 0xbfc7d5, roughness: 0.3, metalness: 0.9, side: THREE.DoubleSide });

        // Настоящая колея 1520 мм, шпала 2.7 м через 0.55 м, балласт 3.2 м (RAIL_WIDTH раскладки). Рельсы - две ленты, шпалы - одна
        // геометрия: раньше рельс собирался из цилиндров по 0.5 м, и путь в 600 м давал тысячи мешей.
        const ballast = buildRibbon(curve, 3.2, 0, 0.07, ballastMaterial);
        ballast.name = 'Балласт'; group.add(ballast);
        const length = curve.getLength(), samples = Math.max(8, Math.ceil(length / 2));
        const points = curve.getSpacedPoints(samples);
        for (const side of [-1, 1]) group.add(buildRailStrip(points, side * 0.795, 0.1, 0.07, 0.09, railMaterial));
        const sleepers: BoxPlacement[] = [];
        for (let distance = 0.3; distance < length; distance += 0.55) {
            const u = distance / length, p = curve.getPointAt(u), tangent = curve.getTangentAt(u);
            sleepers.push({ x: p.x, y: p.y, z: p.z + 0.04, angle: Math.atan2(tangent.y, tangent.x) });
        }
        group.add(buildBoxBatch(0.22, 2.7, 0.08, sleepers, sleeperMaterial));
    }

    applyShadows(group);
    // One mesh per material instead of a mesh per dash or sleeper: a road that is rebuilt (a saved scene, the editor) must not
    // fall back to thousands of draw calls.
    batchStaticMeshes(group);
}

/** A disc of road where the markings stop (a junction or a level crossing). */
export type MarkingGap = { x: number; y: number; r: number };

export function createRoadMesh(options: SceneObjectOptions & { markingGaps?: MarkingGap[]; roadStyle?: 'road' | 'path'; elevation?: (x: number, y: number) => number; planned?: PlannedRoadMesh } = {}) {
    const group = setCommonMeta(new THREE.Group(), OBJECT_TYPE.ROAD, {
        supportsPoints: true,
        points: toPointList(options.points),
        closed: !!options.closed,
        featureKind: 'road',
        roadWidth: options.roadWidth ?? 3.2,
        markingGaps: options.markingGaps ?? [],
        roadStyle: options.roadStyle ?? 'road',
        roadElevation: options.elevation,
        collidableRadius: 1.75
    });
    if (options.planned) buildPlannedRoad(group, options.planned);
    else rebuildLinearFeature(group);
    return group;
}

export function createRailwayMesh(options: SceneObjectOptions = {}) {
    const group = setCommonMeta(new THREE.Group(), OBJECT_TYPE.RAILWAY, {
        supportsPoints: true,
        points: toPointList(options.points),
        closed: !!options.closed,
        featureKind: 'rail',
        collidableRadius: 1.35
    });
    rebuildLinearFeature(group);
    return group;
}

export function updateLinearFeaturePoints(object: THREE.Object3D, points: ScenePathPoint[]) {
    const group = object as THREE.Group;
    if (!group.userData.supportsPoints) return false;
    group.userData.points = toPointList(points);
    rebuildLinearFeature(group);
    return true;
}
