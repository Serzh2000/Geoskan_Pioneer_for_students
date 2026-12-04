import { jest } from '@jest/globals';
import * as THREE from 'three';
import { onMissionNotices } from '../public/modules/core/mission-notices.js';
import { setupLuaSim } from './helpers/lua-sim-harness.js';

const sim = await setupLuaSim();
Object.assign(document, {
    documentElement: { dataset: {}, getAttribute: () => null },
    body: { dataset: {}, classList: { contains: () => false } },
    createElement: () => ({ getContext: () => null, style: {}, append: () => {}, appendChild: () => {} }),
    createElementNS: () => new EventTarget()
});
Object.assign(window, { addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true });
const { applyGoToLocalPointRequest, beginEventCallbackPhase, enterLandingProcess, setDroneFsmState } = await import('../public/modules/autopilot/fsm.js');
const { createDroneState, drones, removeDroneState } = await import('../public/modules/core/state.js');
const { activateAutopilotRtl, rememberAutopilotHomePosition, syncAutopilotRuntimeFromValues } = await import('../public/modules/autopilot/params-runtime.js');
const { updatePhysics } = await import('../public/modules/physics/index.js');
const environment = await import('../public/modules/environment/index.js');
const { MAP_TYPE } = await import('../public/modules/environment/kudrovo/plan.js');
const { enableTeachingGnss, markAltitudeObservation, readTeachingGnssPosition } = await import('../public/modules/sensors/teaching-navigation.js');
const { beginScriptRun } = await import('../public/modules/core/script-runs.js');
const { installJsRuntimeAPI } = await import('../public/modules/python/pioneer-js-bridge.js');
installJsRuntimeAPI();
const api = window as unknown as {
    pioneer2_baro_altitude(id: string): number;
    pioneer2_gps_position(id: string): [number, number, number] | null;
    ros2_state(id: string): { altitude: number; gnss: [number, number, number] | null };
    ros2_observe_altitude(id: string, source: string): void;
};
const altitudeSource = jest.fn();
const longFlight = jest.fn();
let sequence = 0;

const step = (seconds: number) => {
    for (let tick = 0; tick < seconds * 60; tick++) updatePhysics(1 / 60);
};
const hovering = (z: number) => {
    const drone = createDroneState(`altitude-number-${++sequence}`, 'Altitude test', 0, 0, z);
    setDroneFsmState(drone, 'FLYING_HOVER');
    return drone;
};

beforeEach(() => {
    altitudeSource.mockClear();
    longFlight.mockClear();
    environment.setupEnvironment(new THREE.Scene());
    const exercise = new THREE.Group();
    exercise.userData.teachingRangefinderLoss = true;
    environment.envGroup.add(exercise);
    syncAutopilotRuntimeFromValues({ Copter_pos_vUp: 1.1, Copter_pos_vDown: 0.8 });
    onMissionNotices({
        scriptFailure: jest.fn(), missionGamepadOverride: jest.fn(), missingCallbackMission: jest.fn(),
        earlyRoute: jest.fn(), simultaneousCommands: jest.fn(), genericNotice: jest.fn(),
        altitudeSource, longFlight
    });
});

afterEach(() => {
    for (const id of Object.keys(drones).filter((id) => id.startsWith('altitude-number-'))) removeDroneState(id);
});

test('a high waypoint without a sensor call warns, loses altitude, then resumes once barometer is read', () => {
    const drone = hovering(1);
    syncAutopilotRuntimeFromValues({});
    expect(applyGoToLocalPointRequest(drone, { x: 0, y: 0, z: 100 })).toBe(true);
    expect(altitudeSource).toHaveBeenCalledTimes(1);
    expect(altitudeSource).toHaveBeenCalledWith(drone.name, drone.model, true);
    expect(longFlight).toHaveBeenCalledTimes(1);
    let peak = drone.pos.z;
    for (let second = 0; second < 9; second++) {
        step(1);
        peak = Math.max(peak, drone.pos.z);
    }
    expect(peak).toBeGreaterThan(4);
    step(8);
    expect(drone.pos.z).toBeLessThan(peak - 0.35);
    expect(drone.fsmState).toBe('FLYING_MOVING');
    beginEventCallbackPhase(drone);
    expect(applyGoToLocalPointRequest(drone, { x: 0, y: 0, z: 7 })).toBe(true);
    expect(altitudeSource).toHaveBeenCalledTimes(1);
    markAltitudeObservation(drone, 'barometer');
    step(12);
    expect(drone.pos.z).toBeCloseTo(7, 1);
    expect(drone.fsmState).toBe('FLYING_HOVER');
});

