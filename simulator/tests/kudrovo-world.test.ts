import * as THREE from 'three';
import { jest } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { createKudrovo } from '../public/modules/environment/kudrovo/scene.js';
import { START, type Plan } from '../public/modules/environment/kudrovo/plan.js';
import { extent, inside, distanceSquared, solidMaps } from '../public/modules/environment/kudrovo/spatial.js';
import { parseSceneImport } from '../public/modules/ui/scene-manager/scene-file-format.js';
import { SpatialGrid, mapCollision, type Solid } from '../public/modules/environment/kudrovo/spatial.js';
import { IndexedLandscape, floorTiles } from '../public/modules/environment/kudrovo/tiles.js';
import { roadFinish } from '../public/modules/environment/kudrovo/pavement.js';
import { obstacleHasCollision } from '../public/modules/physics/collisions.js';
import type { WorldSolid } from '../public/modules/world/runtime.js';

jest.unstable_mockModule('../public/modules/environment/ground.js', () => ({ createGround() {} }));
const { updateWorld } = await import('../public/modules/world/runtime.js');
const env = await import('../public/modules/environment/index.js');

test('footways keep their mapped surfaces and vehicular asphalt keeps its road class', () => {
    expect(roadFinish('asphalt', 'footway', true)[0]).toBe('asphalt');
    expect(roadFinish('compacted', 'footway', true)[0]).toBe('soil');
    expect(roadFinish('concrete:plates', 'footway', true)[0]).toBe('slabs');
    expect(roadFinish('paving_stones', 'footway', true)).not.toEqual(roadFinish('bricks', 'footway', true));
    expect(roadFinish('asphalt', 'primary', false)).not.toEqual(roadFinish('asphalt', 'service', false));
});

test('empty road surfaces do not expand the grid, and near-vertical rays respect its bounds', () => {
    const grid = new SpatialGrid<string>(10);
    grid.add('clipped road', extent([]));
    expect(grid.bounds.isEmpty()).toBe(true);

    grid.add('tile', [0, 0, 10, 10]);
    const ray = new THREE.Ray(new THREE.Vector3(-1, 5, 20), new THREE.Vector3(1e-13, 0, -1));
    expect([...grid.rayCells(ray, 100)]).toEqual([]);
    expect([...grid.rayCells(ray, Infinity)]).toEqual(['tile']);
});

test('indexed prisms respect courtyards, roof clearance and radius at a cell boundary', () => {
    const solid: Solid = {
        rings: [
            [
                [240, 0],
                [260, 0],
                [260, 20],
                [240, 20],
                [240, 0]
            ],
            [
                [245, 5],
                [245, 15],
                [255, 15],
                [255, 5],
                [245, 5]
            ]
        ],
        top: 12,
        bottom: 0
    };
    const grid = new SpatialGrid<Solid>(250),
        root = new THREE.Group();
    grid.add(solid, [240, 0, 260, 20]);
    const hit = (x: number, y: number, z: number) =>
        mapCollision(root, grid, [new THREE.Vector3(x, y, z)], 0.2, null);
    expect(hit(259, 2, 3)).toBe(true);
    expect(hit(250, 10, 3)).toBe(false);
    expect(hit(260.1, 10, 3)).toBe(true);
    expect(hit(259, 2, 13)).toBe(false);
});
test('a finite ray visits local tiles and the ground fits the authored bounds', () => {
    const root = new IndexedLandscape();
    const material = new THREE.MeshBasicMaterial();
    floorTiles([-310, -20, 880, 70], material, (tile, box) => root.addSurface(tile, box));
    root.updateMatrixWorld(true);
    const caster = new THREE.Raycaster(new THREE.Vector3(610, 15, 40), new THREE.Vector3(0, 0, -1), 0, 45);
    const hits = caster.intersectObject(root, true);
    expect(hits.length).toBe(1);
    expect(hits[0].distance).toBeCloseTo(40);
    caster.far = 30;
    expect(caster.intersectObject(root, true)).toHaveLength(0);
    const box = new THREE.Box3().setFromObject(root);
    expect(box.min.x).toBe(-310);
    expect(box.max.y).toBe(70);
});

