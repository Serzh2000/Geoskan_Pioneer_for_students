import { jest } from '@jest/globals';

jest.unstable_mockModule('fengari-web', () => ({
    lua: {}, lauxlib: {}, lualib: {}, to_luastring: (value: string) => value, to_jsstring: (value: unknown) => value
}));
jest.unstable_mockModule('../public/modules/shared/logging/logger.js', () => ({ log: () => {}, logError: () => {} }));

const bridgeWindow = { addEventListener: () => {}, dispatchEvent: () => true };
Object.assign(globalThis, { window: bridgeWindow, document: { getElementById: () => null } });

const { createDroneState, drones, resetState, setCurrentDrone, simSettings } = await import('../public/modules/core/state.js');
const { applyGoToLocalPointRequest, enterPreflight, enterTakeoffProcess, setDroneFsmState } = await import('../public/modules/autopilot/fsm.js');
const { syncAutopilotRuntimeFromValues, getAutopilotRtlState } = await import('../public/modules/autopilot/params-runtime.js');
const { updatePhysics } = await import('../public/modules/physics/index.js');
const { installJsRuntimeAPI } = await import('../public/modules/python/pioneer-js-bridge.js');
installJsRuntimeAPI();
const sdkApi = bridgeWindow as unknown as {
    pioneer_set_manual_speed(id: string, x: number, y: number, z: number, yaw: number): boolean;
    pioneer2_set_manual_speed(id: string, x: number, y: number, z: number, yaw: number, interval: number, bodyFixed: boolean): boolean;
    pioneer2_go_to(id: string, x: number, y: number, z: number, yaw: number, time: number): boolean;
};

const step = () => updatePhysics(0.01);
const duration = (seconds: number) => {
    for (let i = 0; i < Math.round(seconds * 100); i++) step();
};

let droneNumber = 0;
const armedDrone = (homeZ = 0) => {
    const drone = createDroneState(`failsafe-${++droneNumber}`, 'Failsafe test', 0, 0, homeZ);
    expect(enterPreflight(drone)).toBe(true);
    return drone;
};

beforeEach(() => {
    for (const id of Object.keys(drones)) delete drones[id];
    simSettings.gamepadConnected = true;
    syncAutopilotRuntimeFromValues({});
});

test('low voltage interrupts takeoff and wins over the simultaneous RTL threshold', () => {
    syncAutopilotRuntimeFromValues({ Flight_com_landingVol: 7.5, Flight_com_rtlVoltage: 8 });
    const drone = armedDrone();
    expect(enterTakeoffProcess(drone)).toBe(true);
    drone.pos.z = 0.3;
    drone.batteryVoltage = 7.4;
    drone.rcChannels[5] = 2000;
    expect(step).not.toThrow();
    expect(drone.fsmState).toBe('LANDING_PROCESS');
    expect(drone.vel.z).toBeLessThan(0);
    expect(getAutopilotRtlState(drone.id).active).toBe(false);
});

test.each([1000, 1500, 2000])('emergency descent overrides gamepad mode PWM %i and queued movement', (modePwm) => {
    syncAutopilotRuntimeFromValues({ Flight_com_landingVol: 7.5 });
    const drone = armedDrone();
    drone.pos.z = 2;
    drone.rcChannels[2] = 2000;
    drone.rcChannels[4] = modePwm;
    drone.rcChannels[5] = 2000;
    setDroneFsmState(drone, 'FLYING_HOVER');
    drone.batteryVoltage = 7.4;
    drone.manualVelocity = { x: 1, y: 1, z: 2, expiresAt: performance.now() + 1000 };
    drone.timedGoTo = { to: { x: 4, y: 4, z: 4 }, duration: 1, from: null, startTime: null };
    step();
    expect(drone.fsmState).toBe('LANDING_PROCESS');
    expect(drone.flightMode).toBe('AUTO');
    expect(drone.vel.z).toBeLessThan(0);
    expect(drone.manualVelocity).toBeNull();
    expect(drone.timedGoTo).toBeNull();
    expect(sdkApi.pioneer_set_manual_speed(drone.id, 0, 0, 1, 0)).toBe(false);

    drone.command_queue.push({ commandId: 3, source: 'direct', issuedAtMs: 0 });
    expect(step).not.toThrow();
    expect(drone.fsmState).toBe('LANDING_PROCESS');
});

