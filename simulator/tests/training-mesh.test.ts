import * as THREE from 'three';
import { createTrainingTerrain } from '../public/modules/environment/training/mesh.js';
import { createLandscapeAsset } from '../public/modules/environment/training/landscape-assets.js';
import { generateTrainingLayout, type TrainingProfile } from '../public/modules/environment/training/layout.js';
import { trainingHeightAt } from '../public/modules/environment/training/world-plan.js';
import { createStyledLandingPad } from '../public/modules/environment/obstacles/pads.js';
import { createDecalPlan } from '../public/modules/environment/training/decal-plan.js';
import { terrainSurface } from '../public/modules/environment/training/terrain-mesh.js';
import { planTownDetails } from '../public/modules/environment/training/town-details.js';
import { GROUND_LAYER_Z } from '../public/modules/environment/ground/layers.js';

function stats(root: THREE.Object3D) {
    let meshes = 0, triangles = 0;
    root.traverse(node => {
        if (!(node instanceof THREE.Mesh)) return;
        meshes++;
        const geometry = node.geometry as THREE.BufferGeometry;
        triangles += (geometry.index ? geometry.index.count : geometry.attributes.position.count) / 3 * (node instanceof THREE.InstancedMesh ? node.count : 1);
    });
    return { meshes, triangles };
}

// Node has no DOM; textures drawn on a canvas (landing pad, markers) are skipped by the stub.
beforeAll(() => {
    (globalThis as { document?: unknown }).document = { createElement: () => ({ width: 0, height: 0, getContext: () => null }) };
});

