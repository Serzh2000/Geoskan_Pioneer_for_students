import { jest } from '@jest/globals';

jest.unstable_mockModule('fengari-web', () => ({
    lua: {}, lauxlib: {}, lualib: {}, to_luastring: (value: string) => value, to_jsstring: (value: unknown) => value
}));
jest.unstable_mockModule('../public/modules/shared/logging/logger.js', () => ({ log: () => {}, logError: () => {} }));

const bridgeWindow = { addEventListener: () => {} };
Object.assign(globalThis, { window: bridgeWindow, document: { getElementById: () => null } });

const { createDroneState, drones, simSettings } = await import('../public/modules/core/state.js');
const { setDroneFsmState } = await import('../public/modules/autopilot/fsm.js');
const { setDroneAutopilotParameter, syncAutopilotRuntimeFromValues } = await import('../public/modules/autopilot/params-runtime.js');
const { updatePhysics } = await import('../public/modules/physics/index.js');
const { installJsRuntimeAPI } = await import('../public/modules/python/pioneer-js-bridge.js');
const { ros2StateOf } = await import('../public/modules/python/pioneer-ros2-bridge.js');
const { updateSimulatedImu } = await import('../public/modules/sensors/imu.js');
installJsRuntimeAPI();

const api = bridgeWindow as unknown as {
    pioneer2_motion(id: string): number[];
    pioneer2_mag(id: string): readonly [number, number, number];
    pioneer_get_optical_flow(id: string): [number, number, number];
};
const STEP = 1 / 120;
let nextId = 0;
const droneOf = (model: Parameters<typeof createDroneState>[5] = 'pioneer-basic', z = 0) =>
    createDroneState(`sensor-${++nextId}`, 'Sensor test', 0, 0, z, model);
const tick = () => updatePhysics(STEP);

test('Sensors_rates_compass changes the held SDK2 field independently for two drones', () => {
    syncAutopilotRuntimeFromValues({});
    simSettings.gamepadConnected = false;
    const slow = droneOf();
    const fast = droneOf('pioneer-mini2');
    expect(setDroneAutopilotParameter(slow.id, 'Sensors_rates_compass', 5)).toBe(true);
    expect(setDroneAutopilotParameter(fast.id, 'Sensors_rates_compass', 100)).toBe(true);

    // Both initialized pages have a useful field before the first physics tick.
    expect(api.pioneer2_mag(slow.id)[0]).toBeCloseTo(0.2);
    expect(api.pioneer2_mag(fast.id)[0]).toBeCloseTo(0.2);
    tick();
    slow.orientation.yaw = Math.PI / 2;
    fast.orientation.yaw = Math.PI / 2;

    for (let i = 0; i < 4; i++) {
        tick();
        expect(api.pioneer2_mag(slow.id)[0]).toBeCloseTo(0.2);
    }
    expect(api.pioneer2_mag(fast.id)[0]).toBeCloseTo(0);
    expect(api.pioneer2_mag(fast.id)[1]).toBeCloseTo(-0.2);
    expect(api.pioneer2_mag(fast.id)[2]).toBe(-0.45);
    expect(api.pioneer2_motion(slow.id)[11]).toBeCloseTo(Math.PI / 2);
    expect(ros2StateOf(slow.id)?.pos).toEqual([0, 0, 0]);

    for (let i = 0; i < 24; i++) tick();
    expect(api.pioneer2_mag(slow.id)).toEqual(api.pioneer2_mag(fast.id));
});

test.each([
    ['Offsets_mag1_xOffset', 0],
    ['Offsets_mag1_yOffset', 1],
    ['Offsets_mag1_zOffset', 2]
] as const)('%s corrects only that SDK2 magnetic axis at its next sample', (key, axis) => {
    const calibrated = droneOf('pioneer-mini2');
    const reference = droneOf('pioneer-mini2');
    setDroneAutopilotParameter(calibrated.id, 'Sensors_rates_compass', 5);
    tick();
    const initial = api.pioneer2_mag(reference.id);
    expect(setDroneAutopilotParameter(calibrated.id, key, 0.125)).toBe(true);
    tick();
    expect(api.pioneer2_mag(calibrated.id)).toEqual(initial);
    for (let i = 0; i < 24; i++) tick();
    expect(api.pioneer2_mag(reference.id)).toEqual(initial);
    expect(api.pioneer2_mag(calibrated.id)).toEqual(initial.map((value, index) => index === axis ? value - 0.125 : value));
});

test('ICM20689_bandwidth changes the measured response to the same contact impulse', () => {
    function response(code: number) {
        syncAutopilotRuntimeFromValues({ ICM20689_bandwidth: code });
        const drone = droneOf();
        tick();
        drone.vel.x = 2;
        tick();
        return Math.abs(api.pioneer2_motion(drone.id)[3]);
    }
    expect(response(0)).toBeGreaterThan(3 * response(6));
});

beforeEach(() => {
    for (const id of Object.keys(drones)) delete drones[id];
    simSettings.gamepadConnected = false;
    syncAutopilotRuntimeFromValues({});
    jest.spyOn(Math, 'random').mockReturnValue(0.5);
});
afterEach(() => jest.restoreAllMocks());

test.each([
    ['ICM20689_accelRange', 'pioneer-basic', 0, 3, 2, 16],
    ['ICM40609_accelRange', 'pioneer-mini2', 3, 0, 4, 32]
] as const)('%s limits acceleration on the corresponding sensor chip', (key, model, narrow, wide, narrowG, wideG) => {
    const measure = (value: number) => {
        syncAutopilotRuntimeFromValues({ [key]: value });
        const drone = droneOf(model);
        // A ground contact removes the horizontal velocity on the next step.
        drone.vel.x = 4;
        tick();
        return api.pioneer2_motion(drone.id)[3];
    };
    expect(measure(narrow)).toBeCloseTo(-narrowG * 9.81);
    expect(measure(wide)).toBeCloseTo(-wideG * 9.81);
});

