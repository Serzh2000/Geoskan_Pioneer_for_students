import { jest } from '@jest/globals';
import { setDroneAutopilotParameter, syncAutopilotRuntimeFromValues, getAutopilotRtlState } from '../public/modules/autopilot/params-runtime.js';

jest.unstable_mockModule('fengari-web', () => ({ lua: {}, lauxlib: {}, lualib: {} }));
jest.unstable_mockModule('../public/modules/shared/logging/logger.js', () => ({ log: () => {}, logError: () => {} }));
Object.assign(globalThis, { window: {}, document: { getElementById: () => null } });

const { createDroneState, removeDroneState, simSettings } = await import('../public/modules/core/state.js');
const { enterPreflight, enterTakeoffProcess, applyGoToLocalPointRequest, setDroneFsmState } = await import('../public/modules/autopilot/fsm.js');
const { updatePhysics } = await import('../public/modules/physics/index.js');
const { ros2StateOf } = await import('../public/modules/python/pioneer-ros2-bridge.js');
const { readMotorRpm } = await import('../public/modules/physics/motors.js');
const dt = 1 / 60;

function preflightPair(key: string, a: number, b: number, common: Record<string, number>) {
    syncAutopilotRuntimeFromValues(common);
    return [a, b].map((value, i) => {
        const drone = createDroneState('pair-' + i, 'Pioneer', 20, -10, 0);
        expect(setDroneAutopilotParameter(drone.id, key, value)).toBe(true);
        expect(enterPreflight(drone)).toBe(true);
        return drone;
    });
}

function pair(key: string, a: number, b: number, common: Record<string, number> = {}) {
    return preflightPair(key, a, b, common).map(drone => {
        expect(enterTakeoffProcess(drone)).toBe(true);
        drone.pos.z = 5;
        drone.target_pos = { ...drone.pos };
        setDroneFsmState(drone, 'FLYING_HOVER');
        return drone;
    });
}

function step(frames: number) {
    for (let i = 0; i < frames; i++) updatePhysics(dt);
}

afterEach(() => {
    removeDroneState('pair-0');
    removeDroneState('pair-1');
    simSettings.gamepadConnected = false;
    syncAutopilotRuntimeFromValues({});
});

test('Power_voltageRatio changes the reported voltage and can trigger a real emergency descent', () => {
    const [normal, low] = pair('Power_voltageRatio', 6.6, 5);
    step(6);
    expect(ros2StateOf(normal.id)!.battery).toBeGreaterThan(7.5);
    expect(ros2StateOf(low.id)!.battery).toBeLessThan(6.6);
    expect(low.batteryTerminalVoltage).toBeCloseTo(normal.batteryTerminalVoltage, 2);
    expect(normal.fsmState).toBe('FLYING_HOVER');
    expect(low.fsmState).toBe('LANDING_PROCESS');
    expect(low.vel.z).toBeLessThan(0);
});

test('Power_voltageFilter sets the latency of a landing caused by an identical load step', () => {
    const [fast, slow] = pair('Power_voltageFilter', 1, 0.001, { Flight_com_landingVol: 8.15 });
    step(12);
    expect(fast.fsmState).toBe('LANDING_PROCESS');
    expect(slow.fsmState).toBe('FLYING_HOVER');
    expect(slow.batteryVoltage).toBeGreaterThan(fast.batteryVoltage + 0.2);
});

test.each([
    ['Power_currentRatio', 3, 0.5],
    ['Power_currentFilter', 1, 0.001]
] as const)('%s changes the measured current, counted charge and return-to-home decision', (key, a, b) => {
    const [high, low] = pair(key, a, b, { Flight_com_rtlCharge: 99.96 });
    step(30);
    expect(ros2StateOf(high.id)!.battery_current).toBeGreaterThan(ros2StateOf(low.id)!.battery_current * 2);
    expect(high.battery).toBeLessThan(low.battery);
    expect(getAutopilotRtlState(high.id).active).toBe(true);
    expect(getAutopilotRtlState(low.id).active).toBe(false);
    expect(high.batteryChargeMah).toBeCloseTo(low.batteryChargeMah, 0);
});

test('Flight_com_engineMaxT lands the hotter-than-limit drone after sustained motor load', () => {
    const [sensitive, normal] = pair('Flight_com_engineMaxT', 26, 120);
    expect(sensitive.escTemperature).toBe(25);
    step(180);
    expect(sensitive.escTemperature).toBeGreaterThan(26);
    expect(sensitive.fsmState).toBe('LANDING_PROCESS');
    expect(sensitive.pos.z).toBeLessThan(normal.pos.z);
    expect(normal.fsmState).toBe('FLYING_HOVER');
});