test('a normal free-flight waypoint uses the on-board barometer and warns once about the laser range', () => {
    environment.envGroup.children.find(scene => scene.userData.teachingRangefinderLoss)!.visible = false;
    const drone = hovering(1);
    const waypoint = { x: 0, y: 0, z: 4 };
    expect(applyGoToLocalPointRequest(drone, waypoint)).toBe(true);
    expect(altitudeSource).not.toHaveBeenCalled();
    for (const height of [4.1, 7]) {
        beginEventCallbackPhase(drone);
        expect(applyGoToLocalPointRequest(drone, { ...waypoint, z: height })).toBe(true);
    }
    expect(altitudeSource).toHaveBeenCalledTimes(1);
    expect(altitudeSource).toHaveBeenCalledWith(drone.name, drone.model, false);
    step(16);
    expect(drone.pos.z).toBeCloseTo(7, 1);
    expect(drone.fsmState).toBe('FLYING_HOVER');
});

test.each([false, true])('free flight without a working barometer or fix loses height even without a laser read (barometer read: %s)', readBarometer => {
    environment.envGroup.children.find(scene => scene.userData.teachingRangefinderLoss)!.visible = false;
    const drone = hovering(1);
    syncAutopilotRuntimeFromValues({ Sensors_rates_baro: 0 });
    if (readBarometer) markAltitudeObservation(drone, 'barometer');
    expect(applyGoToLocalPointRequest(drone, { x: 0, y: 0, z: 7 })).toBe(true);
    step(16);
    expect(drone.pos.z).toBeLessThan(4);
    expect(drone.fsmState).toBe('FLYING_MOVING');
    expect(altitudeSource).toHaveBeenCalledWith(drone.name, drone.model, true);
    const city = new THREE.Group();
    city.userData.presetName = MAP_TYPE;
    city.userData.worldBounds = [-100, -100, 100, 100];
    environment.envGroup.add(city);
    enableTeachingGnss(drone);
    step(14);
    expect(drone.pos.z).toBeCloseTo(7, 1);
    expect(drone.fsmState).toBe('FLYING_HOVER');
});

test.each(['SDK2 barometer', 'SDK2 GNSS', 'ROS2 barometer', 'ROS2 GNSS'] as const)('%s foreground read recovers while idle telemetry does not', apiName => {
    const drone = hovering(1);
    if (apiName.endsWith('GNSS')) {
        const city = new THREE.Group();
        city.userData.presetName = MAP_TYPE;
        city.userData.worldBounds = [-100, -100, 100, 100];
        environment.envGroup.add(city);
        enableTeachingGnss(drone);
    }
    beginScriptRun(drone, 'python');
    expect(applyGoToLocalPointRequest(drone, { x: 0, y: 0, z: 7 })).toBe(true);
    step(8);
    const passive = api.ros2_state(drone.id);
    expect(passive.altitude).toBeGreaterThan(0);
    if (apiName.endsWith('GNSS')) expect(passive.gnss?.[2]).toBeGreaterThan(0);
    step(6);
    expect(drone.pos.z).toBeLessThan(4);
    expect(drone.fsmState).toBe('FLYING_MOVING');
    if (apiName === 'SDK2 barometer') expect(api.pioneer2_baro_altitude(drone.id)).toBeGreaterThan(0);
    else if (apiName === 'SDK2 GNSS') expect(api.pioneer2_gps_position(drone.id)?.[2]).toBeGreaterThan(0);
    else api.ros2_observe_altitude(drone.id, apiName.endsWith('GNSS') ? 'gnss' : 'barometer');
    step(12);
    expect(drone.pos.z).toBeCloseTo(7, 1);
    expect(drone.fsmState).toBe('FLYING_HOVER');
});

