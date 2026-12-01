import * as THREE from 'three';
import { fixedMapView, groundOverview, setFixedMapForView } from '../public/modules/scene/core/ground-overview.js';
import { updateLandscapeRange } from '../public/modules/scene/core/quality.js';
import { updateCamera } from '../public/modules/scene/core/camera.js';
import { DroneOrbitControls } from '../public/modules/scene/core/DroneOrbitControls.js';
import { DRONE_DIMENSIONS } from '../public/modules/core/drone-dimensions.js';
import { dronePoseForRestore, parseSceneSession } from '../public/modules/app/scene-session-data.js';

beforeEach(() => {
    Object.assign(globalThis, {
        window: new EventTarget(),
        document: Object.assign(new EventTarget(), { getElementById: () => null })
    });
});

test.each([1.75, .46])('terrain overview fits every corner at aspect %s', aspect => {
    const camera = new THREE.PerspectiveCamera(50, aspect, .025, 300);
    const environment = new THREE.Group(), root = new THREE.Group();
    root.userData.trainingLayout = { size: 180 };
    root.position.set(12, -8, 3); root.rotation.z = .3; root.scale.setScalar(1.25);
    environment.add(root);
    const overview = groundOverview(camera, environment);
    camera.position.copy(overview.position); camera.up.set(0, 1, 0);
    camera.lookAt(overview.target); camera.far = overview.far;
    camera.updateMatrixWorld(); camera.updateProjectionMatrix();
    for (const x of [-90, 90]) for (const y of [-90, 90]) {
        const point = new THREE.Vector3(x, y, 25).applyMatrix4(root.matrixWorld).project(camera);
        expect(Math.abs(point.x)).toBeLessThan(1);
        expect(Math.abs(point.y)).toBeLessThan(1);
        expect(point.z).toBeLessThan(1);
    }
});

test('empty scenes keep the close ground view; hidden presets are ignored', () => {
    const camera = new THREE.PerspectiveCamera(50, 2, .025, 300);
    const env = new THREE.Group(), hidden = new THREE.Group();
    hidden.userData.trainingLayout = { size: 180 }; hidden.visible = false; env.add(hidden);
    expect(groundOverview(camera, env).position.toArray()).toEqual([0, 0, 24]);
});

test('a close free orbit keeps a high-altitude subject in view', () => {
    const camera = new THREE.PerspectiveCamera(50, 1, .025, 300);
    const controls = new DroneOrbitControls(camera, new EventTarget() as HTMLElement);
    controls.target.set(0, 0, 100);
    controls.radius = .5;
    controls.update();
    camera.userData.preserveOrbitOnEntry = true;
    updateCamera(camera, new THREE.Object3D(), controls, 'free');
    camera.updateMatrixWorld();
    expect(controls.target.clone().project(camera).z).toBeGreaterThan(-1);
});

test('orbit limits and clipping follow the fixed map after it is moved and scaled', () => {
    const scene = new THREE.Scene(), environment = new THREE.Group(), map = new THREE.Group();
    scene.add(environment); environment.add(map);
    map.userData.worldBounds = [-100, -200, 300, 400];
    setFixedMapForView(scene, map);
    map.position.set(5000, 1000, 60);
    map.rotation.z = Math.PI / 2;
    map.scale.setScalar(2);
    const view = fixedMapView(scene)!;
    expect(view.bounds.min.distanceTo(new THREE.Vector3(4200, 800, 60))).toBeLessThan(1e-8);
    expect(view.bounds.max.distanceTo(new THREE.Vector3(5400, 1600, 60))).toBeLessThan(1e-8);
    const drone = new THREE.Object3D(), camera = new THREE.PerspectiveCamera(50, 1, .025, 300);
    const controls = new DroneOrbitControls(camera, new EventTarget() as HTMLElement);
    const originalRadius = controls.maxRadius;
    updateCamera(camera, drone, controls, 'free', undefined, 0, environment);
    expect(controls.maxTargetDistance).toBeGreaterThan(5400);
    const originalFar = camera.far;
    camera.position.set(5300, 900, 110);
    updateLandscapeRange(camera, scene, 2);
    expect(camera.far).toBe(1050);
    setFixedMapForView(scene);
    updateLandscapeRange(camera, scene, 2);
    expect(camera.far).toBe(originalFar);
    updateCamera(camera, drone, controls, 'free', undefined, 0, environment);
    expect(controls.maxRadius).toBe(originalRadius);
});

