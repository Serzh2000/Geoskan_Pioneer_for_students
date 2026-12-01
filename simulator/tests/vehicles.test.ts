import { jest } from '@jest/globals';
import * as THREE from 'three';
import { createVehicleMesh } from '../public/modules/environment/obstacles/vehicles.js';

const environment = new THREE.Group();
jest.unstable_mockModule('../public/modules/environment/index.js', () => ({ envGroup: environment }));
const { commandVehicle, resetVehicles, updateVehicles } = await import('../public/modules/vehicles/engine.js');

afterEach(() => environment.clear());

test.each([
    ['once', 0.25],
    ['loop', 0.25],
    ['pingpong', -0.25]
] as const)('the sedan rolls the distance driven at an open route end in %s mode', (mode, travel) => {
    const road = new THREE.Group();
    road.userData = { supportsPoints: true, featureKind: 'road', points: [{ x: 0, y: 0 }, { x: 20, y: 0 }] };
    const car = createVehicleMesh('car', {
        routeId: road.uuid, startOffset: 0.87, speed: 1, accel: 10, mode,
        marker: { enabled: false, kind: 'ArUco', id: '7', size: 0.9 }
    });
    environment.add(road, car);
    const wheels = car.children[0].children.filter(child => child.name.startsWith('Sedan_Wheel_'));
    expect(wheels).toHaveLength(4);

    updateVehicles(1);
    wheels.forEach(wheel => expect(wheel.rotation.y).toBe(0));
    commandVehicle(car, { go: true });
    updateVehicles(0.75);
    // Starting at 17.4 m leaves 0.25 m to the end, then ping-pong mode reverses by 0.5 m.
    wheels.forEach(wheel => expect(wheel.rotation.y).toBeCloseTo(travel / 0.325, 5));

    resetVehicles();
    wheels.forEach(wheel => expect(wheel.rotation.y).toBe(0));
});