test('the full fixed map builds at the origin with four real marker objects and a clear lesson strip', () => {
    const plan: Plan = JSON.parse(
        readFileSync(new URL('../public/assets/maps/kudrovo/kudrovo-plan.json', import.meta.url), 'utf8')
    );
    const previous = globalThis.document;
    Object.defineProperty(globalThis, 'document', {
        configurable: true,
        value: {
            createElement: () => ({ getContext: () => null }),
            createElementNS: () => new EventTarget(), // TextureLoader adds events to its image.
        }
    });
    try {
        const root = createKudrovo(plan);
        root.updateMatrixWorld(true);
        // The ordinary city must include the controlled crossing as well as the other streets.
        const crossing = root.getObjectByName('Областная · жители и транспорт')!;
        expect(crossing.getObjectByName('Регулируемый переход')).toBeDefined();
        root.updateStreetWalkers!(0, new THREE.Vector3(263,1106,4));
        const locals = crossing.children.filter(child => child.visible && child.userData.pilotPersonId !== undefined);
        expect(locals).toHaveLength(30);
        expect(new Set(locals.map(child => child.userData.activity)).size).toBe(10);
        expect(root.children.some(child => child.visible && child.userData.person)).toBe(true);
        const positions = locals.map(child => child.position.clone());
        root.stepStreetActors!(.3, .3, []);
        root.updateStreetWalkers!(.3, new THREE.Vector3(263,1106,4));
        expect(locals.some((p,i) => p.position.distanceTo(positions[i]) > .10)).toBe(true);
        expect(root.userData.mapVersion).toBe(plan.snapshot);
        expect(root.children.filter((c) => c.userData.markerKind).map((c) => Number(c.userData.value))).toEqual([
            10, 11, 12, 13
        ]);
        expect(root.userData.checkpoints).toHaveLength(4);
        expect(root.userData.courtyards.cars).toBeGreaterThan(0);
        expect(root.userData.courtyards.playEquipment).toBeGreaterThan(0);
        expect(root.userData.sectionCount).toBeGreaterThan(plan.buildings.length);
        const portals = root.userData.housingEntrances;
        expect(portals.housing).toBeGreaterThan(100);
        expect(portals.withDoors).toBe(portals.housing);
        expect(portals.matchedCounts).toBe(portals.withMappedCounts);
        expect(portals.placedForMappedCounts).toBe(portals.mappedCount);
        const classroomModes = new Set<number>();
        root.traverse(node => {
            if (!(node instanceof THREE.Mesh)) return;
            const mesh = node.geometry, info = mesh.getAttribute('facadeInfo');
            if (!info) return;
            const pos = mesh.getAttribute('position');
            for (let i = 0; i < info.count; i += 4) {
                const style = plan.facadeStyles![info.getX(i)];
                if (!['classroom', 'classroom-blue'].includes(style.id)) continue;
                const width = Math.hypot(pos.getX(i+1) - pos.getX(i), pos.getY(i+1) - pos.getY(i));
                const height = pos.getZ(i+2) - pos.getZ(i);
                const mode = info.getW(i);
                classroomModes.add(mode);
                expect(mode).toBe(width < style.bay * .7 || height < 1.9 ? 7 : 0);
            }
        });
        expect(classroomModes).toEqual(new Set([0,7]));
        const grid = solidMaps.get(root)!;
        const footways = plan.roads.filter(road => road.path && ['footway','pedestrian','path'].includes(road.kind) && !road.crossing && !road.bridge);
        const eye = new THREE.Vector3(0, 0, 3);
        const populated = footways.some(road => {
            const start = (road.surfaceLines ?? road.lines)[0]?.[0];
            if (!start) return false;
            root.updateStreetWalkers!(0, eye.set(start[0] - START[0], start[1] - START[1], 3));
            return root.children.some(child => child.userData.person && child.visible);
        });
        expect(populated).toBe(true);
        env.setupEnvironment(new THREE.Scene());
        env.envGroup.add(root);
        const walker = root.children.find(child => child.userData.person && child.visible)!;
        const walkerPosition = walker.position.clone().setZ(.8);
        root.updateStreetWalkers!(0, new THREE.Vector3(0, 0, 2000));
        expect(root.children.some(child => child.userData.person && child.visible)).toBe(false);
        expect(mapCollision(root, grid, [walkerPosition], .22, null)).toBe(false);
        expect(obstacleHasCollision(root, [walkerPosition])).toBe(true);
        const firstCar = () => {
            const solids: WorldSolid[] = [];
            root.streetSolidsNear!(0, 0, 0, 5000, solids);
            return solids.find(solid => !solid.round)!;
        };
        const car = firstCar();
        const carPosition = new THREE.Vector3(car.x, car.y, .8);
        expect(mapCollision(root, grid, [carPosition], .22, null)).toBe(false);
        expect(obstacleHasCollision(root, [carPosition])).toBe(true);
        updateWorld(.1);
        expect(firstCar()).not.toMatchObject({ x: car.x, y: car.y });

        root.position.set(1700, -1800, 4);
        root.rotation.z = .7;
        root.scale.setScalar(1.5);
        const transformedWalker = root.localToWorld(walkerPosition.clone());
        expect(mapCollision(root, grid, [transformedWalker], .22, null)).toBe(false);
        expect(obstacleHasCollision(root, [transformedWalker])).toBe(true);
        root.position.set(0, 0, 0);
        root.rotation.z = 0;
        root.scale.setScalar(1);
        root.updateMatrixWorld(true);
        for (let time = 0; time <= 100; time += 2) {
            root.updateStreetWalkers!(time, eye);
            for (const person of root.children.filter(child => child.userData.person && child.visible)) {
                const { x, y } = person.position;
                // Both companions' bodies must fit on the actual pavement, including around bends.
                expect(footways.some(road => distanceSquared(road.surfaceLines ?? road.lines, x + START[0], y + START[1]) <= (road.width / 2 - .3) ** 2)).toBe(true);
                expect(mapCollision(root, grid, [new THREE.Vector3(x, y, .9)], .3, null)).toBe(false);
            }
        }
        const site = plan.zones.find((z) => z.id === 'w1368679289')!;
        for (let y = 0; y <= 42; y++)
            for (const x of [-5, 0, 5]) {
                expect(inside(site.rings, START[0] + x, START[1] + y)).toBe(true);
                expect(mapCollision(root, grid, [new THREE.Vector3(x, y, 1)], 0.22, null)).toBe(false);
            }
        const [x, y] = START;
        expect(plan.roads.every((r) => distanceSquared(r.lines, x, y) > (r.width / 2 + 1) ** 2)).toBe(true);
        const total = Object.values(root.userData.heightSources as Record<string, number>).reduce(
            (s, n) => s + n,
            0
        );
        expect(total).toBe(plan.buildings.length);
        expect(root.userData.heightSources.neighbours).toBeGreaterThan(0);
        const data = {
            format: 'pioneer-scene',
            version: 3,
            objects: [{ sceneType: 'map-kudrovo', mapVersion: plan.snapshot }]
        };
        expect(parseSceneImport(JSON.stringify(data)).objects).toEqual(data.objects);
        expect(() =>
            parseSceneImport(JSON.stringify({ ...data, objects: [...data.objects, ...data.objects] }))
        ).toThrow();
        expect(() =>
            parseSceneImport(JSON.stringify({ ...data, objects: [{ ...data.objects[0], mapVersion: 'unknown' }] }))
        ).toThrow();
        console.log('Kudrovo height sources', root.userData.heightSources);
    } finally {
        if (previous) Object.defineProperty(globalThis, 'document', { configurable: true, value: previous });
        else Reflect.deleteProperty(globalThis, 'document');
    }
});