test('GNSS selection returns to elevated home and uses a relative RTL altitude', () => {
    syncAutopilotRuntimeFromValues({
        Flight_com_navSystem: 0, Flight_com_rtlVoltage: 8, Flight_com_homeAlt: 1, Flight_com_returnAlt: 4
    });
    const drone = armedDrone(3);
    drone.pos = { x: 5, y: 0, z: 5 };
    drone.rcChannels[2] = 2000;
    drone.rcChannels[4] = 1000;
    drone.rcChannels[5] = 2000;
    setDroneFsmState(drone, 'FLYING_HOVER');
    drone.batteryVoltage = 7.9;
    drone.manualVelocity = { x: 2, y: 0, z: -2, expiresAt: performance.now() + 1000 };
    step();
    expect(drone.target_pos).toEqual({ x: 0, y: 0, z: 7 });
    expect(drone.vel.x).toBeLessThan(0);
    expect(drone.vel.z).toBeGreaterThan(0);
    expect(drone.flightMode).toBe('AUTO');
    expect(drone.manualVelocity).toBeNull();
    expect(sdkApi.pioneer2_set_manual_speed(drone.id, 1, 1, -2, 0, 2, false)).toBe(false);
    expect(sdkApi.pioneer2_go_to(drone.id, 1, 1, 5, 0, 3)).toBe(false);

    drone.pos = { x: 0, y: 0, z: 6 };
    step();
    expect(drone.target_pos).toEqual({ x: 0, y: 0, z: 4 });
});

test('positive charge threshold triggers RTL and explicit RC disarm remains available', () => {
    syncAutopilotRuntimeFromValues({ Flight_com_rtlCharge: 55 });
    const drone = armedDrone();
    drone.pos = { x: 2, y: 0, z: 2 };
    drone.rcChannels[5] = 2000;
    setDroneFsmState(drone, 'FLYING_HOVER');
    drone.battery = 50;
    drone.batteryChargeMah = 900;
    drone.batteryVoltage = 7.5;
    step();
    expect(getAutopilotRtlState(drone.id).active).toBe(true);

    drone.rcChannels[5] = 1000;
    step();
    expect(drone.status).toBe('DISARMED_FALL');
});

test('RTL settles at the home altitude allowed by the ceiling', () => {
    syncAutopilotRuntimeFromValues({
        Flight_com_rtlVoltage: 8, Flight_com_homeAlt: 2, Flight_com_maxAltitude: 0.5
    });
    const drone = armedDrone();
    drone.pos.z = 0.3;
    drone.target_pos = { ...drone.pos };
    drone.batteryVoltage = 7.9;
    drone.rcChannels[5] = 2000;
    setDroneFsmState(drone, 'FLYING_HOVER');
    duration(3);
    expect(drone.pos.z).toBeCloseTo(0.5);
    expect(drone.fsmState).toBe('FLYING_HOVER');
});

test.each([0, 1])('Flight_com_landAtHome=%i controls touchdown after an otherwise identical RTL', shouldLand => {
    simSettings.gamepadConnected = false;
    syncAutopilotRuntimeFromValues({ Flight_com_rtlVoltage: 8, Flight_com_landAtHome: shouldLand, Flight_com_homeAlt: 0.3 });
    const drone = armedDrone();
    drone.pos.z = 0.3;
    drone.target_pos = { ...drone.pos };
    drone.batteryVoltage = 7.9;
    setDroneFsmState(drone, 'FLYING_HOVER');
    duration(5);
    expect(drone.fsmState).toBe(shouldLand ? 'IDLE' : 'FLYING_HOVER');
    expect(drone.pos.z).toBeCloseTo(shouldLand ? 0 : 0.3, 1);
});

test('new arm and takeoff immediately after RTL touchdown start a fresh flight', () => {
    simSettings.gamepadConnected = false;
    syncAutopilotRuntimeFromValues({ Flight_com_rtlVoltage: 8, Flight_com_landAtHome: 1 });
    const drone = armedDrone();
    drone.pos.z = 0.3;
    drone.target_pos = { ...drone.pos };
    drone.batteryVoltage = 7.9;
    setDroneFsmState(drone, 'FLYING_HOVER');
    step();
    for (let i = 0; i < 300 && drone.fsmState !== 'IDLE'; i++) step();
    expect(drone.fsmState).toBe('IDLE');

    syncAutopilotRuntimeFromValues({});
    expect(enterPreflight(drone)).toBe(true);
    expect(enterTakeoffProcess(drone)).toBe(true);
    step();
    expect(getAutopilotRtlState(drone.id).active).toBe(false);
    expect(drone.fsmState).toBe('TAKEOFF_PROCESS');
});

