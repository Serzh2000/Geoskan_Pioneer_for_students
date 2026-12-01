import * as THREE from 'three';
import { createStreetWalkers, residentialWalks } from '../public/modules/environment/kudrovo/pedestrians.js';
import { pointOnWalk, type StreetWalk } from '../public/modules/environment/kudrovo/footpaths.js';
import { streetOuting } from '../public/modules/environment/kudrovo/street-routines.js';
import { type Plan, type Road } from '../public/modules/environment/kudrovo/plan.js';
import { extent, SpatialGrid, type Rings, type Solid } from '../public/modules/environment/kudrovo/spatial.js';
import { IndexedLandscape } from '../public/modules/environment/kudrovo/tiles.js';
import { setFixedMapForView } from '../public/modules/scene/core/ground-overview.js';
import { updateLandscapeRange } from '../public/modules/scene/core/quality.js';
import { DEFAULT_ATMOSPHERE, type AtmosphereState } from '../public/modules/world/atmosphere-model.js';

const box = (x: number, y: number, w: number, h: number): Rings => [[[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]];
const path = (y: number): Road => ({ id: String(y), kind: 'footway', surface: 'asphalt', path: true, width: 2, lines: [[[0, y], [80, y]]] });
const walk = (y: number, park = false): StreetWalk => ({ points: [[0, y], [80, y]], metres: [0,80], length: 80, park });
const people = (root: THREE.Group) => root.children.filter(node => node.userData.person && node.visible);
const clock = (hour: number, season: AtmosphereState['season'] = 'autumn'): AtmosphereState => ({ ...DEFAULT_ATMOSPHERE, mode: 'clock', hour, season });

test('residents and park groups fit on clear paths, including bends, clear of water, carriageways and facilities', () => {
    const roads = [path(0), path(200), path(400), path(600), path(800), { ...path(1000), crossing: true }, path(1700)];
    roads.push({ id: 'street', path: false, kind: 'residential', width: 6, lines: [[[40, 190], [40, 210]]] });
    roads.push({ ...path(1800), lines: [[[0,1800],[40,1800],[40,1840]]] });
    const district = { id: 'flats', kind: 'residential', rings: box(-10, -20, 100, 1600) };
    const plan: Plan = { extent: district.rings, boundary: district.rings, buildings: [], parts: [], shops: [], roads, streets: [],
        trees: [], water: [{ id: 'water', kind: 'pond', rings: box(28, 797, 17, 8) }], snapshot: '', version: 1,
        zones: [district, { id: 'school', kind: 'school', rings: box(20, 620, 40, 10) }, { id: 'park', kind: 'park', rings: box(-10,1780,120,100) }] };
    const grid = new SpatialGrid<Solid>(64), fence = box(40.45, 398, .05, 4);
    grid.add({ rings: fence, top: 1.5, bottom: 0 }, extent(fence));
    const walks = residentialWalks(plan, grid);
    expect(walks).toHaveLength(2);
    expect(walks.find(w => !w.park)?.points).toEqual([[3,0],[77,0]]);
    const bend = walks.find(w => w.park)!;
    expect(bend.points).toEqual([[3,1800],[40,1800],[40,1837]]);
    expect(pointOnWalk(bend, 42)).toMatchObject({ x:40, y:1805 });
});

test('one school trip, same pupils on return, matching side-by-side pace and no school commute in summer', () => {
    const root = new THREE.Group(), walks = [walk(450), walk(800), walk(0)];
    let climate = clock(8);
    const update = createStreetWalkers(root, walks, () => climate), eye = new THREE.Vector3(40,0,3);
    update(0, eye);
    const [p, q] = people(root);
    expect([p.userData.profile, q.userData.profile]).toEqual(['Schoolkid', 'Teen']);
    expect(p.userData.activity).toBe('school');
    const before = p.position.x;
    update(1, eye);
    expect(p.position.x - before).toBeCloseTo(streetOuting(2, false, climate, 'outbound')!.speed);
    expect(q.position.x).toBeCloseTo(p.position.x);
    expect(p.position.distanceTo(q.position)).toBeCloseTo(.76);
    update(100, eye);
    expect(people(root)).toHaveLength(0);
    climate = clock(14);
    update(101, eye);
    expect(people(root)).toEqual([p, q]);
    const returning = p.position.x;
    update(102, eye);
    expect(p.position.x).toBeLessThan(returning);
    climate = clock(8,'summer'); update(103, eye);
    expect(people(root).some(node => node.userData.activity === 'school')).toBe(false);
});

test('the daytime caregiver pushes the rolling stroller through a camera switch, keeps identity when redressed', () => {
    const root = new THREE.Group(), walks = [walk(400), walk(0)];
    const eye = new THREE.Vector3(9,0,3);
    let climate = clock(11,'summer');
    const update = createStreetWalkers(root, walks, () => climate);
    update(0, eye);
    const [parent] = people(root);
    expect(parent.userData.activity).toBe('stroller');
    const stroller = root.getObjectByName('Stroller')!, wheel = stroller.getObjectByName('Stroller_Rear_L')!;
    const wheelAngle = wheel.rotation.y, jacket = (parent.getObjectByName('torso') as THREE.Mesh).geometry, x = parent.position.x;
    update(.2,eye);
    expect(stroller.position.x).toBeGreaterThan(parent.position.x);
    expect(wheel.rotation.y).not.toBe(wheelAngle);
    update(.2,new THREE.Vector3(10,400,3));
    expect(root.children).not.toContain(stroller);
    update(2,eye);
    expect(people(root)).toEqual([parent]);
    expect(parent.position.x-x).toBeCloseTo(2 * streetOuting(1, false, climate, 'closed')!.speed);
    const id = parent.userData.resident;
    climate = clock(11,'winter'); update(2,eye);
    expect((parent.getObjectByName('torso') as THREE.Mesh).geometry).not.toBe(jacket);
    expect(parent.userData.resident).toBe(id);
    climate = clock(23); update(3,eye);
    expect(root.getObjectByName('Stroller')).toBeUndefined();
});

test('a family walks in the park by day and a couple shares a route, turns and pauses together in the evening', () => {
    const root = new THREE.Group(), eye = new THREE.Vector3(65,0,5);
    let climate = clock(12);
    const update = createStreetWalkers(root, [walk(0,true)], () => climate);
    update(0, eye);
    expect(people(root).map(p=>p.userData.profile)).toEqual(['Child','Adult']);
    climate = clock(19); update(0,eye);
    const [a,b] = people(root);
    expect([a.userData.activity,b.userData.activity]).toEqual(['couple','couple']);
    const couple = streetOuting(0, true, climate, 'closed')!;
    const turnStart = 80 / couple.speed + .65 - 2;
    update(turnStart + .2, eye);
    const before = a.position.clone(), heading = a.rotation.z;
    update(turnStart + couple.pause / 2, eye);
    expect(a.position.equals(before)).toBe(true);
    expect(a.rotation.z).toBeGreaterThan(heading);
    expect(a.position.distanceTo(b.position)).toBeCloseTo(.76);
    update(turnStart + couple.pause + 2, eye);
    expect(a.position.x).toBeLessThan(before.x);
    climate = clock(2); update(87, eye);
    expect(people(root)).toHaveLength(0);
});

test('normal map cameras share the resident while each displays its own level, and the skyline culls figures', () => {
    const root = new IndexedLandscape(), scene = new THREE.Scene();
    root.userData.worldBounds = [0,-5,80,5];
    root.position.set(100,80,0); scene.add(root); setFixedMapForView(scene, root);
    root.updateStreetWalkers = createStreetWalkers(root,[walk(0)], () => clock(12));
    const camera = new THREE.PerspectiveCamera();
    const render = (height: number) => {
        camera.position.set(103,80,height);
        updateLandscapeRange(camera,scene,1);
        const meshes: THREE.Mesh[] = [];
        root.traverseVisible(node => { if ((node as THREE.Mesh).isMesh) meshes.push(node as THREE.Mesh); });
        return meshes;
    };
    const close = render(3);
    expect(close.find(m=>m.name === 'head')?.geometry.userData.civilianPortrait).toBe(true);
    const person = people(root)[0];
    for (const [height, budget] of [[30,800],[75,320],[105,120]]) {
        const far = render(height);
        expect(far).toHaveLength(1);
        expect(far[0].geometry.index!.count / 3).toBeLessThanOrEqual(budget);
        expect(render(3)).toEqual(close);
    }
    expect(render(200)).toHaveLength(0);
    render(3); expect(people(root)[0]).toBe(person);
});