describe('Training terrain meshes', () => {
    test('rigid props, instanced trees and their collision data rest on the rendered hill triangles', () => {
        const layout = generateTrainingLayout({ profile: 'field', size: 120, seed: 7 });
        layout.landforms = [{ x: 36, y: 8, radius: 14, height: 12 }];
        layout.objects = [
            { type: 'rocks', x: 37, y: 7, scale: 1, radius: 4.59 },
            { type: 'tree', x: 43.5, y: 5, scale: 2, radius: 1, variant: 1 }
        ];
        const world = createTrainingTerrain('field', 7, 120, layout);
        const ground = world.getObjectByName('Рельеф местности')!;
        const rocks = world.children.find(obj => obj.userData.presetSlot === 0)!;
        const bark = world.children.find(obj => obj.userData.trainingTrees) as THREE.InstancedMesh;
        const matrix = new THREE.Matrix4();
        bark.getMatrixAt(0, matrix);
        const tree = new THREE.Vector3().setFromMatrixPosition(matrix);
        const collision = bark.userData.trainingTrees[0];
        for (const point of [rocks.position, tree, collision]) {
            const down = new THREE.Raycaster(new THREE.Vector3(point.x, point.y, 100), new THREE.Vector3(0, 0, -1));
            const surface = down.intersectObject(ground, false)[0].point.z;
            expect(point.z + GROUND_LAYER_Z.terrain).toBeCloseTo(surface, 5);
            expect(trainingHeightAt(layout, point.x, point.y) + GROUND_LAYER_Z.terrain).toBeCloseTo(surface, 5);
        }
    });

    test('town details use seeded full-size parking and open goal frames', () => {
        const make = (seed: number) => {
            const layout = generateTrainingLayout({ profile: 'city', seed });
            // Exercise one pocket and one field from the production planner.
            const town = layout.town!;
            expect(town.parking.length).toBeGreaterThan(0);
            expect(town.fields.length).toBeGreaterThan(0);
            layout.town = { ...town, parking: town.parking.slice(0, 1), fields: town.fields.slice(0, 1) };
            const root = new THREE.Group();
            const plan = createDecalPlan(layout, terrainSurface(new THREE.Mesh(new THREE.PlaneGeometry(layout.size, layout.size))));
            planTownDetails(root, layout, plan);
            plan.finish(); plan.render(); root.updateMatrixWorld(true);
            const parking = town.parking[0];
            const arrangement = parking.cars.map(car => ({
                bay: car.id % parking.bays.length,
                kind: car.kind,
                forward: Math.sin(car.heading - parking.angle) > 0
            }));
            return { root, arrangement };
        };
        const parked = (root: THREE.Group) => {
            const group = root.getObjectByName('Припаркованные машины');
            expect(group).toBeDefined();
            const result: number[][] = [];
            const m = new THREE.Matrix4();
            for (const mesh of group!.children as THREE.InstancedMesh[]) {
                if (!mesh.name.endsWith('paint')) continue;
                for (let i = 0; i < mesh.count; i++) {
                    mesh.getMatrixAt(i, m);
                    // Instance matrices store rotated unit axes as Float32.
                    for (const scale of new THREE.Vector3().setFromMatrixScale(m).toArray()) expect(scale).toBeCloseTo(1, 7);
                    result.push(m.toArray());
                }
            }
            return result;
        };
        const { root: town, arrangement } = make(7), cars = parked(town);
        expect(cars.length).toBeGreaterThan(0);
        expect(cars.length).toBeLessThanOrEqual(6);
        expect(parked(make(7).root)).toEqual(cars);
        const another = make(11);
        expect(another.arrangement).not.toEqual(arrangement);
        expect(parked(another.root)).not.toEqual(cars);
        const goals: THREE.Object3D[] = [];
        town.traverse(o => { if (o.name === 'FootballGoal') goals.push(o); });
        expect(goals).toHaveLength(2);
        goals.forEach((goal, i) => {
            const frame = goal.children.filter(o => o instanceof THREE.Mesh && o.material.name !== 'net');
            expect(frame).toHaveLength(2);
            expect(goal.children.some(o => o instanceof THREE.Mesh && o.material.name === 'net')).toBe(true);
            const size = new THREE.Box3().setFromObject(goal).getSize(new THREE.Vector3());
            expect(size.z).toBeCloseTo(2.08);
            const direction = new THREE.Vector3(0, 1, 0).transformDirection(goal.matrixWorld);
            expect(direction.dot(goal.position.clone().sub(goals[1 - i].position).normalize())).toBeCloseTo(1);
            const from = goal.localToWorld(new THREE.Vector3(0, -1, 1));
            expect(new THREE.Raycaster(from, direction).intersectObjects(frame)).toHaveLength(0);
        });
    });

    test.each(['hills', 'urban', 'industrial', 'mixed'] as TrainingProfile[])('%s builds within the rendering budget', profile => {
        const terrain = createTrainingTerrain(profile, 7);
        const { meshes, triangles } = stats(terrain);
        // Every map is 600 x 600 m now (it used to be 180 m), so the ceilings grew with the area: a school laptop still gets
        // a few thousand draw calls at most, and the quality governor (scene/core/quality.ts) trims distant props on weak GPUs.
        expect(meshes).toBeLessThan(1500);
        expect(triangles).toBeLessThan(1_800_000);
        const box = new THREE.Box3().setFromObject(terrain);
        expect(Number.isFinite(box.min.x + box.max.z)).toBe(true);
        console.log(profile, { meshes, triangles: Math.round(triangles) });
    });

    test('the big city builds and reports its cost', () => {
        const terrain = createTrainingTerrain('city', 7);
        const { meshes, triangles } = stats(terrain);
        console.log('city', { meshes, triangles: Math.round(triangles) });
        expect(Number.isFinite(triangles)).toBe(true);
        const playground = terrain.getObjectByName('Playground');
        expect(playground).toBeDefined();
        const points = playground!.userData.activityPoints as Array<{ kind: string; x: number; y: number; z: number }>;
        expect(points.map(point => point.kind).sort()).toEqual(['sandbox', 'slide-entry', 'swing-seat', 'swing-seat']);
        expect(points.every(({ x, y, z }) => Number.isFinite(x + y + z))).toBe(true);
    });

    test('every kit-v2 asset builds, is anchored to the ground and carries a readable label', () => {
        for (const name of ['Barn', 'Silo', 'WindTurbine', 'RadioMast', 'ContainerStack', 'SolarArray', 'Greenhouse', 'StreetLamp', 'BusStop', 'HayBales', 'Rocks'] as const) {
            const asset = createLandscapeAsset(name);
            const box = new THREE.Box3().setFromObject(asset);
            expect(Math.abs(box.min.z)).toBeLessThan(.06);
            expect(box.max.z).toBeGreaterThan(1.5);
            expect(asset.userData.label ?? asset.name).toBeTruthy();
        }
    });

    test('flat props (start pad, ArUco sheets) lie above the terrain surface, not inside it', () => {
        for (const profile of ['hills', 'mixed'] as TrainingProfile[]) {
            const terrain = createTrainingTerrain(profile, 7);
            const layout = terrain.userData.trainingLayout;
            const flat = terrain.children.filter(child => child.userData.label === 'Старт S' || String(child.userData.label).startsWith('ArUco'));
            expect(flat.length).toBeGreaterThan(0);
            for (const prop of flat) {
                // Поверхность карты лежит на trainingHeightAt + 6 мм (world-surfaces.ts).
                const surface = trainingHeightAt(layout, prop.position.x, prop.position.y) + .006;
                const box = new THREE.Box3().setFromObject(prop);
                expect(box.min.z).toBeGreaterThan(surface);
            }
        }
    });

    test('landing pads use a polygon offset so the ground does not show through at grazing angles', () => {
        const pad = createStyledLandingPad('S', '#2563eb');
        const material = pad.material as THREE.MeshStandardMaterial;
        expect(material.polygonOffset).toBe(true);
        expect(material.polygonOffsetFactor).toBeLessThan(0);
    });

    test('new props appear in the mixed terrain as selectable objects', () => {
        const terrain = createTrainingTerrain('mixed', 7);
        const labels = new Set(terrain.children.map(child => child.userData.label as string));
        for (const label of ['Ветрогенератор', 'Радиомачта', 'Сарай', 'Контейнеры', 'Солнечные панели']) {
            expect([...labels].some(text => text?.startsWith(label))).toBe(true);
        }
    });
});
