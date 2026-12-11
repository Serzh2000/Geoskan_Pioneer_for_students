import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { PILOT_STEP_SECONDS } from '../public/modules/environment/kudrovo/behavior-pilot.js';
import { createEmptyPilotLandscape, createPilotLandscape, defaultPilotSeed } from '../public/modules/environment/kudrovo/behavior-runtime.js';
import type { Plan } from '../public/modules/environment/kudrovo/plan.js';
import type { XY } from '../public/modules/environment/kudrovo/spatial.js';
import { distanceToSegment, insidePolygon, segmentCrossing, type Point2 } from '../public/modules/environment/training/geography.js';
import street from '../public/assets/models/props/street-ru-v1.mesh.json';
import yard from '../public/assets/models/props/yard-ru-v1.mesh.json';

const plan = JSON.parse(readFileSync(new URL('../public/assets/maps/kudrovo/kudrovo-plan.json', import.meta.url), 'utf8')) as Plan;
type KitPart = { material: string; position: number[]; index: number[] };
type FixtureKind = 'stop' | 'bench';

function clipHeight(vertices: THREE.Vector3[], height: number, below: boolean) {
    const result: THREE.Vector3[] = [];
    for (const [i, b] of vertices.entries()) {
        const a = vertices[(i + vertices.length - 1) % vertices.length];
        const inA = below ? a.z <= height : a.z >= height;
        const inB = below ? b.z <= height : b.z >= height;
        if (inA !== inB) result.push(a.clone().lerp(b, (height - a.z) / (b.z - a.z)));
        if (inB) result.push(b);
    }
    return result;
}

function bodyHeightFaces(parts: KitPart[]) {
    return parts.flatMap(({ material, position, index }) => {
        const vertex = (i: number) => new THREE.Vector3().fromArray(position, i * 3);
        const triangles = [];
        for (let i = 0; i < index.length; i += 3) {
            const triangle = [vertex(index[i]), vertex(index[i + 1]), vertex(index[i + 2])];
            // Test the body from above the walkable concrete base through shoulder height.
            const path = clipHeight(clipHeight(triangle, .10, false), 1.75, true);
            if (path.length < 3) continue;
            triangles.push({ material, path, bounds: new THREE.Box2().setFromPoints(path.map(p => new THREE.Vector2(p.x, p.y))),
                borders: path.map((v, k) => [path[(k + path.length - 1) % path.length], v] as const) });
        }
        return triangles;
    });
}

function touches(start: Point2, end: Point2, radius: number, face: ReturnType<typeof bodyHeightFaces>[number]) {
    const { min, max } = face.bounds;
    if (Math.max(start.x, end.x) < min.x - radius || Math.min(start.x, end.x) > max.x + radius ||
        Math.max(start.y, end.y) < min.y - radius || Math.min(start.y, end.y) > max.y + radius) return false;
    return insidePolygon(start, face.path) || insidePolygon(end, face.path) || face.borders.some(([a, b]) =>
        segmentCrossing(start, end, a, b) || Math.min(distanceToSegment(start, a, b), distanceToSegment(end, a, b),
            distanceToSegment(a, start, end), distanceToSegment(b, start, end)) < radius - 1e-6);
}

function furniture(root: THREE.Group, [x, y]: XY) {
    const fixtures: { kind: FixtureKind; center: THREE.Vector3; inverse: THREE.Matrix4 }[] = [];
    const matrix = new THREE.Matrix4();
    root.updateMatrixWorld(true);
    root.traverse(node => {
        const kind: unknown = node.userData.streetKind;
        if (!(node instanceof THREE.InstancedMesh) || (kind !== 'stop' && kind !== 'bench')) return;
        for (let index = 0; index < node.count; index++) {
            node.getMatrixAt(index, matrix);
            matrix.premultiply(node.matrixWorld);
            const center = new THREE.Vector3().setFromMatrixPosition(matrix);
            if (Math.hypot(center.x - x, center.y - y) <= 78) fixtures.push({ kind, center, inverse: matrix.clone().invert() });
        }
    });
    return fixtures;
}

test('the actual shelters and benches leave clear pedestrian routes for ten minutes', () => {
    const saved = globalThis.document;
    Object.defineProperty(globalThis, 'document', { configurable: true, value: {
        createElement: () => ({ getContext: () => null }), createElementNS: () => new EventTarget(),
    } });
    try {
        const empty = createEmptyPilotLandscape(plan), populated = createPilotLandscape(plan, defaultPilotSeed);
        const { site } = empty, fixtures = furniture(empty.landscape, site.center);
        const placement = (fixture: (typeof fixtures)[number]) => [fixture.kind, fixture.inverse.toArray()];
        expect(furniture(populated.landscape, site.center).map(placement)).toEqual(fixtures.map(placement));
        expect(fixtures.filter(fixture => fixture.kind === 'bench').length).toBeGreaterThan(1);
        expect(fixtures.some(fixture => fixture.kind === 'stop' &&
            Math.hypot(fixture.center.x - site.stop[0], fixture.center.y - site.stop[1]) < 3)).toBe(true);
        const faces = { stop: bodyHeightFaces(street.assets.BusStop), bench: bodyHeightFaces(yard.assets.Bench) };
        const { pilot } = populated;
        const reached = new Set<number>(), moved = new Set<number>(), seated = new Set<number>();
        const a = new THREE.Vector3(), b = new THREE.Vector3();
        for (let i = 0; i < Math.round(600 / PILOT_STEP_SECONDS); i++) {
            const before = pilot.frame, frame = pilot.step(PILOT_STEP_SECONDS);
            for (const [index, person] of frame.people.entries()) for (const fixture of fixtures) {
                if (Math.hypot(person.x - fixture.center.x, person.y - fixture.center.y) > 4) continue;
                const prior = before.people[index];
                if (fixture.kind === 'stop' && person.activity === 'bus_stop') {
                    if (person.state === 'waiting') reached.add(person.id);
                    if (person.speed > .25) moved.add(person.id);
                }
                a.set(prior.x, prior.y, prior.z).applyMatrix4(fixture.inverse);
                b.set(person.x, person.y, person.z).applyMatrix4(fixture.inverse);
                const takingSeat = fixture.kind === 'bench' && site.bench && site.benchAccess &&
                    Math.hypot(fixture.center.x - site.bench[0], fixture.center.y - site.bench[1]) < .01 &&
                    (person.routeId === site.benchAccess.id || prior.routeId === site.benchAccess.id);
                // The reserved approach leads to this seat. Other residents still have to clear the bench.
                if (takingSeat) {
                    if (person.clip === 'sit') seated.add(person.id);
                    continue;
                }
                const hit = faces[fixture.kind].find(face => touches(a, b, person.radius, face));
                if (hit) throw new Error(`${frame.time.toFixed(3)} s, resident ${person.id} (${person.activity}) reached ${fixture.kind} ${hit.material}`);
            }
        }
        expect(reached.size).toBe(2);
        expect(moved.size).toBe(2);
        expect(seated.size).toBe(2);
        expect(pilot.frame.time).toBe(600);
    } finally {
        Object.defineProperty(globalThis, 'document', { configurable: true, value: saved });
    }
}, 30000);
