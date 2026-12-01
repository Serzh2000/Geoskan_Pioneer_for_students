import * as THREE from 'three';
import { clipPolygon, quad } from '../public/modules/environment/training/decal-geometry.js';
import { distanceToPolygon, distanceToSegment, type Point2 } from '../public/modules/environment/training/geography.js';
import { GROUND_LAYER_Z } from '../public/modules/environment/ground/layers.js';
import { generateTrainingLayout } from '../public/modules/environment/training/layout.js';
import { addWorldSurfaces } from '../public/modules/environment/training/world-surfaces.js';
import type { WorldPath } from '../public/modules/environment/training/world-plan.js';
import { junctionWalkways, roadCells, roadGeometry, stripePolygon } from '../public/modules/world/junctions.js';
import { createRoadMarks } from '../public/modules/world/road-marks.js';
import { analyzeRoads, crossPolylines, projectOnPolyline, roadSurfaceOf } from '../public/modules/world/roads.js';
import { createTraffic } from '../public/modules/world/traffic.js';
import { buildWalkNet } from '../public/modules/world/walknet.js';

function fixture(angle: number, t: boolean, turn = 0, reverse = false) {
    const layout = generateTrainingLayout({ profile: 'markers', size: 320 });
    const east = (distance: number, across = 0): Point2 => ({
        x: distance * Math.cos(turn) - across * Math.sin(turn),
        y: distance * Math.sin(turn) + across * Math.cos(turn)
    });
    const branch = (distance: number): Point2 => east(distance * Math.cos(angle), distance * Math.sin(angle));
    const path = (id: string, kind: WorldPath['kind'], width: number, points: Point2[]): WorldPath =>
        ({ id, kind, width, label: id, points: reverse ? points.slice().reverse() : points });
    const width = t ? 7 : 10, sideWidth = t ? 4.5 : 6;
    layout.paths = [
        { ...path('main', 'road', width, [east(-140), east(140)]), hierarchy: 'collector' },
        { ...path('side', 'road', sideWidth, [branch(t ? 0 : -140), branch(140)]), hierarchy: t ? 'lane' : 'street' },
        path(reverse ? 'walk-main-b' : 'walk-main-a', 'footpath', 1.6, [east(-140, width / 2 + 1.6), east(140, width / 2 + 1.6)]),
        path(reverse ? 'walk-main-a' : 'walk-main-b', 'footpath', 1.6, [east(-140, -width / 2 - 1.6), east(140, -width / 2 - 1.6)])
    ];
    layout.water = [];
    layout.objects = [];
    return layout;
}

function triangles(poly: Point2[]): Point2[][] {
    return THREE.ShapeUtils.triangulateShape(poly.map(p => new THREE.Vector2(p.x, p.y)), []).map(face => face.map(i => poly[i]));
}

function touch(a: Point2[], b: Point2[]): boolean {
    return a.some(p => distanceToPolygon(p, b) < 1e-5)
        || b.some(p => distanceToPolygon(p, a) < 1e-5)
        || crossPolylines([...a, a[0]], [...b, b[0]]).length > 0;
}

