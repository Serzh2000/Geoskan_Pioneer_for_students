import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { createKudrovo } from '../public/modules/environment/kudrovo/scene.js';
import { REVISION, START, type Plan } from '../public/modules/environment/kudrovo/plan.js';
import { extent, inside, distanceSquared, solidMaps } from '../public/modules/environment/kudrovo/spatial.js';
import { parseSceneImport } from '../public/modules/ui/scene-manager/scene-io.js';
import { SpatialGrid, mapCollision, type Solid } from '../public/modules/environment/kudrovo/spatial.js';
import { IndexedLandscape, floorTiles } from '../public/modules/environment/kudrovo/tiles.js';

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
        value: { createElement: () => ({ getContext: () => null }) }
    });
    try {
        const root = createKudrovo(plan);
        root.updateMatrixWorld(true);
        expect(root.userData.mapVersion).toBe(REVISION);
        expect(root.children.filter((c) => c.userData.markerKind).map((c) => Number(c.userData.value))).toEqual([
            10, 11, 12, 13
        ]);
        expect(root.userData.checkpoints).toHaveLength(4);
        expect(root.userData.courtyards.cars).toBeGreaterThan(0);
        expect(root.userData.courtyards.playEquipment).toBeGreaterThan(0);
        expect(root.userData.sectionCount).toBeGreaterThan(plan.buildings.length);
        const grid = solidMaps.get(root)!;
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
            objects: [{ sceneType: 'map-kudrovo', mapVersion: REVISION }]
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
