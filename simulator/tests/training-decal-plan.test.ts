import * as THREE from 'three';
import { GROUND_LAYER_Z } from '../public/modules/environment/ground/layers.js';
import { yardKit } from '../public/modules/environment/obstacles/yard-ru.js';
import { yardsOf, yardStructures } from '../public/modules/environment/training/yards.js';
import { quad } from '../public/modules/environment/training/decal-geometry.js';
import { addPaintedPolygon, createDecalPlan, type Decal } from '../public/modules/environment/training/decal-plan.js';
import { generateTrainingLayout } from '../public/modules/environment/training/layout.js';
import { buildTerrain, terrainSurface } from '../public/modules/environment/training/terrain-mesh.js';
import { planTownDetails } from '../public/modules/environment/training/town-details.js';
import { planWorldDetails } from '../public/modules/environment/training/world-details.js';
import { plannedDecalViolations } from './helpers/map-audit.js';
import { inLessonReserve } from '../public/modules/environment/training/lesson-reserve.js';

test.each(['field', 'markers'] as const)('%s keeps the whole lesson reserve clear', profile => {
    const layout = generateTrainingLayout({ profile });
    const inReserve = layout.objects.filter(p => inLessonReserve(p.x - p.radius, p.x + p.radius));
    expect(inReserve.map(p => p.type)).toEqual(['pad', 'aruco', 'aruco', 'aruco', 'aruco']);
});

test('the decal audit catches coplanar colours across passes and terrain between contour vertices', () => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(20, 20, 2, 2));
    mesh.geometry.attributes.position.setZ(4, 1);
    const terrain = terrainSurface(mesh);
    const decal = (x: number, pass: Decal['pass'], color: number): Decal =>
        ({ points: quad({ x, y: 0 }, 0, 3, 2), pass, layer: 'court', color, z: .02 });
    const result = plannedDecalViolations([decal(0, 'town', 1), decal(3, 'world', 2)], terrain);
    expect(result.coplanarDecals).toHaveLength(1);
    expect(result.overlappingPasses).toHaveLength(1);
    expect(result.buriedDecals).toHaveLength(2);
});

test('a strip is clipped at an accepted court and a flat decal on the hill is rejected', () => {
    const layout = generateTrainingLayout({ profile: 'field', size: 80 });
    const geometry = new THREE.PlaneGeometry(80, 80, 8, 8);
    geometry.attributes.position.setZ(0, 1);
    const terrain = terrainSurface(new THREE.Mesh(geometry));
    const group = new THREE.Group(), plan = createDecalPlan(layout, terrain);
    const reserve = (x: number, y: number, layer: Decal['layer'], pass: Decal['pass'], hu: number, draped = false) =>
        plan.reserve(group, { points: quad({ x, y }, .17, hu, 1), layer, pass, draped, color: pass === 'world' ? 1 : 2 });
    expect(reserve(24, 0, 'court', 'town', 2)).toBeDefined();
    expect(reserve(24, 0, 'strip', 'world', 7, true)).toBeDefined();
    expect(reserve(-37, 37, 'yard', 'town', 1)).toBeUndefined();
    expect(reserve(14, 0, 'court', 'town', 2)).toBeUndefined();
    expect(plan.decals.filter(d => d.layer === 'strip')).toHaveLength(2);
    expect(plannedDecalViolations(plan.decals, terrain)).toEqual({ coplanarDecals: [], buriedDecals: [], overlappingPasses: [] });
});

test('paint and base share their rank and have a single upper face where strokes meet', () => {
    const group = new THREE.Group();
    const points = (w: number, h: number) => quad({ x: 0, y: 0 }, .25, w, h);
    addPaintedPolygon(group, points(8, 8), 0x5f8f4e, 'court', GROUND_LAYER_Z.court, [points(6, .2), points(.2, 6)]);
    group.updateMatrixWorld(true);
    const ray = new THREE.Raycaster(new THREE.Vector3(.024, .002, 2), new THREE.Vector3(0, 0, -1));
    expect(ray.intersectObjects(group.children)).toHaveLength(1);
    expect(group.children.every(mesh => (mesh as THREE.Mesh<THREE.BufferGeometry, THREE.Material>).material.userData.groundLayer === 'court')).toBe(true);
});