test('emergency touchdown requires a new arm command even when RC arm and throttle stay high', () => {
    syncAutopilotRuntimeFromValues({ Flight_com_landingVol: 8.2 });
    const drone = armedDrone();
    drone.pos.z = 0.3;
    drone.target_pos = { ...drone.pos };
    drone.batteryVoltage = 7.9;
    drone.rcChannels[2] = 2000;
    drone.rcChannels[4] = 2000;
    drone.rcChannels[5] = 2000;
    setDroneFsmState(drone, 'FLYING_HOVER');
    step();
    expect(drone.fsmState).toBe('LANDING_PROCESS');
    for (let i = 0; i < 300 && drone.fsmState !== 'IDLE'; i++) step();
    expect(drone.fsmState).toBe('IDLE');

    duration(0.1);
    expect(drone.fsmState).toBe('IDLE');
    drone.rcChannels[5] = 1000;
    step();
    drone.rcChannels[5] = 2000;
    step();
    expect(drone.fsmState).toBe('TAKEOFF_PROCESS');
});

test('timeout measures continuous loss of RC on the physics clock without a running script', () => {
    syncAutopilotRuntimeFromValues({ Flight_com_autoFlightT: 1 });
    const drone = armedDrone();
    drone.pos = { x: 3, y: 0, z: 2 };
    drone.target_pos = { ...drone.pos };
    drone.rcChannels[2] = 1750;
    drone.rcChannels[4] = 2000;
    drone.rcChannels[5] = 2000;
    setDroneFsmState(drone, 'FLYING_HOVER');
    duration(1.1);
    expect(getAutopilotRtlState(drone.id).active).toBe(false);

    simSettings.gamepadConnected = false;
    duration(0.7);
    simSettings.gamepadConnected = true;
    step();
    simSettings.gamepadConnected = false;
    duration(0.7);
    expect(getAutopilotRtlState(drone.id).active).toBe(false);
    duration(0.4);
    expect(drone.current_time).toBe(0);
    expect(getAutopilotRtlState(drone.id).active).toBe(true);
    expect(drone.target_pos.x).toBe(0);
});

test('battery exhaustion lands even with RTL voltage disabled and an unreachable landing threshold', () => {
    syncAutopilotRuntimeFromValues({ Flight_com_landingVol: 6.5, Flight_com_rtlVoltage: -1 });
    const drone = armedDrone();
    drone.pos.z = 2;
    drone.target_pos = { ...drone.pos };
    drone.rcChannels[5] = 2000;
    setDroneFsmState(drone, 'FLYING_HOVER');
    drone.batteryChargeMah = 0;
    drone.batteryVoltage = 6.6;
    step();
    expect(drone.fsmState).toBe('LANDING_PROCESS');
    expect(drone.batteryVoltage).toBe(6.6);
});

test('loss of RC lands the manually controlled hovering drone even if selection and mode change before the tick', () => {
    syncAutopilotRuntimeFromValues({ Flight_com_immedLand: 1 });
    const manual = armedDrone();
    const other = armedDrone();
    for (const drone of [manual, other]) {
        drone.pos.z = 2;
        drone.target_pos = { ...drone.pos };
        drone.rcChannels[2] = 1750;
        drone.rcChannels[4] = 2000;
        drone.rcChannels[5] = 2000;
        setDroneFsmState(drone, 'FLYING_HOVER');
    }
    setCurrentDrone(manual.id);
    step();
    expect(manual.flightMode).toBe('STABILIZE');

    simSettings.gamepadConnected = false;
    setCurrentDrone(other.id);
    manual.flightMode = 'AUTO';
    step();
    expect(manual.fsmState).toBe('LANDING_PROCESS');
    expect(manual.vel.z).toBeLessThan(0);
    expect(other.fsmState).toBe('FLYING_HOVER');
});

test('a disabled immediate landing leaves the waypoint active when manual RC is lost', () => {
    syncAutopilotRuntimeFromValues({ Flight_com_immedLand: 0 });
    const drone = armedDrone();
    setCurrentDrone(drone.id);
    drone.pos.z = 2;
    drone.target_pos = { ...drone.pos };
    drone.rcChannels[2] = 1750;
    drone.rcChannels[4] = 2000;
    drone.rcChannels[5] = 2000;
    setDroneFsmState(drone, 'FLYING_HOVER');
    step();

    simSettings.gamepadConnected = false;
    expect(applyGoToLocalPointRequest(drone, { x: 2, y: 1, z: 2 })).toBe(true);
    step();
    expect(drone.fsmState).toBe('FLYING_MOVING');
    expect(drone.target_pos).toEqual({ x: 2, y: 1, z: 2 });
    expect(drone.vel.x).toBeGreaterThan(0);
});

