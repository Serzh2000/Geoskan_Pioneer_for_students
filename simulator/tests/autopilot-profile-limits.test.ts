import { jest } from '@jest/globals';
import { getDroneAutopilotParameter, setDroneAutopilotParameter, syncAutopilotRuntimeFromValues } from '../public/modules/autopilot/params-runtime.js';

jest.unstable_mockModule('fengari-web', () => ({ lua: {}, lauxlib: {}, lualib: {} }));
const log = jest.fn();
jest.unstable_mockModule('../public/modules/shared/logging/logger.js', () => ({ log, logError: () => {} }));
Object.assign(globalThis, { window: {}, document: { getElementById: () => null } });

const { createDroneState, removeDroneState, resetState, simSettings } = await import('../public/modules/core/state.js');
const { applyGoToLocalPointRequest, enterPreflight, enterTakeoffProcess, isPointReached, setDroneFsmState, withCommandSource } = await import('../public/modules/autopilot/fsm.js');
const { updatePhysics } = await import('../public/modules/physics/index.js');
const { markAltitudeObservation } = await import('../public/modules/sensors/teaching-navigation.js');
const { readOpticalFlow } = await import('../public/modules/sensors/downward.js');

const id = 'profile-verification';
const otherId = 'other-ceiling';
afterEach(() => {
    removeDroneState(id);
    removeDroneState(otherId);
    log.mockClear();
    syncAutopilotRuntimeFromValues({});
    simSettings.gamepadConnected = false;
});

test.each(['direct', 'timer', 'python'] as const)('ceiling refusal from %s preserves the accepted target and identifies both coordinates', source => {
    const drone = createDroneState(id, 'Pioneer', 1, 2, 5);
    expect(enterPreflight(drone)).toBe(true);
    expect(enterTakeoffProcess(drone)).toBe(true);
    setDroneFsmState(drone, 'FLYING_HOVER');
    setDroneAutopilotParameter(id, 'Flight_com_maxAltitude', 50);
    const valid = { x: 2, y: 1, z: 55 };
    expect(applyGoToLocalPointRequest(drone, valid)).toBe(true);
    expect(withCommandSource(drone, source, () => applyGoToLocalPointRequest(drone, { ...valid, z: 100 }))).toBe(false);
    expect(drone.target_pos).toEqual(valid);
    expect(drone.fsmState).toBe('FLYING_MOVING');
    expect(isPointReached(drone)).toBe(false);
    expect(log).toHaveBeenLastCalledWith(expect.stringMatching(/отклонена.*z = 100 м.*z = 55 м.*Flight_com_maxAltitude.*50 м/), 'warn');
});

test('lowering the ceiling cancels an active timed waypoint without reporting arrival at the clipped altitude', () => {
    const drone = createDroneState(id, 'Pioneer', 0, 0, 0);
    drone.running = true;
    expect(enterPreflight(drone)).toBe(true);
    expect(enterTakeoffProcess(drone)).toBe(true);
    setDroneFsmState(drone, 'FLYING_HOVER');
    drone.pos.z = 10;
    // At 10 m the controller needs an altitude source to acknowledge a valid replacement waypoint.
    markAltitudeObservation(drone, 'barometer');
    const target = { x: 0, y: 0, z: 100 };
    expect(applyGoToLocalPointRequest(drone, target)).toBe(true);
    drone.timedGoTo = { to: { ...target }, from: null, startTime: null, duration: 50 };
    syncAutopilotRuntimeFromValues({ Flight_com_maxAltitude: 10 });
    updatePhysics(1 / 120);
    expect(drone.fsmState).toBe('FLYING_HOVER');
    expect(drone.timedGoTo).toBeNull();
    expect(isPointReached(drone)).toBe(false);
    expect(target.z).toBe(100);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('Маршрутная точка отменена'), 'warn');
    expect(applyGoToLocalPointRequest(drone, { x: 0, y: 0, z: 10 })).toBe(true);
    updatePhysics(1 / 120);
    expect(isPointReached(drone)).toBe(true);
});

test('lowering the ceiling during takeoff removes a queued point and allows takeoff to finish', () => {
    const drone = createDroneState(id, 'Pioneer');
    expect(enterPreflight(drone)).toBe(true);
    expect(enterTakeoffProcess(drone)).toBe(true);
    const takeoffZ = drone.target_pos.z;
    const queued = { x: 0, y: 5, z: 100 };
    expect(withCommandSource(drone, 'timer', () => applyGoToLocalPointRequest(drone, queued))).toBe(true);
    syncAutopilotRuntimeFromValues({ Flight_com_maxAltitude: 50 });
    for (let frame = 0; frame < 600; frame++) updatePhysics(1 / 120);
    expect(drone.pendingLocalPointTarget).toBeNull();
    expect(drone.target_pos).toEqual({ x: 0, y: 0, z: takeoffZ });
    expect(drone.fsmState).toBe('FLYING_HOVER');
    expect(isPointReached(drone)).toBe(false);
});

