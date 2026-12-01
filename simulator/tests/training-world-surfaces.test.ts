import * as THREE from 'three';
import '../public/modules/scene/core/fast-raycast.js';
import { createRailwayMesh, createRoadMesh, updateLinearFeaturePoints } from '../public/modules/environment/obstacles/linear.js';
import { GROUND_LAYER_Z } from '../public/modules/environment/ground/layers.js';
import { generateTrainingLayout } from '../public/modules/environment/training/layout.js';
import { createLandscapeAsset } from '../public/modules/environment/training/landscape-assets.js';
import { createFleet, type FleetCar } from '../public/modules/world/car-fleet.js';
import { buildRoadGraph, findRoute, roadSurfaceOf, trimRoute } from '../public/modules/world/roads.js';
import { detachTruckWheels, placeRoadVehicle, roadChassisPose } from '../public/modules/world/road-vehicle.js';
import { addWorldSurfaces, batchStaticMeshes } from '../public/modules/environment/training/world-surfaces.js';

test('a road is batched when it is built and again when it is rebuilt, despite the different UV attributes of its parts', () => {
    const points = [{x:-80,y:14,z:0},{x:80,y:14,z:0}];
    const road = createRoadMesh({points});
    // Hundreds of dashes and ribbons would be hundreds of draw calls: the builder itself merges them by material.
    expect(road.children.filter(p=>p instanceof THREE.Mesh)).toHaveLength(3);
    const before = new THREE.Box3().setFromObject(road);
    batchStaticMeshes(road);
    expect(road.children.filter(p=>p instanceof THREE.Mesh)).toHaveLength(3);
    const after = new THREE.Box3().setFromObject(road);
    expect(after.min.distanceTo(before.min)).toBeLessThan(.0001);
    expect(after.max.distanceTo(before.max)).toBeLessThan(.0001);
    // A saved scene or the editor rebuilds the road from its points: it must stay batched.
    updateLinearFeaturePoints(road, [{x:-80,y:14,z:0},{x:0,y:30,z:0},{x:80,y:14,z:0}]);
    expect(road.children.filter(p=>p instanceof THREE.Mesh).length).toBeLessThanOrEqual(3);
});

test('a railway of hundreds of sleepers and rails is a handful of meshes', () => {
    const rail = createRailwayMesh({points:[{x:-150,y:0,z:0},{x:150,y:0,z:0}]});
    expect(rail.children.filter(p=>p instanceof THREE.Mesh).length).toBeLessThanOrEqual(4);
});

test('batching retains each instance transform and supports indexed/nonindexed details', () => {
    const root = new THREE.Group(), material = new THREE.MeshStandardMaterial();
    const a = new THREE.Mesh(new THREE.BoxGeometry(1,1,1),material);
    const b = new THREE.Mesh(new THREE.BoxGeometry(1,1,1).toNonIndexed(),material);
    a.position.x=-4; b.position.x=4; root.add(a,b); root.position.set(10,5,1);
    const before = new THREE.Box3().setFromObject(root);
    batchStaticMeshes(root);
    expect(root.children).toHaveLength(1);
    const after = new THREE.Box3().setFromObject(root);
    expect(after.min.distanceTo(before.min)).toBeLessThan(.0001);
    expect(after.max.distanceTo(before.max)).toBeLessThan(.0001);
});

test('a railway switch has one ballast face where the branches share a bed', () => {
    const layout = generateTrainingLayout({ profile: 'markers', size: 100 });
    layout.paths = [
        { id: 'main', kind: 'rail', label: 'Main', width: 3.2, points: [{ x: -40, y: 0 }, { x: 40, y: 0 }] },
        { id: 'siding', kind: 'rail', label: 'Siding', width: 3.2, points: [{ x: -35, y: 0 }, { x: 35, y: 5 }] }
    ];
    const root = new THREE.Group();
    addWorldSurfaces(root, layout);
    root.updateMatrixWorld(true);
    const beds = root.children.filter(c => c.userData.worldPathId).map(c => c.getObjectByName('Балласт')!);
    const beneath = (x: number, y: number) =>
        new THREE.Raycaster(new THREE.Vector3(x, y, 1), new THREE.Vector3(0, 0, -1)).intersectObjects(beds);
    expect(beneath(-25.13, .24)).toHaveLength(1);
    expect(beneath(20.21, 4.02)).toHaveLength(1);
});

