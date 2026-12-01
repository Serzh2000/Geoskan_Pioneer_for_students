import * as THREE from 'three';
import { GROUND_LAYER_Z, layerMaterial, type GroundLayer } from '../ground/layers.js';
import { analyzeRoads } from '../../world/roads.js';
import { boundsOverlap, clipPolygon, distanceToPolygon, polygonBounds, polygonsNear, quad, segmentNearPolygon, subtractPolygon } from './decal-geometry.js';
import type { Point2 } from './geography.js';
import type { TrainingLayout, TrainingProp } from './layout.js';
import { footprintRect } from './settlement-policy.js';
import { terrainTriangles, type TerrainPoint, type TerrainMesh } from './terrain-mesh.js';
import { flatPolygon } from './world-surfaces.js';
import { contourInLessonReserve } from './lesson-reserve.js';
import { TRAINING_TREE_BOUNDS } from '../obstacles/trees-ru.js';

export type Decal = {
    points: Point2[]; pass: 'world' | 'town'; color: number; layer: GroundLayer; owner?: Decal; draped?: boolean;
    z: number;
};

export function decalsCompatible(a: Decal, b: Decal): boolean {
    if (a.owner === b || b.owner === a) return true;
    // District fill is the background of every residential surface.
    return (a.layer === 'fill') !== (b.layer === 'fill') && a.layer !== 'field' && b.layer !== 'field';
}

export function createDecalPlan(layout: TrainingLayout, terrain: TerrainMesh) {
    const decals: Decal[] = [], bounds: ReturnType<typeof polygonBounds>[] = [];
    const draw: Array<() => void> = [];
    const strips: Array<() => void> = [];
    const solids = layout.objects.filter(o => o.radius > 0 && o.type !== 'aruco' && o.type !== 'pad')
        .map(o => {
            const radius = o.type === 'tree' ? (TRAINING_TREE_BOUNDS[o.variant ?? 0]?.trunk ?? o.radius / o.scale) * o.scale : o.radius;
            const rect = footprintRect(o), polygon = rect && quad(rect, Math.atan2(rect.s, rect.c), rect.hw, rect.hd);
            const bounds = polygon ? polygonBounds(polygon) : { x0: o.x - radius, x1: o.x + radius, y0: o.y - radius, y1: o.y + radius };
            return { o, polygon, bounds, radius };
        });
    const roads = analyzeRoads(layout.paths).roads.map(road => ({ ...road, kind: 'road' }));
    const ribbons = [
        ...layout.paths.map(path => ({ ...path, margin: path.kind === 'rail' ? path.width : path.width / 2 + .4 })),
        ...roads.map(path => ({ ...path, margin: path.width / 2 + .4 })),
        ...layout.water.filter(w => w.kind === 'river').map(path => ({ ...path, margin: path.width * .53 + 1.1 }))
    ].flatMap(path => path.points.slice(1).map((b, i) => {
        const a = path.points[i];
        return { a, b, box: polygonBounds([a, b]), margin: path.margin };
    }));
    const lakes = layout.water.filter(w => w.kind === 'lake').map(w => ({ points: w.points, box: polygonBounds(w.points) }));

    const clear = (points: Point2[], owner?: TrainingProp) => {
        const box = polygonBounds(points);
        return !contourInLessonReserve(points) && !ribbons.some(r => boundsOverlap(box, r.box, r.margin) && segmentNearPolygon(r.a, r.b, points, r.margin)) &&
            !lakes.some(l => boundsOverlap(box, l.box, 1) && polygonsNear(points, l.points, 1)) &&
            !solids.some(s => s.o !== owner && boundsOverlap(box, s.bounds, .2) &&
                (s.polygon ? polygonsNear(points, s.polygon, .2) : distanceToPolygon(s.o, points) < s.radius));
    };

    const reserve = (detail: THREE.Group, data: Omit<Decal, 'z'>, paint: Point2[][] = []): Decal | undefined => {
        const entry: Decal = { ...data, z: GROUND_LAYER_Z[data.layer] };
        const box = polygonBounds(entry.points);
        if (contourInLessonReserve(entry.points) || terrain.outside(box)) return;
        let pieces = [entry.points];
        for (const [i, other] of decals.entries()) {
            if (decalsCompatible(entry, other) || !boundsOverlap(box, bounds[i])) continue;
            if (entry.layer === 'strip') pieces = pieces.flatMap(piece => subtractPolygon(piece, other.points));
            else if (clipPolygon(entry.points, other.points).length) return;
        }
        if (!pieces.length) return;
        if (!entry.draped && terrain.maxHeight(entry.points) > GROUND_LAYER_Z.terrain + .001) return;
        for (const points of pieces) {
            const decal = { ...entry, points };
            decals.push(decal);
            bounds.push(polygonBounds(points));
            draw.push(() => {
                if (decal.draped) {
                    const vertices: number[] = [];
                    for (const patch of terrainTriangles(terrain, points)) {
                        const push = (p: TerrainPoint) => vertices.push(p.x, p.y, p.z + decal.z - GROUND_LAYER_Z.terrain);
                        for (let i = 1; i < patch.length - 1; i++) { push(patch[0]); push(patch[i]); push(patch[i + 1]); }
                    }
                    const geometry = new THREE.BufferGeometry();
                    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
                    geometry.computeVertexNormals();
                    const mesh = new THREE.Mesh(geometry, layerMaterial(decal.color, decal.layer));
                    mesh.receiveShadow = true; mesh.userData.collidable = false; detail.add(mesh);
                } else if (paint.length) addPaintedPolygon(detail, points, decal.color, decal.layer, decal.z, paint);
                else detail.add(flatPolygon(points, decal.color, decal.z, decal.layer));
            });
            if (entry.layer !== 'strip') return decal;
        }
        return entry;
    };

    return { decals, clear, reserve, drawLater: (render: () => void) => draw.push(render),
        planStrip: (place: () => void) => strips.push(place),
        finish() { for (const place of strips) place(); },
        render() { for (const render of draw) render(); }
    };
}

export type DecalPlan = ReturnType<typeof createDecalPlan>;

/** The paint occupies cut-outs in the base, with one visible face and the same layer rank. */
export function addPaintedPolygon(
    group: THREE.Group, points: Point2[], color: number, layer: GroundLayer, z: number, paint: Point2[][]
) {
    let base = [points];
    for (const stroke of paint) {
        for (const piece of base) {
            const visible = clipPolygon(piece, stroke);
            if (visible.length) group.add(flatPolygon(visible, 0xe0ddc8, z, layer, .9, THREE.FrontSide));
        }
        base = base.flatMap(piece => subtractPolygon(piece, stroke));
    }
    for (const piece of base) group.add(flatPolygon(piece, color, z, layer, .9, THREE.FrontSide));
}