test('a disabled ceiling and an individual ceiling can coexist in the same scene', () => {
    const unrestricted = createDroneState(id, 'Pioneer');
    const limited = createDroneState(otherId, 'Pioneer');
    syncAutopilotRuntimeFromValues({ Flight_com_maxAltitude: 0 });
    setDroneAutopilotParameter(otherId, 'Flight_com_maxAltitude', 50);
    const target = { x: 3, y: 2, z: 125 };
    for (const drone of [unrestricted, limited]) setDroneFsmState(drone, 'FLYING_HOVER');
    expect(applyGoToLocalPointRequest(unrestricted, target)).toBe(true);
    expect(applyGoToLocalPointRequest(limited, target)).toBe(false);
    expect(unrestricted.target_pos.z).toBe(125);
});

test.each([[0, 30], [30, 0]])('ceiling follows the takeoff support from z=%d at preflight to z=%d at liftoff', (armZ, liftoffZ) => {
    const drone = createDroneState(id, 'Pioneer', 1, 2, armZ);
    drone.liftoffZ = 75;
    expect(enterPreflight(drone)).toBe(true);
    expect(drone.liftoffZ).toBeNull();
    drone.pos.z = liftoffZ;
    expect(enterTakeoffProcess(drone)).toBe(true);
    setDroneFsmState(drone, 'FLYING_HOVER');
    const atLimit = { x: 1, y: 2, z: liftoffZ + 120 };
    expect(applyGoToLocalPointRequest(drone, atLimit)).toBe(true);
    expect(applyGoToLocalPointRequest(drone, { ...atLimit, z: atLimit.z + 0.01 })).toBe(false);
    resetState(id);
    expect(drone.liftoffZ).toBeNull();
});

test('local edits survive an ordinary flight reset and a panel edit, and expire with the drone', () => {
    createDroneState(id, 'Pioneer');
    expect(setDroneAutopilotParameter(id, 'Copter_pos_vTakeoff', 1.2)).toBe(true);
    expect(setDroneAutopilotParameter(id, 'Copter_pos_vTakeoff', NaN)).toBe(false);
    expect(setDroneAutopilotParameter(id, 'Flight_com_navSystem', 1.5)).toBe(false);
    expect(setDroneAutopilotParameter(id, 'Board_serial', 99)).toBe(false);
    syncAutopilotRuntimeFromValues({ Copter_pos_vTakeoff: 0.6, Copter_pos_vLanding: 0.25 });
    resetState(id);
    expect(getDroneAutopilotParameter(id, 'Copter_pos_vTakeoff')).toBe(1.2);
    expect(getDroneAutopilotParameter(id, 'Copter_pos_vLanding')).toBe(0.25);
    removeDroneState(id);
    createDroneState(id, 'Replacement');
    expect(getDroneAutopilotParameter(id, 'Copter_pos_vTakeoff')).toBe(0.6);
});

test('ceiling is relative to launch and holds against RC throttle and later changes in flight', () => {
    const drone = createDroneState(id, 'Pioneer', 0, 0, 2);
    syncAutopilotRuntimeFromValues({ Flight_com_maxAltitude: 1, Flight_com_takeoffAlt: 4 });
    expect(enterPreflight(drone)).toBe(true);
    expect(enterTakeoffProcess(drone)).toBe(true);
    expect(drone.target_pos.z).toBe(3);
    setDroneFsmState(drone, 'FLYING_HOVER');
    expect(applyGoToLocalPointRequest(drone, {x: 0, y: 0, z: 3.1})).toBe(false);
    drone.pos.z = 2.95;
    drone.rcChannels[2] = 2000;
    drone.rcChannels[5] = 2000;
    simSettings.gamepadConnected = true;
    for (let i = 0; i < 120; i++) updatePhysics(1 / 120);
    expect(drone.pos.z).toBeCloseTo(3, 5);
    expect(drone.vel.z).toBe(0);
    setDroneAutopilotParameter(id, 'Flight_com_maxAltitude', 0.5);
    updatePhysics(1 / 120);
    expect(drone.pos.z).toBeCloseTo(3, 5);
    drone.rcChannels[2] = 1000;
    for (let i = 0; i < 60; i++) updatePhysics(1 / 120);
    expect(drone.pos.z).toBeLessThan(3);
});

test('tilt check prevents automatic lift-off at excessive roll and accepts the corrected attitude', () => {
    const drone = createDroneState(id, 'Pioneer');
    setDroneAutopilotParameter(id, 'Copter_maxTakeoffAng', 10);
    expect(enterPreflight(drone)).toBe(true);
    drone.orientation.roll = Math.PI / 6;
    expect(enterTakeoffProcess(drone)).toBe(false);
    expect(drone.fsmState).toBe('PREFLIGHT');
    drone.orientation.roll = 0;
    expect(enterTakeoffProcess(drone)).toBe(true);
});

test('flow samples honor the drone-specific height and signal-quality thresholds', () => {
    const drone = createDroneState(id, 'Pioneer', 0, 0, 4);
    expect(readOpticalFlow(drone).quality).toBeGreaterThan(0);
    setDroneAutopilotParameter(id, 'Copter_optFlow_maxHeight', 3);
    expect(readOpticalFlow(drone)).toMatchObject({flowX: 0, flowY: 0, quality: 0});
    setDroneAutopilotParameter(id, 'Copter_optFlow_maxHeight', 6);
    setDroneAutopilotParameter(id, 'PMW3901_squalMinThreshold', 254);
    expect(readOpticalFlow(drone).quality).toBe(0);
    drone.pos.z = 1;
    expect(readOpticalFlow(drone).quality).toBe(255);
});
