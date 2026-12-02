import { jest } from '@jest/globals';

jest.unstable_mockModule('fengari-web', () => ({
    lua: {}, lauxlib: {}, lualib: {}, to_luastring: (value: string) => value, to_jsstring: (value: unknown) => value
}));
jest.unstable_mockModule('../public/modules/shared/logging/logger.js', () => ({ log: () => {}, logError: () => {} }));

const bridgeWindow = { addEventListener: () => {} };
Object.assign(globalThis, { window: bridgeWindow, document: { getElementById: () => null } });

const { createDroneState, drones, simSettings } = await import('../public/modules/core/state.js');
const { enterPreflight, enterTakeoffProcess, setDroneFsmState } = await import('../public/modules/autopilot/fsm.js');
const { syncAutopilotRuntimeFromValues } = await import('../public/modules/autopilot/params-runtime.js');
const { updatePhysics } = await import('../public/modules/physics/index.js');
const { readMotorRpm } = await import('../public/modules/physics/motors.js');
const { ros2StateOf } = await import('../public/modules/python/pioneer-ros2-bridge.js');
const { installJsRuntimeAPI } = await import('../public/modules/python/pioneer-js-bridge.js');
installJsRuntimeAPI();
const sdkRpm = (bridgeWindow as unknown as { pioneer2_motors_rpm(id: string): number[] }).pioneer2_motors_rpm;

const step = () => updatePhysics(0.01);
const duration = (seconds: number) => {
    for (let i = 0; i < Math.round(seconds * 100); i++) step();
};

beforeEach(() => {
    for (const id of Object.keys(drones)) delete drones[id];
    simSettings.gamepadConnected = false;
    syncAutopilotRuntimeFromValues({});
});

test.each(['pioneer-basic', 'pioneer-mini2'] as const)('default %s starts immediately and reaches a hover', (model) => {
    const drone = createDroneState(model, model, 0, 0, 0, model);
    expect(enterPreflight(drone)).toBe(true);
    expect(enterTakeoffProcess(drone)).toBe(true);
    duration(3);
    expect(drone.pos.z).toBeCloseTo(0.4, 1);
    expect(drone.fsmState).toBe('FLYING_HOVER');
    expect(readMotorRpm(drone).every(rpm => rpm > 0 && rpm < 20000)).toBe(true);
});

test('ordinary RC flight takes off from the ground on the arm switch and throttle', () => {
    simSettings.gamepadConnected = true;
    const drone = createDroneState('rc-takeoff', 'RC takeoff');
    drone.rcChannels[2] = 1000;
    drone.rcChannels[4] = 2000;
    drone.rcChannels[5] = 2000;
    step();
    expect(drone.fsmState).toBe('PREFLIGHT');
    expect(drone.pos.z).toBe(0);

    drone.rcChannels[2] = 2000;
    step();
    expect(drone.fsmState).toBe('TAKEOFF_PROCESS');
    duration(1);
    expect(drone.pos.z).toBeGreaterThan(0.35);
});

test('historical Mini 2 limits accept the modeled spin-up', () => {
    syncAutopilotRuntimeFromValues({
        Copter_motorCheckTime: 10, Copter_startRpmMin: 3500, Copter_startRpmMax: 9000,
        Copter_startRpmSigma: 60000, Copter_stallRpm: 65535
    });
    const drone = createDroneState('mini2-historical', 'Mini 2', 0, 0, 0, 'pioneer-mini2');
    expect(enterPreflight(drone)).toBe(true);
    duration(0.3);
    const rpm = readMotorRpm(drone);
    expect(Math.min(...rpm)).toBeGreaterThan(3500);
    expect(Math.max(...rpm)).toBeLessThan(9000);
    expect(enterTakeoffProcess(drone)).toBe(true);
    duration(3);
    expect(drone.fsmState).toBe('FLYING_HOVER');
});

test.each([
    ['short timeout', { Copter_motorCheckTime: 0.05 }],
    ['low max', { Copter_startRpmMax: 1999 }],
    ['interval that permits only stationary motors', { Copter_startRpmMin: 0, Copter_startRpmMax: 0 }],
    ['speed beyond the idle ramp', { Copter_startRpmMin: 4000, Copter_startRpmMax: 5000 }],
    ['spread below the achievable spread', { Copter_startRpmSigma: 10 }],
    ['speed interval narrower than the spread', { Copter_startRpmMin: 2000, Copter_startRpmMax: 2001 }]
] as const)('motor check rejects %s', (_caseName, params) => {
    syncAutopilotRuntimeFromValues(params);
    const drone = createDroneState('invalid-motor-check', 'Motor check');
    expect(enterPreflight(drone)).toBe(true);
    expect(enterTakeoffProcess(drone)).toBe(false);
    expect(drone.fsmState).toBe('PREFLIGHT');
});

test('zero timeout bypasses validation without changing the model', () => {
    syncAutopilotRuntimeFromValues({ Copter_motorCheckTime: 0, Copter_startRpmMin: 5000 });
    const drone = createDroneState('motor-check-disabled', 'Motor check');
    expect(enterPreflight(drone)).toBe(true);
    expect(enterTakeoffProcess(drone)).toBe(true);
});

test('SDK2 and ROS2 read the same four motors during spin-up and flight', () => {
    const drone = createDroneState('rpm-telemetry', 'Motor telemetry');
    expect(sdkRpm(drone.id)).toEqual([0, 0, 0, 0]);
    expect(enterPreflight(drone)).toBe(true);
    duration(0.08);
    const initial = sdkRpm(drone.id);
    expect(initial).toEqual(ros2StateOf(drone.id)?.motors_rpm);
    expect(new Set(initial).size).toBe(4);
    duration(0.1);
    expect(sdkRpm(drone.id)[0]).toBeGreaterThan(initial[0]);
    expect(enterTakeoffProcess(drone)).toBe(true);
    duration(0.3);
    const airborne = sdkRpm(drone.id);
    expect(airborne).toEqual(ros2StateOf(drone.id)?.motors_rpm);
    expect(airborne[0]).toBeGreaterThan(initial[0]);
});

test('crossing the flight stall threshold cuts power and holds RC rearm until the switch is reset', () => {
    syncAutopilotRuntimeFromValues({ Copter_stallRpm: 10000 });
    simSettings.gamepadConnected = true;
    const drone = createDroneState('motor-stall', 'Motor stall');
    drone.rcChannels[5] = 2000;
    expect(enterPreflight(drone)).toBe(true);
    drone.pos.z = 0.7;
    drone.target_pos = { ...drone.pos };
    setDroneFsmState(drone, 'FLYING_HOVER');
    expect(Math.max(...readMotorRpm(drone))).toBeGreaterThan(10000);
    step();
    expect(drone.status).toBe('DISARMED_FALL');
    expect(sdkRpm(drone.id)).toEqual([0, 0, 0, 0]);
    duration(0.8);
    expect(drone.fsmState).toBe('IDLE');
    drone.rcChannels[5] = 1000;
    step();
    drone.rcChannels[5] = 2000;
    step();
    expect(drone.fsmState).toBe('PREFLIGHT');
});