test('autonomous programs with a connected gamepad do not land on its disconnect', () => {
    syncAutopilotRuntimeFromValues({ Flight_com_immedLand: 1 });
    const drone = armedDrone();
    setCurrentDrone(drone.id);
    drone.pos.z = 2;
    drone.target_pos = { ...drone.pos };
    drone.running = true;
    drone.rcChannels[4] = 2000;
    drone.rcChannels[5] = 2000;
    setDroneFsmState(drone, 'FLYING_HOVER');
    step();
    expect(drone.flightMode).toBe('AUTO');

    simSettings.gamepadConnected = false;
    step();
    expect(drone.fsmState).toBe('FLYING_HOVER');
});

test('a new script run without a gamepad does not inherit manual RC from a previous flight', () => {
    syncAutopilotRuntimeFromValues({ Flight_com_immedLand: 1 });
    const drone = armedDrone();
    setCurrentDrone(drone.id);
    drone.pos.z = 2;
    drone.target_pos = { ...drone.pos };
    drone.rcChannels[2] = 1750;
    drone.rcChannels[4] = 2000;
    drone.rcChannels[5] = 2000;
    setDroneFsmState(drone, 'FLYING_HOVER');
    step();

    simSettings.gamepadConnected = false;
    resetState(drone.id);
    drone.pos.z = 0;
    expect(enterPreflight(drone)).toBe(true);
    expect(enterTakeoffProcess(drone)).toBe(true);
    drone.running = true;
    duration(3);
    expect(drone.fsmState).toBe('FLYING_HOVER');
    expect(drone.pos.z).toBeCloseTo(0.4, 1);
});

test.each([
    ['roll', 40, 0],
    ['pitch', 0, -40],
    ['combined tilt', 30, -30]
] as const)('overturn protection tests %s against the full body tilt', (_, rollDeg, pitchDeg) => {
    syncAutopilotRuntimeFromValues({ Copter_overturnThr: 0.8 });
    const drone = armedDrone();
    drone.pos.z = 2;
    drone.orientation.roll = rollDeg * Math.PI / 180;
    drone.orientation.pitch = pitchDeg * Math.PI / 180;
    drone.orientation.yaw = Math.PI / 2;
    setDroneFsmState(drone, 'FLYING_HOVER');
    step();
    expect(drone.status).toBe('DISARMED_FALL');
    expect(drone.vel.z).toBeLessThan(0);
});

test.each([
    ['level at the default threshold', 0, 0, false],
    ['inverted at the default threshold', 0, 100, true],
    ['inverted with a threshold of -1', -1, 180, false],
    ['level with a threshold of 1', 1, 0, false]
] as const)('overturn protection keeps the cosine semantics for %s', (_, threshold, rollDeg, disarms) => {
    syncAutopilotRuntimeFromValues({ Copter_overturnThr: threshold });
    const drone = armedDrone();
    drone.pos.z = 2;
    drone.target_pos = { ...drone.pos };
    drone.rcChannels[2] = 1750;
    drone.rcChannels[4] = 2000;
    drone.rcChannels[5] = 2000;
    drone.orientation.roll = rollDeg * Math.PI / 180;
    setDroneFsmState(drone, 'FLYING_HOVER');
    step();
    expect(drone.status).toBe(disarms ? 'DISARMED_FALL' : 'FLYING_HOVER');
});

test('overturn in manual flight cuts motors and suppresses rearm until the switch is reset', () => {
    syncAutopilotRuntimeFromValues({ Copter_overturnThr: 0.8 });
    const drone = armedDrone();
    setCurrentDrone(drone.id);
    drone.pos.z = 0.7;
    drone.target_pos = { ...drone.pos };
    drone.rcChannels[2] = 1750;
    drone.rcChannels[4] = 2000;
    drone.rcChannels[5] = 2000;
    setDroneFsmState(drone, 'FLYING_HOVER');
    step();
    expect(drone.flightMode).toBe('STABILIZE');
    drone.orientation.roll = Math.PI / 4;
    step();
    expect(drone.status).toBe('DISARMED_FALL');
    duration(0.8);
    expect(drone.fsmState).toBe('IDLE');

    drone.rcChannels[5] = 1000;
    drone.rcChannels[2] = 1000;
    step();
    drone.rcChannels[5] = 2000;
    step();
    expect(drone.fsmState).toBe('PREFLIGHT');
});