test('a barely out-of-range target cannot report arrival through the position tolerance', () => {
    const drone = hovering(3.9);
    expect(applyGoToLocalPointRequest(drone, { x: 0, y: 0, z: 4.01 })).toBe(true);
    step(8);
    expect(drone.fsmState).toBe('FLYING_MOVING');
    expect(drone.pointReachedFlag).toBe(false);
    expect(altitudeSource).toHaveBeenCalledTimes(1);
    markAltitudeObservation(drone, 'barometer');
    step(4);
    expect(drone.fsmState).toBe('FLYING_HOVER');
});

test('warnings use height over the target roof and omit rejected waypoints', () => {
    const roof = new THREE.Mesh(new THREE.BoxGeometry(6, 6, 5), new THREE.MeshBasicMaterial());
    roof.position.set(12, 0, 7.5); // top at z=10
    environment.envGroup.add(roof);
    environment.envGroup.updateMatrixWorld(true);
    const drone = hovering(10.4);
    expect(applyGoToLocalPointRequest(drone, { x: 12, y: 0, z: 14 })).toBe(true);
    expect(applyGoToLocalPointRequest(drone, { x: 0, y: 0, z: 150 })).toBe(false);
    expect(altitudeSource).not.toHaveBeenCalled();
    beginEventCallbackPhase(drone);
    expect(applyGoToLocalPointRequest(drone, { x: 12, y: 0, z: 14.01 })).toBe(true);
    expect(altitudeSource).toHaveBeenCalledTimes(1);
});

test('a program can approach a roof with the laser and climb above it with a barometer', () => {
    const roof = new THREE.Mesh(new THREE.BoxGeometry(8, 8, 5), new THREE.MeshBasicMaterial());
    roof.position.set(12, 0, 7.5);
    environment.envGroup.add(roof);
    environment.envGroup.updateMatrixWorld(true);
    const drone = hovering(12);
    drone.pos.x = 12;
    markAltitudeObservation(drone, 'laser');
    expect(applyGoToLocalPointRequest(drone, { x: 12, y: 0, z: 13.5 })).toBe(true);
    step(6);
    expect(drone.pos.z).toBeCloseTo(13.5, 1);
    expect(drone.fsmState).toBe('FLYING_HOVER');
    markAltitudeObservation(drone, 'barometer');
    beginEventCallbackPhase(drone);
    expect(applyGoToLocalPointRequest(drone, { x: 12, y: 0, z: 16 })).toBe(true);
    step(10);
    expect(drone.pos.z).toBeCloseTo(16, 1);
    expect(drone.fsmState).toBe('FLYING_HOVER');
    expect(altitudeSource).not.toHaveBeenCalled();
});

test.each([false, true])('a real Lua laser-only program loses height gradually and a barometer recovers the accepted target (exercise: %s)', exercise => {
    environment.envGroup.children.find(scene => scene.userData.teachingRangefinderLoss)!.visible = exercise;
    const samples: Array<{ time: number; z: number; vz: number }> = [];
    sim.run(`
        function callback(event)
            if event == Ev.ENGINES_STARTED then ap.push(Ev.MCE_TAKEOFF) end
            if event == Ev.TAKEOFF_COMPLETE then
                Sensors.range()
                ap.goToLocalPoint(0, 0, 7)
                Timer.callLater(12, function() Sensors.altitude() end)
            end
        end
        ap.push(Ev.MCE_PREFLIGHT)
    `, 26, { onStep(time, { drone }) { samples.push({ time, z: drone.pos.z, vz: drone.vel.z }); } });
    const firstExit = samples.findIndex(({ z }) => z > 4);
    expect(firstExit).toBeGreaterThan(0);
    const beforeRecovery = samples.slice(firstExit).filter(({ time }) => time < 12);
    const peak = Math.max(...beforeRecovery.map(({ z }) => z));
    const trough = Math.min(...beforeRecovery.slice(Math.floor(beforeRecovery.length / 2)).map(({ z }) => z));
    expect(peak - trough).toBeGreaterThan(0.35);
    expect(peak - trough).toBeLessThan(1.2);
    expect(beforeRecovery.some(({ vz }) => vz < -0.15)).toBe(true);
    expect(samples.at(-1)?.z).toBeCloseTo(7, 1);
    expect(altitudeSource).toHaveBeenCalledTimes(1);
    expect(altitudeSource).toHaveBeenCalledWith(expect.any(String), 'pioneer-basic', true);
});