describe('shared junction geometry', () => {
    test.each([[90, true], [55, true], [90, false], [30, false]] as const)(
        'fits a %i degree junction and its markings (T = %s)', (degrees, t) => {
            for (const [turn, reverse] of [[0, false], [.72, true]] as const) {
                const layout = fixture(degrees * Math.PI / 180, t, turn, reverse);
                const plan = analyzeRoads(layout.paths), geometry = roadGeometry(plan);
                const traffic = createTraffic(layout.paths, { seed: 9, count: 0 }), walk = buildWalkNet(layout);
                expect(plan.junctions).toHaveLength(1);
                const [junction] = geometry.junctions;
                expect(junction.approaches).toHaveLength(t ? 3 : 4);
                expect(junction.patches).toHaveLength(1);
                const [patch] = junction.patches;
                const faces = triangles(patch);
                expect(faces.length).toBeGreaterThan(4);
                for (const [a, b, c] of faces) {
                    expect(Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x))).toBeGreaterThan(1e-8);
                }
                for (let i = 0; i < patch.length; i++) for (let j = i + 2; j < patch.length; j++) {
                    if (i === 0 && j === patch.length - 1) continue;
                    expect(crossPolylines([patch[i], patch[i + 1]], [patch[j], patch[(j + 1) % patch.length]])).toHaveLength(0);
                }
                const corners = junction.corners.filter(c => c.radius);
                expect(corners).toHaveLength(t ? 2 : 4);
                for (const corner of corners) {
                    const radius = corner.radius!;
                    expect(radius).toBe(t ? 3 : 6);
                    for (const [i, p] of corner.points.entries()) {
                        expect(Math.hypot(p.x - corner.centre!.x, p.y - corner.centre!.y)).toBeCloseTo(radius, 6);
                        if (i) expect(radius - distanceToSegment(corner.centre!, corner.points[i - 1], p)).toBeLessThanOrEqual(.020001);
                    }
                }
                expect(traffic.signals.signals.map(s => s.groups)).toEqual([2]);
                const heads = traffic.signals.heads;
                expect(heads).toHaveLength(junction.approaches.length);
                const paving = junctionWalkways(plan).walks.flatMap(({ sections }) =>
                    sections.slice(1).map((b, i) => [sections[i].inner, b.inner, b.outer, sections[i].outer]));
                const marks = createRoadMarks(heads, walk.crossings, () => 0, roadSurfaceOf(layout.paths, layout.bridges));
                const paint = marks.group.children[0] as THREE.InstancedMesh;
                const matrix = new THREE.Matrix4();
                const rendered = (i: number) => {
                    paint.getMatrixAt(i, matrix);
                    return quad({ x: 0, y: 0 }, 0, .5, .5).map(p => new THREE.Vector3(p.x, p.y, 0).applyMatrix4(matrix));
                };
                for (const [i, head] of heads.entries()) {
                    const approach = geometry.approaches.get(head.approachId)!;
                    const road = plan.roads[approach.road], control = approach.control!;
                    expect(control.stop.depth).toBe(.4);
                    expect(control.stop.width).toBeCloseTo(road.width / 2 - .31, 7);
                    const stop = rendered(i);
                    for (const p of stop) {
                        const hit = projectOnPolyline(road.points, road.lengths, p);
                        const across = Math.sin(head.heading) * (p.x - hit.x) - Math.cos(head.heading) * (p.y - hit.y);
                        expect(across).toBeGreaterThanOrEqual(-1e-5);
                        expect(across).toBeLessThanOrEqual(road.width / 2 - .31 + 1e-5);
                    }
                    expect(touch(stop, patch)).toBe(false);
                    for (let n = 0; n < i; n++) expect(touch(stop, rendered(n))).toBe(false);
                    const post = quad(head, head.heading, .18, .18);
                    expect(post.every(p => paving.some(tile => distanceToPolygon(p, tile) <= 1e-5))).toBe(true);
                    for (const poly of [...faces, ...geometry.strips.flatMap((list, r) => list.flatMap(s => roadCells(geometry.profiles[r], ...s.range)))]) {
                        expect(clipPolygon(post, poly)).toHaveLength(0);
                    }
                    expect(touch(post, stop)).toBe(false);
                    expect((head.x - head.stop.x) * Math.cos(head.heading) + (head.y - head.stop.y) * Math.sin(head.heading)).toBeLessThan(0);
                    const cross = walk.crossings.find(c => c.approachId === head.approachId)!;
                    expect(cross).toBeDefined();
                    expect(Math.hypot(cross.a.x - cross.b.x, cross.a.y - cross.b.y)).toBeCloseTo(road.width);
                    const gap = Math.abs(control.station - (control.crossing!.range[0] + control.crossing!.range[1]) / 2) - 2 - .4;
                    expect(gap).toBeCloseTo(2, 6);
                }
                let index = marks.stopLines;
                for (const c of walk.crossings) for (const stripe of c.stripes) {
                    const road = plan.roads.find(r => r.id === c.roadId)!;
                    expect(stripe.depth).toBe(4);
                    expect(stripe.width).toBe(.4);
                    const paint = rendered(index++);
                    for (const [i, a] of paint.entries()) {
                        const b = paint[(i + 1) % paint.length];
                        for (let k = 0; k <= 4; k++) {
                            const p = { x: a.x + (b.x - a.x) * k / 4, y: a.y + (b.y - a.y) * k / 4 };
                            expect(projectOnPolyline(road.points, road.lengths, p).d).toBeLessThanOrEqual(road.width / 2 + .05);
                        }
                    }
                    expect(touch(paint, patch)).toBe(false);
                }
                marks.dispose();
            }
        }
    );

    it('gives the joined asphalt one surface at the patch and each seam', () => {
        const layout = fixture(Math.PI / 2, false), group = new THREE.Group();
        layout.turnarounds = [{ x: 140, y: 0, r: 8, roadId: 'main' }];
        const [junction] = roadGeometry(analyzeRoads(layout.paths)).junctions;
        addWorldSurfaces(group, layout);
        group.updateMatrixWorld(true);
        const hit = ({ x, y }: Point2) => {
            const ray = new THREE.Raycaster(new THREE.Vector3(x, y, 10), new THREE.Vector3(0, 0, -1));
            return ray.intersectObject(group).filter(i => Math.abs(i.point.z - GROUND_LAYER_Z.asphalt) < 1e-5);
        };
        expect(hit({ x: .17, y: .26 })).toHaveLength(1);
        for (const seam of junction.seams) {
            const [a, b] = seam.points, x = .57 * a.x + .43 * b.x, y = .57 * a.y + .43 * b.y;
            const length = Math.hypot(x, y);
            expect(hit({ x: x - .01 * x / length, y: y - .01 * y / length })).toHaveLength(1);
            expect(hit({ x: x + .01 * x / length, y: y + .01 * y / length })).toHaveLength(1);
        }
        for (const x of [146, -142]) {
            const cap = new THREE.Raycaster(new THREE.Vector3(x, .2, 10), new THREE.Vector3(0, 0, -1))
                .intersectObject(group).filter(i => Math.abs(i.point.z - GROUND_LAYER_Z.patchAsphalt) < 1e-5);
            expect(cap).toHaveLength(1);
        }
    });

    it('joins the paving and keeps one asphalt layer around both ring seams in city seed 3', () => {
        const layout = generateTrainingLayout({ profile: 'city', seed: 3 });
        const plan = analyzeRoads(layout.paths), paving = junctionWalkways(plan);
        const group = new THREE.Group();
        addWorldSurfaces(group, layout);
        group.updateMatrixWorld(true);
        const hit = (p: Point2) => new THREE.Raycaster(new THREE.Vector3(p.x, p.y, 10), new THREE.Vector3(0, 0, -1))
            .intersectObject(group).flatMap(({ object }) =>
                object instanceof THREE.Mesh && !Array.isArray(object.material) ? [object.material as THREE.Material] : []);
        const towards = (a: Point2, b: Point2, t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
        const near = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y) < 1e-5;
        const approaches = paving.walks.filter(w => !w.id.startsWith('walk-corner-'));
        for (const site of [{ x: -156, y: 8, ring: 'city-ring0' }, { x: -160, y: -12, ring: 'city-ring1' }]) {
            const index = plan.junctions.findIndex(p => Math.hypot(p.x - site.x, p.y - site.y) < 1.5);
            expect(index).toBeGreaterThanOrEqual(0);
            const ring = plan.roads.find(r => r.id === site.ring)!;
            expect(ring.closed).toBe(true);
            const asphalt = hit(towards(ring.points[0], plan.junctions[index], .31))
                .filter(m => ['asphalt', 'patchAsphalt', 'patchShoulder'].includes(m.userData.groundLayer));
            expect(asphalt.map(m => m.userData.groundLayer)).toEqual(['asphalt']);
            const ringSurface = group.children.find(o => o.userData.worldPathId === site.ring)!.children
                .find(o => o instanceof THREE.Mesh && o.material.userData.groundLayer === 'asphalt') as THREE.Mesh;
            expect(asphalt[0]).toBe(ringSurface.material);
            const corners = paving.walks.filter(w => w.id.startsWith(`walk-corner-${index}:`));
            expect(corners.length).toBeGreaterThanOrEqual(3);
            for (const corner of corners) {
                for (const [seam, next] of [[corner.sections[0], corner.sections[1]], [corner.sections.at(-1)!, corner.sections.at(-2)!]]) {
                    const adjoining = approaches.flatMap(({ sections }) =>
                        [[sections[0], sections[1]], [sections.at(-1)!, sections.at(-2)!]]);
                    const match = adjoining.find(([end]) => near(seam.inner, end.inner) && near(seam.outer, end.outer));
                    expect(match).toBeDefined();
                    for (const row of [next, match![1]]) {
                        const p = towards(seam.centre, row.centre, .2);
                        expect(hit(p).some(m => m.userData.groundLayer === 'path')).toBe(true);
                    }
                }
            }
        }
    });

    it('uses both sides of a ring seam and keeps cuts of close junctions in order', () => {
        const ring = [{ x: -45, y: 0 }, { x: 45, y: 0 }, { x: 45, y: 80 }, { x: -45, y: 80 }, { x: -45, y: 0 }];
        const path = (id: string, width: number, points: Point2[]) => ({ id, kind: 'road', width, points });
        const plan = analyzeRoads([path('ring', 7, ring), path('branch', 6, [{ x: 0, y: 0 }, { x: 0, y: -100 }])]);
        const [junction] = roadGeometry(plan).junctions;
        expect(junction.approaches).toHaveLength(3);
        const ringArms = junction.approaches.filter(a => plan.roads[a.road].id === 'ring');
        expect(ringArms.map(a => a.station).sort((a, b) => a - b)).toEqual([0, plan.roads[0].length]);
        expect(ringArms.every(a => a.cut > 0)).toBe(true);
        expect(junction.corners.filter(c => c.radius)).toHaveLength(2);

        const close = analyzeRoads([
            path('main', 7, [{ x: -95, y: 0 }, { x: 95, y: 0 }]),
            path('south', 4.5, [{ x: -6, y: -85 }, { x: -6, y: 0 }]),
            path('north', 4.5, [{ x: 6, y: 0 }, { x: 6, y: 85 }])
        ]);
        const closeGeometry = roadGeometry(close);
        expect(closeGeometry.junctions).toHaveLength(2);
        const between = closeGeometry.strips[0].find(s => s.start && s.finish)!;
        expect(between.range[1]).toBeGreaterThan(between.range[0]);
        for (const a of closeGeometry.junctions[0].patches.flatMap(triangles)) {
            for (const b of closeGeometry.junctions[1].patches.flatMap(triangles)) expect(clipPolygon(a, b)).toHaveLength(0);
        }
    });

    it('gives coincident longitudinal pavement one owner and retains the crossing', () => {
        const plan = analyzeRoads([
            { kind: 'road', id: 'wide', width: 10, points: [{ x: -90, y: 0 }, { x: 90, y: 0 }] },
            { kind: 'road', id: 'aligned', width: 6, points: [{ x: -75, y: 0 }, { x: 75, y: 0 }] },
            { kind: 'road', id: 'skew', width: 6, points: [{ x: -85, y: -49 }, { x: 85, y: 49 }] }
        ]);
        expect(plan.roads.map(r => r.id)).toEqual(['wide', 'skew']);
        expect(roadGeometry(plan).junctions[0].approaches).toHaveLength(4);
    });

    it('stops the front bumper at the upstream edge of the same rendered stop line', () => {
        const layout = fixture(Math.PI / 6, false);
        const traffic = createTraffic(layout.paths, { seed: 7, count: 1 });
        const [agent] = traffic.agents;
        const head = traffic.signals.heads.find(h => traffic.signals.stateOfLane(h.lane) === 'red')!;
        const lane = traffic.network.lanes[head.lane];
        const lead = lane.length - lane.stopBack - agent.length / 2 - 8;
        const x = head.stop.x - Math.cos(head.heading) * (agent.length / 2 + 8);
        const y = head.stop.y - Math.sin(head.heading) * (agent.length / 2 + 8);
        agent.seg.occ.splice(agent.seg.occ.indexOf(agent), 1);
        Object.assign(agent, { x, y, s: lead, idx: 0, speed: 4, heading: head.heading, targetHeading: head.heading,
            seg: lane, route: [lane, lane.outConns[0].toLane!], ri: 0, permits: [], requested: null, lateral: 0 });
        lane.occ.push(agent);
        for (let i = 0; i < 60; i++) traffic.update(.1);
        expect(agent.speed).toBeLessThan(.05);
        const front = { x: agent.x + Math.cos(agent.heading) * agent.length / 2, y: agent.y + Math.sin(agent.heading) * agent.length / 2 };
        const paint = stripePolygon(head.paint);
        expect(distanceToSegment(front, paint[3], paint[0])).toBeLessThan(.02);
    });
});