test('yard furniture sits on the plot and a river span has one support at each end', () => {
    const layout = generateTrainingLayout({ profile: 'markers', size: 100 });
    layout.objects = [{ type: 'house', x: 20, y: -20, scale: 1, radius: 4 }];
    layout.paths = [{ id: 'river-road', kind: 'road', label: 'River road', width: 6, points: [{ x: -40, y: -40 }, { x: -40, y: 40 }] }];
    layout.bridges = [{ kind: 'river', pathId: 'river-road', x: -40, y: 0, width: 6, length: 12, rotation: Math.PI / 2 }];
    const group = new THREE.Group(), plan = createDecalPlan(layout, terrainSurface(buildTerrain(layout)));
    planTownDetails(group, layout, plan);
    planWorldDetails(group, layout, plan);
    plan.finish();
    plan.render();
    const yard = yardsOf(layout)[0];
    const { fences, props } = yardStructures(yard, layout);
    expect(new Set(fences.filter(f => f.asset.endsWith('_Span')).map(f => f.angle)).size).toBe(4);
    expect(fences.filter(f => f.asset.endsWith('_Gate'))).toHaveLength(1);
    expect(props.some(p => p.asset === 'YardShed')).toBe(true);

    // Furniture is batched by material. Check each kit module's lowest vertex in the rendered geometry.
    const models = group.getObjectByName('Дворовые модели')!;
    const key = (x: number, y: number, z: number) => [x, y, z].map(n => Math.round(n * 1000)).join(',');
    const vertices = new Set<string>();
    for (const mesh of models.children as THREE.Mesh[]) {
        const positions = mesh.geometry.getAttribute('position');
        for (let i = 0; i < positions.count; i++) {
            vertices.add(key(positions.getX(i), positions.getY(i), positions.getZ(i)));
        }
    }
    for (const item of [...fences, ...props]) {
        const positions = yardKit.assets[item.asset].flatMap(part => part.position);
        let lowest = 0;
        for (let i = 3; i < positions.length; i += 3) {
            if (positions[i + 2] < positions[lowest + 2]) lowest = i;
        }
        const x = positions[lowest] * (item.scaleX ?? 1), y = positions[lowest + 1];
        const cos = Math.cos(item.angle), sin = Math.sin(item.angle);
        const wx = yard.prop.x + item.x + x * cos - y * sin;
        const wy = yard.prop.y + item.y + x * sin + y * cos;
        expect(vertices.has(key(wx, wy, GROUND_LAYER_Z.yard + positions[lowest + 2]))).toBe(true);
    }
    const bridge = group.getObjectByName('Речной мост')!;
    const supports = bridge.children.filter(c => (c as THREE.Mesh<THREE.BoxGeometry>).geometry.parameters.width === .6);
    expect(supports).toHaveLength(2);
    expect(supports[0].position.x).toBe(-supports[1].position.x);
}, 60000);

test('city seed 7 accepts yards and garden beds with no terrain or cross-pass conflicts', () => {
    const layout = generateTrainingLayout({ profile: 'city', seed: 7 });
    const terrain = terrainSurface(buildTerrain(layout)), plan = createDecalPlan(layout, terrain), group = new THREE.Group();
    planTownDetails(group, layout, plan);
    planWorldDetails(group, layout, plan);
    plan.finish();
    expect(plan.decals.filter(d => d.layer === 'garden').length).toBeGreaterThan(0);
    expect(plan.decals.some(d => d.layer === 'court' && d.color === 0x5f8f4e)).toBe(true);
    expect(new Set(plan.decals.map(d => d.pass))).toEqual(new Set(['town', 'world']));
    expect(plannedDecalViolations(plan.decals, terrain)).toEqual({ coplanarDecals: [], buriedDecals: [], overlappingPasses: [] });
}, 120000);   // целый город и все его декали: в полном параллельном прогоне дольше 5 с по умолчанию
