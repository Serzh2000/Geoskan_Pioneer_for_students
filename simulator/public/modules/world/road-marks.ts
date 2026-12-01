import * as THREE from 'three';
import { mergeStreetColors, streetKit } from '../environment/obstacles/street-ru.js';
import { groundPolygons } from '../environment/obstacles/linear.js';
import type { SignalHead } from './signals.js';
import { applyGroundLayer, GROUND_LAYER_Z } from '../environment/ground/layers.js';
import type { RoadSurfaceAt } from './roads.js';
import type { Crossing } from './walknet.js';
import { stripePolygon, type PaintStripe } from './junctions.js';
import type { Point2 } from '../environment/training/geography.js';

/*
 * Stop lines come from signal approaches. Zebra paint and signs come from the crossings in the walk graph.
 * The paint is flat and uses the layer above both asphalt markings and paths.
 */
// Astra's -Y sign face becomes -X, opposite the approach heading.
const crossingSign = mergeStreetColors(streetKit.assets.SignCrosswalk).rotateZ(-Math.PI / 2);
const signMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .5, metalness: .3 });

export interface RoadMarks { group: THREE.Group; stopLines: number; zebraStripes: number; signs: number; dispose(): void }

export function createRoadMarks(
    heads: ReadonlyArray<SignalHead>, crossings: ReadonlyArray<Crossing>,
    groundAt: (x: number, y: number) => number, surfaceAt: RoadSurfaceAt
): RoadMarks {
    const group = new THREE.Group();
    group.name = 'Разметка перекрёстков'; group.userData.collidable = false;
    const marks: THREE.Matrix4[] = [], signMatrices: THREE.Matrix4[] = [];
    const polygons: Point2[][] = [], owners: string[] = [];
    const up = new THREE.Vector3(0, 0, 1), one = new THREE.Vector3(1, 1, 1), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
    const zAt = (roadId: string, x: number, y: number) =>
        Math.max(GROUND_LAYER_Z.crossing, surfaceAt(roadId, x, y) + GROUND_LAYER_Z.crossing - GROUND_LAYER_Z.asphalt);
    const draw = (road: string, stripe: PaintStripe) => {
        const { x, y, heading, depth, width, pieces } = stripe;
        const z = zAt(road, x, y), outline = stripePolygon(stripe);
        if (pieces || outline.some(p => Math.abs(zAt(road, p.x, p.y) - z) > .001)) {
            for (const poly of pieces ?? [outline]) { polygons.push(poly); owners.push(road); }
            return;
        }
        q.setFromAxisAngle(up, heading);
        p.set(x, y, z); s.set(depth, width, 1);
        marks.push(new THREE.Matrix4().compose(p, q, s));
    };
    let stopLines = 0, zebraStripes = 0, signs = 0;
    for (const head of heads) {
        draw(head.roadId, head.paint); stopLines++;
    }
    for (const crossing of crossings) {
        for (const stripe of crossing.stripes) {
            draw(crossing.roadId, stripe); zebraStripes++;
        }
        if (crossing.sign) {
            const { x, y, heading } = crossing.sign;
            p.set(x, y, groundAt(x, y) + surfaceAt(crossing.roadId, x, y) - GROUND_LAYER_Z.asphalt);
            q.setFromAxisAngle(up, heading);
            signMatrices.push(new THREE.Matrix4().compose(p, q, one)); signs++;
        }
    }
    const paint = applyGroundLayer(new THREE.MeshStandardMaterial({ color: 0xe8e6d8, roughness: .85 }), 'crossing');
    const instanced = (geometry: THREE.BufferGeometry, material: THREE.Material, matrices: THREE.Matrix4[], name: string, shadow = false) => {
        if (!matrices.length) return;
        const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
        matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
        mesh.instanceMatrix.needsUpdate = true; mesh.frustumCulled = false; mesh.castShadow = shadow; mesh.receiveShadow = !shadow;
        mesh.name = name; mesh.userData = { collidable: false, sharedGeometry: geometry === crossingSign };
        group.add(mesh);
    };
    const plane = new THREE.PlaneGeometry(1, 1);
    instanced(plane, paint, marks, 'Разметка: стоп-линии и зебры');
    const clipped = polygons.length ? groundPolygons(polygons, paint, (x, y, i) => zAt(owners[i], x, y)) : undefined;
    if (clipped) group.add(clipped);
    instanced(crossingSign, signMaterial, signMatrices, 'Знаки: «пешеходный переход»', true);
    return { group, stopLines, zebraStripes, signs, dispose() {
        group.children.forEach(child => { if (child instanceof THREE.InstancedMesh) child.dispose(); });
        clipped?.geometry.dispose(); plane.dispose(); paint.dispose(); group.clear();
    } };
}