test('a high programmed takeoff waits for a working altitude source before reporting completion', () => {
    environment.envGroup.children.find(scene => scene.userData.teachingRangefinderLoss)!.visible = false;
    syncAutopilotRuntimeFromValues({ Flight_com_takeoffAlt: 6, Copter_pos_vTakeoff: 1.2 });
    const samples: Array<{ time: number; z: number; state: string }> = [];
    sim.run(`
        function callback(event)
            if event == Ev.ENGINES_STARTED then
                Sensors.range()
                ap.push(Ev.MCE_TAKEOFF)
                Timer.callLater(12, function() Sensors.altitude() end)
            end
        end
        ap.push(Ev.MCE_PREFLIGHT)
    `, 28, { onStep(time, { drone }) { samples.push({ time, z: drone.pos.z, state: drone.fsmState }); } });
    expect(samples.some(sample => sample.z > 4 && sample.time < 10)).toBe(true);
    const beforeRecovery = samples.find(sample => sample.time >= 11);
    expect(beforeRecovery?.z).toBeLessThan(4);
    expect(beforeRecovery?.state).toBe('TAKEOFF_PROCESS');
    expect(samples.at(-1)?.z).toBeCloseTo(6, 1);
    expect(samples.at(-1)?.state).toBe('FLYING_HOVER');
    expect(altitudeSource).toHaveBeenCalledTimes(1);
    expect(altitudeSource).toHaveBeenCalledWith(expect.any(String), 'pioneer-basic', true);
});

test('a Lua barometric reading before the waypoint allows an uninterrupted high flight without a source warning', () => {
    let altitude = 0;
    sim.run(`
        function callback(event)
            if event == Ev.ENGINES_STARTED then ap.push(Ev.MCE_TAKEOFF) end
            if event == Ev.TAKEOFF_COMPLETE then
                Sensors.altitude()
                ap.goToLocalPoint(0, 0, 7)
            end
        end
        ap.push(Ev.MCE_PREFLIGHT)
    `, 15, { onStep(_time, { drone }) { altitude = drone.pos.z; } });
    expect(altitude).toBeCloseTo(7, 1);
    expect(altitudeSource).not.toHaveBeenCalled();
});

test('connected GNSS recovers the original target', () => {
    const landscape = new THREE.Group();
    landscape.userData.presetName = MAP_TYPE;
    landscape.userData.worldBounds = [-20, -20, 20, 20];
    environment.envGroup.add(landscape);
    const drone = hovering(4.4);
    markAltitudeObservation(drone, 'laser');
    expect(applyGoToLocalPointRequest(drone, { x: 0, y: 0, z: 6 })).toBe(true);
    step(4);
    expect(drone.pos.z).toBeLessThan(4.3);
    enableTeachingGnss(drone);
    expect(readTeachingGnssPosition(drone)).not.toBeNull();
    markAltitudeObservation(drone, 'gnss');
    step(8);
    expect(drone.pos.z).toBeCloseTo(6, 1);
    expect(altitudeSource).toHaveBeenCalledTimes(1);
});

test('a landing request takes over while the laser-only deviation is active', () => {
    const drone = hovering(4.5);
    markAltitudeObservation(drone, 'laser');
    expect(applyGoToLocalPointRequest(drone, { x: 0, y: 0, z: 6 })).toBe(true);
    step(3);
    const beforeLanding = drone.pos.z;
    expect(beforeLanding).toBeLessThan(4.4);
    expect(enterLandingProcess(drone, { failsafe: true })).toBe(true);
    step(4);
    expect(drone.pos.z).toBeLessThan(beforeLanding - 1);
    expect(altitudeSource).toHaveBeenCalledTimes(1);
});

test('RTL can take control while the laser-only deviation is active', () => {
    const drone = hovering(4.5);
    rememberAutopilotHomePosition(drone);
    drone.pos.y = 5;
    markAltitudeObservation(drone, 'laser');
    expect(applyGoToLocalPointRequest(drone, { x: 0, y: 8, z: 6 })).toBe(true);
    step(3);
    expect(drone.pos.z).toBeLessThan(4.4);
    const previousY = drone.pos.y;
    activateAutopilotRtl(drone.id, 'test');
    step(4);
    expect(drone.pos.y).toBeLessThan(previousY - 0.6);
    expect(altitudeSource).toHaveBeenCalledTimes(1);
});