test.each(['river', 'overpass'] as const)('%s deck and both ramps stay within 2 cm of moving tyres', kind => {
    const layout = generateTrainingLayout({ profile: 'markers', size: 160 });
    layout.paths = [
        { id: 'bridge', kind: 'road', label: 'Bridge', width: 8, points: [{ x: -72, y: 0 }, { x: 72, y: 0 }] },
        { id: 'parallel', kind: 'road', label: 'Parallel', width: 3.2,
            points: [{ x: -72, y: 14 }, { x: -45, y: 6 }, { x: 45, y: 6 }, { x: 72, y: 14 }] }
    ];
    layout.bridges.push({ pathId: 'bridge', kind, x: 0, y: 0, length: 18, width: 8, rotation: .09 });
    const root = new THREE.Group();
    addWorldSurfaces(root, layout);
    root.updateMatrixWorld(true);
    const road = root.children.find(child => child.userData.worldPathId === 'bridge')!;
    const asphalt = road.children.find(child => (child as THREE.Mesh<THREE.BufferGeometry, THREE.Material>).material?.userData.groundLayer === 'asphalt')!;
    const surface = roadSurfaceOf(layout.paths, layout.bridges);
    const at = (x: number, y: number) => surface('bridge', x, y);

    const route = findRoute(buildRoadGraph(layout.paths), { x: -72, y: 0 }, { x: 72, y: 0 })!;
    expect(route.some(p => Math.abs(p.x) < 3 && p.roadId === 'bridge')).toBe(true);
    expect(trimRoute(route, 72).at(-1)?.roadId).toBe('bridge');
    expect(at(0, 0)).toBeCloseTo(GROUND_LAYER_Z.asphalt + (kind === 'river' ? .6 : 5.2), 5);
    expect(surface('parallel', 0, 6)).toBe(GROUND_LAYER_Z.asphalt);
    expect(at(0, 6)).toBeGreaterThan(GROUND_LAYER_Z.asphalt);
    expect(at(0, 30)).toBe(GROUND_LAYER_Z.asphalt);

    const car: FleetCar = { id: 0, kind: 'bus', x: 0, y: -1.4, z: 0, heading: 0, scale: 1, speed: 12, surface: at };
    const fleet = createFleet([car], [0xffffff]);
    const instances = fleet.group.children.find(c => c.name.includes('колёса')) as THREE.InstancedMesh;
    const trucks = [createLandscapeAsset('FireTruck'), createLandscapeAsset('RepairTruck')];
    const treads = new Map<THREE.Group, THREE.Mesh>();
    trucks.forEach((truck, i) => {
        const wheels = detachTruckWheels(truck, i === 0 ? 'fire' : 'repair');
        expect(wheels).toHaveLength(6);
        for (const wheel of wheels) {
            const parts = wheel.children.filter(c => c instanceof THREE.Mesh && !Array.isArray(c.material)) as
                THREE.Mesh<THREE.BufferGeometry, THREE.Material>[];
            const tyres = parts.filter(part => ['DarkRoof', 'tyre'].includes(part.material.name));
            expect(tyres).toHaveLength(1);
            expect(parts.filter(part => ['GalvSteel', 'rim'].includes(part.material.name))).toHaveLength(1);
            treads.set(wheel, tyres[0]);
        }
        truck.userData.wheels = wheels; truck.userData.wheelRadius = .55;
        truck.scale.setScalar(.85);
    });

    const ray = new THREE.Raycaster(), m = new THREE.Matrix4(), p = new THREE.Vector3();
    const gap = (geometry: THREE.BufferGeometry, matrix: THREE.Matrix4, centreZ: number): number => {
        let nearest = Infinity;
        const vertices = geometry.attributes.position, index = geometry.index;
        for (const i of new Set(index ? Array.from(index.array) : Array.from({ length: vertices.count }, (_, i) => i))) {
            p.fromBufferAttribute(vertices, i).applyMatrix4(matrix);
            if (p.z > centreZ - .2) continue;
            ray.ray.origin.set(p.x, p.y, 10);
            ray.ray.direction.set(0, 0, -1);
            const hit = ray.intersectObject(asphalt, false)[0];
            if (hit) nearest = Math.min(nearest, p.z - hit.point.z);
        }
        return nearest;
    };
    let smallest = Infinity, largest = -Infinity, worst = '';
    const check = (clearance: number, label: string, position: number[]) => {
        smallest = Math.min(smallest, clearance);
        if (clearance > largest) {
            largest = clearance;
            worst = `${label} at ${position.map(p => p.toFixed(3)).join(', ')}`;
        }
    };
    for (let x = -53; x <= 53; x += 1) {
        car.x = x;
        Object.assign(car, roadChassisPose(at, x, car.y, 0, -3.2, 3.5));
        fleet.update([car], .07);
        for (let i = 0; i < instances.count; i++) {
            instances.getMatrixAt(i, m);
            const clearance = gap(instances.geometry, m, m.elements[14]);
            check(clearance, `bus x=${x}, wheel ${i}`, m.elements.slice(12, 15));
        }
        for (const truck of trucks) {
            placeRoadVehicle(truck, at, x, 1.4, 0);
            truck.updateMatrixWorld(true);
            for (const wheel of truck.userData.wheels as THREE.Group[]) {
                const tyre = treads.get(wheel)!;
                const axle = wheel.getWorldPosition(p).toArray();
                check(gap(tyre.geometry, tyre.matrixWorld, axle[2]), `truck x=${x}`, axle);
            }
        }
    }
    fleet.dispose();
    expect(smallest).toBeGreaterThan(-.02);
    expect({ worst, withinTolerance: largest < .02 }).toEqual({ worst, withinTolerance: true });
});