test.each([false, true])('free view preserves an explicit object focus (has already rendered: %s)', (hasAlreadyRendered) => {
    const camera = new THREE.PerspectiveCamera(50, 1.75, .025, 300), drone = new THREE.Object3D();
    const controls = { enabled: false, target: new THREE.Vector3(39.6, 61.2, 3), update: () => {} };
    if (hasAlreadyRendered) updateCamera(camera, drone, controls, 'ground');
    camera.position.set(50, 40, 25); camera.userData.preserveOrbitOnEntry = true;
    updateCamera(camera, drone, controls, 'free');
    expect(camera.position.toArray()).toEqual([50,40,25]);
    expect(controls.target.toArray()).toEqual([39.6,61.2,3]);
    expect(camera.userData.preserveOrbitOnEntry).toBe(false);
});

test.each([1.75, .46])('the startup drone view shows the launch surface and follows the airframe at aspect %s', (aspect) => {
    const camera = new THREE.PerspectiveCamera(50, aspect, .025, 300);
    const drone = new THREE.Object3D();
    const controls = new DroneOrbitControls(camera, new EventTarget() as HTMLElement);
    const airframe = DRONE_DIMENSIONS['pioneer-basic'];
    const center = new THREE.Vector3(0, 0, airframe.height / 2);

    updateCamera(camera, drone, controls, 'drone');
    camera.updateMatrixWorld();
    const startDistance = controls.radius;
    expect(controls.target.toArray()).toEqual(center.toArray());
    const pad = new THREE.Vector3(0, 0.29, 0).project(camera);
    expect(Math.abs(pad.x)).toBeLessThan(1);
    expect(Math.abs(pad.y)).toBeLessThan(1);

    updateCamera(camera, drone, controls, 'ground');
    updateCamera(camera, drone, controls, 'drone');
    expect(controls.radius).toBeGreaterThanOrEqual(startDistance);
    expect(controls.radius).toBeGreaterThanOrEqual(airframe.width * 6.7);
    drone.position.set(10, 5, 2);
    updateCamera(camera, drone, controls, 'drone');
    expect(controls.target.toArray()).toEqual(center.add(drone.position).toArray());
});

test.each([
    [800, 570, 'pioneer-basic'], [390, 760, 'pioneer-basic'],
    [800, 570, 'pioneer-mini2'], [390, 760, 'pioneer-mini2']
] as const)('the first visible free-orbit view frames the restored drone at %i × %i (%s)', (width, height, model) => {
    const camera = new THREE.PerspectiveCamera(50, 1, .025, 300);
    const drone = new THREE.Object3D();
    drone.userData.droneModel = model;
    const airframe = DRONE_DIMENSIONS[model];
    const controls = new DroneOrbitControls(camera, new EventTarget() as HTMLElement);
    const viewport = { clientWidth: 0, clientHeight: 0 };
    const session = parseSceneSession(JSON.stringify({
        version: 1, objects: [], drones: { active: { x: 146, y: -88, z: 1, pitch: 0, roll: 0, yaw: 0 } }
    }))!;
    const saved = dronePoseForRestore(session.drones.active);
    drone.position.set(saved.x, saved.y, saved.z);
    const frame = () => updateCamera(camera, drone, controls, 'free', undefined, 0, undefined, viewport as HTMLElement);

    frame();
    expect(controls.enabled).toBe(false);
    viewport.clientWidth = width;
    viewport.clientHeight = height;
    frame();
    camera.updateMatrixWorld();

    expect(controls.enabled).toBe(true);
    expect(controls.panEnabled).toBe(true);
    const center = drone.position.clone().add(new THREE.Vector3(0, 0, airframe.height / 2));
    expect(controls.target.toArray()).toEqual(center.toArray());
    expect(camera.aspect).toBeCloseTo(width / height);
    const projected = [];
    for (const x of [-airframe.width / 2, airframe.width / 2]) {
        for (const y of [-airframe.depth / 2, airframe.depth / 2]) {
            for (const z of [0, airframe.height]) {
                const point = drone.position.clone().add(new THREE.Vector3(x, y, z)).project(camera);
                expect(Math.abs(point.x)).toBeLessThan(1 / 3);
                expect(Math.abs(point.y)).toBeLessThan(1 / 3);
                projected.push(point);
            }
        }
    }
    const xs = projected.map(point => point.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(.18);

    // Later frames keep a manual pan, even when the active drone moves.
    controls.panBy(1, 2, 0);
    const movedTarget = controls.target.clone();
    drone.position.x += 5;
    frame();
    expect(controls.target.toArray()).toEqual(movedTarget.toArray());
});