test.each([
    ['ICM20689_gyroRange', 'pioneer-basic', 0, 3, 250, 2000],
    ['ICM40609_gyroRange', 'pioneer-mini2', 7, 0, 15.625, 2000]
] as const)('%s limits angular velocity on the corresponding sensor chip', (key, model, narrow, wide, narrowDegrees, wideDegrees) => {
    const measure = (value: number) => {
        syncAutopilotRuntimeFromValues({ [key]: value });
        const drone = droneOf(model);
        drone.orientation.roll = 0.6;
        tick();
        return api.pioneer2_motion(drone.id)[7];
    };
    expect(measure(narrow)).toBeCloseTo(-narrowDegrees * Math.PI / 180);
    expect(measure(wide)).toBeCloseTo(-wideDegrees * Math.PI / 180);
});

test.each([
    ['Offsets_accel_xOffset', 3, 9.81],
    ['Offsets_accel_yOffset', 4, 9.81],
    ['Offsets_accel_zOffset', 5, 9.81],
    ['Offsets_gyro_xOffset', 6, 1],
    ['Offsets_gyro_yOffset', 7, 1],
    ['Offsets_gyro_zOffset', 8, 1]
] as const)('%s changes only its own measured axis', (key, component, unit) => {
    const drone = droneOf();
    tick();
    const initial = api.pioneer2_motion(drone.id);
    syncAutopilotRuntimeFromValues({ [key]: 0.25 });
    tick();
    const adjusted = api.pioneer2_motion(drone.id);
    expect(adjusted[component]).toBeCloseTo(initial[component] - 0.25 * unit);
    expect(adjusted.slice(3, 9).filter((_, index) => index !== component - 3))
        .toEqual(initial.slice(3, 9).filter((_, index) => index !== component - 3));
    expect(drone.pos).toEqual({ x: 0, y: 0, z: 0 });
    expect(initial.slice(3, 9)).toEqual([0, 0, 9.81, 0, 0, 0]);
});

test.each([
    ['ICM20689_sampleRate', [3, 7]],
    ['Sensors_rates_accel', [3]],
    ['Sensors_rates_gyro', [7]]
] as const)('%s holds readings between physical samples', (key, measuredComponents) => {
    const measure = (rate: number) => {
        syncAutopilotRuntimeFromValues({ [key]: rate });
        const drone = droneOf();
        tick();
        drone.vel.x = 0.1;
        drone.orientation.roll = 0.02;
        tick();
        return api.pioneer2_motion(drone.id);
    };
    const slow = measure(20);
    const fast = measure(250);
    for (const component of measuredComponents) {
        expect(slow[component]).toBe(0);
        expect(fast[component]).toBeLessThan(-1);
    }
});

test('IMU publishes specific force in body axes and optical flow uses uncalibrated rotation once', () => {
    syncAutopilotRuntimeFromValues({ Offsets_gyro_xOffset: 0.5 });
    const drone = droneOf('pioneer-basic', 2);
    const previousAttitude = { pitch: 0, roll: 0, yaw: 0 };
    const previousVelocity = { ...drone.vel };
    drone.orientation.pitch = 0.1;
    updateSimulatedImu(drone, previousVelocity, previousAttitude, 0.1);
    const motion = api.pioneer2_motion(drone.id);
    const snapshot = ros2StateOf(drone.id)!;
    expect(motion[4]).toBeCloseTo(9.81 * Math.sin(0.1));
    expect(motion[5]).toBeCloseTo(9.81 * Math.cos(0.1));
    expect(motion[6]).toBeCloseTo(0.5);
    expect(snapshot.accel).toEqual(motion.slice(3, 6));
    expect(snapshot.gyro).toEqual(motion.slice(6, 9));
    expect(snapshot.flow[0] - snapshot.flow[1]).toBeCloseTo(1);
});

test('Copter_optFlow_scale calibrates the shared angular measurement', () => {
    const measure = (value: number) => {
        syncAutopilotRuntimeFromValues({ Copter_optFlow_scale: value });
        const drone = droneOf('pioneer-basic', 2);
        drone.vel.y = 2;
        const reading = api.pioneer_get_optical_flow(drone.id);
        expect(ros2StateOf(drone.id)?.flow).toEqual(reading.slice(0, 2));
        return reading;
    };
    const full = measure(0.048);
    const half = measure(0.024);
    expect(half).toEqual([full[0] / 2, full[1] / 2, full[2]]);
});

test('Copter_optFlow_bandwidth damps changes and repeated readers do not change the stream', () => {
    const measure = (bandwidth: number, repeatedReads: boolean) => {
        syncAutopilotRuntimeFromValues({ Copter_optFlow_bandwidth: bandwidth });
        const drone = droneOf('pioneer-basic', 2);
        const initial = api.pioneer_get_optical_flow(drone.id)[0];
        drone.target_pos = { x: 0, y: 5, z: 2 };
        setDroneFsmState(drone, 'FLYING_MOVING');
        for (let i = 0; i < 36; i++) {
            tick();
            if (repeatedReads) {
                const reading = api.pioneer_get_optical_flow(drone.id);
                expect(ros2StateOf(drone.id)?.flow).toEqual(reading.slice(0, 2));
            }
        }
        return api.pioneer_get_optical_flow(drone.id)[0] - initial;
    };
    const narrow = measure(0.1, false);
    const wide = measure(20, false);
    expect(wide).toBeGreaterThan(narrow * 2);
    expect(measure(20, true)).toBeCloseTo(wide, 8);
});