test('Copter_minPwm raises the measured minimum RPM when both profiles can take off', () => {
    const [normal, highFloor] = pair('Copter_minPwm', 0.12, 0.95, { Copter_stallRpm: 20000 });
    expect(Math.min(...readMotorRpm(highFloor))).toBeGreaterThan(Math.max(...readMotorRpm(normal)));
    expect(Math.min(...readMotorRpm(highFloor))).toBeGreaterThan(15500);
    step(2);
    expect(normal.fsmState).toBe('FLYING_HOVER');
    expect(highFloor.fsmState).toBe('FLYING_HOVER');
});

test('the same stall threshold admits normal PWM and rejects an excessive PWM floor before liftoff', () => {
    const [normal, highFloor] = preflightPair('Copter_minPwm', 0.12, 0.95, { Copter_stallRpm: 15500 });
    expect(enterTakeoffProcess(normal)).toBe(true);
    expect(enterTakeoffProcess(highFloor)).toBe(false);
    step(60);
    expect(normal.pos.z).toBeGreaterThan(0);
    expect(highFloor.pos.z).toBe(0);
});

test('Copter_useStallGuard toggles motor cutoff for the same climb above the hover RPM', () => {
    const threshold = 12200;
    const [off, on] = pair('Copter_useStallGuard', 0, 1, { Copter_stallRpm: threshold, Copter_pos_vUp: 2 });
    for (const drone of [off, on]) {
        expect(Math.max(...readMotorRpm(drone))).toBeLessThan(threshold);
        expect(applyGoToLocalPointRequest(drone, { ...drone.pos, z: 9 })).toBe(true);
    }
    for (let frame = 0; frame < 120 && on.status !== 'DISARMED_FALL'; frame++) step(1);
    expect(Math.max(...readMotorRpm(off))).toBeGreaterThan(threshold);
    expect(on.status).toBe('DISARMED_FALL');
    expect(on.vel.z).toBeLessThan(off.vel.z);
    expect(off.fsmState).toBe('FLYING_MOVING');
});

test.each([
    ['Offsets_board_rollOffset', 0], ['Offsets_board_pitchOffset', 1]
] as const)('%s changes the attitude estimate and the takeoff tilt decision', (key, axis) => {
    const [normal, offset] = [0, 0.6].map((value, i) => {
        const drone = createDroneState('pair-' + i, 'Pioneer');
        setDroneAutopilotParameter(drone.id, key, value);
        expect(enterPreflight(drone)).toBe(true);
        return drone;
    });
    expect(ros2StateOf(normal.id)!.rpy[axis]).toBe(0);
    expect(ros2StateOf(offset.id)!.rpy[axis]).toBeCloseTo(-0.6, 6);
    expect(enterTakeoffProcess(normal)).toBe(true);
    expect(enterTakeoffProcess(offset)).toBe(false);
    step(30);
    expect(normal.pos.z).toBeGreaterThan(offset.pos.z);
});

test('Flight_com_flyAreaSize applies about each launch position to waypoints and velocity flight', () => {
    const [limited, open] = pair('Flight_com_flyAreaSize', 5, 0);
    const diagonal = { x: 24, y: -6, z: 5 };
    expect(applyGoToLocalPointRequest(limited, diagonal)).toBe(false);
    expect(applyGoToLocalPointRequest(open, diagonal)).toBe(true);
    expect(applyGoToLocalPointRequest(limited, { x: 23, y: -6, z: 5 })).toBe(true); // exactly 5 m
    for (const drone of [limited, open]) {
        drone.pos.x = 24.9;
        drone.manualVelocity = { x: 1, y: 0, z: 0, expiresAt: Infinity };
    }
    step(150);
    expect(limited.pos.x).toBeCloseTo(25, 4);
    expect(open.pos.x).toBeGreaterThan(25.5);
});

test('moving a launch platform during preflight moves the center of the flight area at liftoff', () => {
    const drone = createDroneState('pair-0', 'Pioneer');
    setDroneAutopilotParameter(drone.id, 'Flight_com_flyAreaSize', 2);
    expect(enterPreflight(drone)).toBe(true);
    drone.pos.x = 8;
    expect(enterTakeoffProcess(drone)).toBe(true);
    setDroneFsmState(drone, 'FLYING_HOVER');
    expect(applyGoToLocalPointRequest(drone, { x: 9, y: 0, z: 1 })).toBe(true);
    expect(applyGoToLocalPointRequest(drone, { x: 0, y: 0, z: 1 })).toBe(false);
});
