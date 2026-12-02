import * as THREE from 'three';
import { setupLuaSim } from './helpers/lua-sim-harness.js';

const bridgeWindow = { addEventListener: () => {} };
Object.assign(globalThis, { window: bridgeWindow });
await setupLuaSim();
const { createDroneState, removeDroneState } = await import('../public/modules/core/state.js');
const { syncAutopilotRuntimeFromValues } = await import('../public/modules/autopilot/params-runtime.js');
const { runLuaScript, stopLuaScript } = await import('../public/modules/lua/runtime.js');
const { installJsRuntimeAPI } = await import('../public/modules/python/pioneer-js-bridge.js');
const { ros2StateOf } = await import('../public/modules/python/pioneer-ros2-bridge.js');
const { measureSurfaceBelow } = await import('../public/modules/sensors/downward.js');
const environment = await import('../public/modules/environment/index.js');
installJsRuntimeAPI();

const sdk = bridgeWindow as unknown as {
    pioneer_get_dist_sensor_data(id: string): number | null;
    pioneer_get_optical_range(id: string): number | null;
    pioneer2_ranger(id: string): number[];
};
let sequence = 0;
const droneAt = (height: number, x = 0, model: Parameters<typeof createDroneState>[5] = 'pioneer-basic') =>
    createDroneState(`rangefinder-${++sequence}`, 'Rangefinder test', x, 0, height, model);
afterEach(() => syncAutopilotRuntimeFromValues({}));

test.each([
    [4, 2, 4, 'valid'],
    [4.001, 2, null, 'too-far'],
    [100, 2, null, 'too-far'],
    [2, 0, null, 'inactive']
] as const)('Classic laser at z=%s, nav=%s keeps the Lua/SDK and ROS contracts', (height, nav, expected, status) => {
    syncAutopilotRuntimeFromValues({ Flight_com_navSystem: nav });
    const drone = droneAt(height);
    try {
        expect(measureSurfaceBelow(drone.pos).range).toBe(height);
        expect(sdk.pioneer_get_dist_sensor_data(drone.id)).toBe(expected);
        expect(ros2StateOf(drone.id)).toMatchObject({ dist: expected, dist_status: status, dist_max: 4 });
        drone.running = true;
        const numeric = expected ?? 0;
        runLuaScript(drone.id, `
            assert(Sensors.range() == ${numeric})
            assert(Sensors.tof() == ${numeric * 1000})
            local leds = Ledbar.new(4)
            leds:set(0, 0, 1, 0)
        `);
        expect(drone.leds[0].g).toBe(255);
    } finally {
        stopLuaScript(drone.id);
        removeDroneState(drone.id);
    }
});

test('a nearby roof remains visible to the classic laser even at world z=100', () => {
    Object.assign(document, {
        documentElement: { dataset: {}, getAttribute: () => null },
        body: { dataset: {}, classList: { contains: () => false } },
        createElement: () => ({ getContext: () => null, style: {}, append: () => {}, appendChild: () => {} }),
        createElementNS: () => new EventTarget()
    });
    Object.assign(window, { removeEventListener: () => {}, dispatchEvent: () => true });
    environment.setupEnvironment(new THREE.Scene());
    const roof = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial());
    roof.position.set(20, 0, 97);
    environment.envGroup.add(roof);
    environment.envGroup.updateMatrixWorld(true);
    const drone = droneAt(100, 20);
    try {
        expect(sdk.pioneer_get_dist_sensor_data(drone.id)).toBeCloseTo(2);
        expect(ros2StateOf(drone.id)).toMatchObject({ dist: 2, dist_status: 'valid', dist_max: 4 });
    } finally {
        removeDroneState(drone.id);
        roof.removeFromParent();
        roof.geometry.dispose();
        roof.material.dispose();
    }
});

test('optical-flow distance and Mini 2 Ranger do not inherit the Classic laser limiter', () => {
    const basic = droneAt(5, 800);
    const mini = droneAt(5, 800, 'pioneer-mini2');
    try {
        expect(sdk.pioneer_get_dist_sensor_data(basic.id)).toBeNull();
        expect(sdk.pioneer_get_optical_range(basic.id)).toBe(5);
        expect(sdk.pioneer_get_dist_sensor_data(mini.id)).toBe(5);
        expect(sdk.pioneer2_ranger(mini.id)[4]).toBe(4);
    } finally {
        removeDroneState(basic.id);
        removeDroneState(mini.id);
    }
});
