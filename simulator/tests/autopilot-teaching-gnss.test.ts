import * as THREE from 'three';
import { setupLuaSim } from './helpers/lua-sim-harness.js';

Object.assign(globalThis, { window: { addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true } });
await setupLuaSim();
Object.assign(document, {
    documentElement: { dataset: {}, getAttribute: () => null },
    body: { dataset: {}, classList: { contains: () => false } },
    createElement: () => ({ getContext: () => null, style: {}, append: () => {}, appendChild: () => {} }),
    createElementNS: () => new EventTarget()
});

const state = await import('../public/modules/core/state.js');
const environment = await import('../public/modules/environment/index.js');
const navigation = await import('../public/modules/sensors/teaching-navigation.js');
const { runLuaScript, stopLuaScript } = await import('../public/modules/lua/runtime.js');
const { installJsRuntimeAPI } = await import('../public/modules/python/pioneer-js-bridge.js');
const { ros2StateOf } = await import('../public/modules/python/pioneer-ros2-bridge.js');
const { syncAutopilotRuntimeFromValues } = await import('../public/modules/autopilot/params-runtime.js');
const { importAutopilotProperties } = await import('../public/modules/ui/settings/autopilot-params-model.js');
const { updatePhysics } = await import('../public/modules/physics/index.js');
const { advanceSimClock } = await import('../public/modules/physics/sim-clock.js');
const { beginScriptRun, finishScriptRun } = await import('../public/modules/core/script-runs.js');
installJsRuntimeAPI();
environment.setupEnvironment(new THREE.Scene());
const map = new THREE.Group();
map.userData.presetName = 'map-kudrovo';
map.userData.worldBounds = [-100, -100, 100, 100];
environment.envGroup.add(map);

const sdk = window as unknown as {
    pioneer2_gps_has_fix(id: string): boolean;
    pioneer2_gps_position(id: string): [number, number, number] | null;
    pioneer2_gps_velocity(id: string): [number, number, number] | null;
    pioneer2_go_global(id: string, latitude: number, longitude: number, altitude: number, yaw: number, relative: boolean): boolean;
};
let sequence = 0;
const drones: ReturnType<typeof state.createDroneState>[] = [];
function droneAt(z: number, model: Parameters<typeof state.createDroneState>[5] = 'pioneer-basic') {
    const drone = state.createDroneState(`teaching-gnss-${++sequence}`, 'Teaching GNSS', 0, 0, z, model);
    drones.push(drone);
    return drone;
}

afterEach(() => {
    for (const drone of drones.splice(0)) {
        stopLuaScript(drone.id);
        state.removeDroneState(drone.id);
    }
    map.visible = true;
    map.userData.presetName = 'map-kudrovo';
    map.rotation.set(0, 0, 0);
    map.position.set(0, 0, 0);
    syncAutopilotRuntimeFromValues({});
});

test('Petersburg SDK readings and global commands use Palace Square after moving and rotating the map', () => {
    syncAutopilotRuntimeFromValues({ Flight_com_navSystem: 0 });
    const drone = droneAt(12);
    map.userData.presetName = 'map-petersburg';
    navigation.enableTeachingGnss(drone);
    expect(sdk.pioneer2_gps_position(drone.id)).toEqual([
        expect.closeTo(59.9395, 8), expect.closeTo(30.3145, 8), 12
    ]);
    map.position.set(20, -60, 2);
    map.rotation.z = Math.PI / 2;
    const expected = map.localToWorld(new THREE.Vector3(250, 80, 10));
    Object.assign(drone.pos, expected);
    advanceSimClock(1);
    const [lat, lon, height] = sdk.pioneer2_gps_position(drone.id)!;
    expect(lat).toBeCloseTo(59.940218, 5);
    expect(lon).toBeCloseTo(30.318972, 4);
    expect(navigation.requestTeachingGnssTarget(drone, lat, lon, height)).toEqual({
        x: expect.closeTo(expected.x, 5), y: expect.closeTo(expected.y, 5), z: expected.z
    });
    expect(navigation.requestTeachingGnssTarget(drone, 59.9022, 30.5012, 3)).toBeNull();
});

test('diagnostic getters and passive ROS collection never install a receiver or select its altitude', () => {
    const drone = droneAt(7);
    const otherDrone = droneAt(4, 'pioneer-mini2');
    expect(sdk.pioneer2_gps_has_fix(drone.id)).toBe(false);
    expect(sdk.pioneer2_gps_position(drone.id)).toBeNull();
    expect(ros2StateOf(drone.id)?.gnss).toBeNull();
    expect(navigation.isTeachingGnssConnected(drone)).toBe(false);
    navigation.enableTeachingGnss(drone);
    expect(sdk.pioneer2_gps_has_fix(drone.id)).toBe(true);
    expect(ros2StateOf(drone.id)?.gnss?.[2]).toBe(7);
    expect(navigation.teachingAltitudeSource(drone)).toBeUndefined();
    expect(sdk.pioneer2_gps_position(drone.id)).toEqual([
        expect.closeTo(59.9022018, 6), expect.closeTo(30.5012345, 6), 7
    ]);
    expect(navigation.teachingAltitudeSource(drone)).toBe('gnss');
    expect(sdk.pioneer2_gps_has_fix(otherDrone.id)).toBe(false);
    map.visible = false;
    expect(sdk.pioneer2_gps_position(drone.id)).toBeNull();
    expect(navigation.teachingAltitudeSource(drone)).toBeUndefined();
});

test('Lua barometer selection survives later laser reads, resets per run, and leaves the receiver installed', () => {
    const drone = droneAt(2);
    navigation.enableTeachingGnss(drone);
    runLuaScript(drone.id, 'assert(Sensors.range() == 2)');
    expect(navigation.teachingAltitudeSource(drone)).toBe('laser');
    runLuaScript(drone.id, 'assert(Sensors.altitude() == 2); assert(Sensors.tof() == 2000)');
    expect(navigation.teachingAltitudeSource(drone)).toBe('barometer');
    runLuaScript(drone.id, 'assert(Sensors.lpsPosition() == 0)');
    expect(navigation.teachingAltitudeSource(drone)).toBeUndefined();
    expect(navigation.isTeachingGnssConnected(drone)).toBe(true);
    sdk.pioneer2_gps_position(drone.id);
    state.resetRuntimeStatePreservePose(drone.id);
    expect(navigation.teachingAltitudeSource(drone)).toBeUndefined();
    expect(navigation.isTeachingGnssConnected(drone)).toBe(true);
});

test('a first laser read above its rated range still records the program’s choice', () => {
    const drone = droneAt(7);
    runLuaScript(drone.id, 'assert(Sensors.range() == 0)');
    expect(navigation.teachingAltitudeSource(drone)).toBe('laser');
});

test('an onboard Lua program started by live Python shares the host altitude choice', () => {
    const drone = droneAt(2);
    const token = beginScriptRun(drone, 'python');
    navigation.markAltitudeObservation(drone, 'barometer');
    try {
        runLuaScript(drone.id, 'assert(Sensors.range() == 2)');
        expect(navigation.teachingAltitudeSource(drone)).toBe('barometer');
    } finally {
        finishScriptRun(drone, 'python', 'ОСТАНОВЛЕН', token);
    }
});

test.each(['pioneer-basic', 'pioneer-mini2'] as const)('a relative GPS altitude command installs GNSS and uses scene meters on %s', model => {
    const drone = droneAt(1, model);
    drone.fsmState = 'FLYING_HOVER';
    const command = () => sdk.pioneer2_go_global(drone.id, 0, 0, 6, 0, true);
    syncAutopilotRuntimeFromValues({ Flight_com_navSystem: 2 });
    expect(command()).toBe(false);
    syncAutopilotRuntimeFromValues({ Flight_com_navSystem: 0 });
    map.visible = false;
    expect(command()).toBe(false);
    expect(navigation.isTeachingGnssConnected(drone)).toBe(false);
    map.visible = true;
    expect(command()).toBe(true);
    expect(navigation.teachingAltitudeSource(drone)).toBe('gnss');
    expect(drone.target_pos.x).toBeCloseTo(0);
    expect(drone.target_pos.y).toBeCloseTo(0);
    expect(drone.target_pos.z).toBe(7);
});

test('Lua GPS waypoint height follows the launch elevation, while SDK2 uses its requested absolute height', () => {
    syncAutopilotRuntimeFromValues({ Flight_com_navSystem: 0 });
    const classic = droneAt(3);
    classic.liftoffZ = 2.5;
    classic.fsmState = 'FLYING_HOVER';
    runLuaScript(classic.id, 'ap.goToPoint(599022018, 305012345, 6)');
    expect(classic.target_pos.z).toBe(8.5);
    expect(navigation.teachingAltitudeSource(classic)).toBe('gnss');

    const mini = droneAt(3, 'pioneer-mini2');
    mini.liftoffZ = 2.5;
    mini.fsmState = 'FLYING_HOVER';
    expect(sdk.pioneer2_go_global(mini.id, 59.9022018, 30.5012345, 6, 0, false)).toBe(true);
    expect(mini.target_pos.z).toBe(6);
});

test('a command rejected on the ground or above the flight ceiling does not install or select GNSS', () => {
    syncAutopilotRuntimeFromValues({ Flight_com_navSystem: 0, Flight_com_maxAltitude: 5 });
    const drone = droneAt(0);
    expect(sdk.pioneer2_go_global(drone.id, 0, 0, 2, 0, true)).toBe(false);
    drone.fsmState = 'FLYING_HOVER';
    expect(sdk.pioneer2_go_global(drone.id, 0, 0, 6, 0, true)).toBe(false);
    expect(navigation.isTeachingGnssConnected(drone)).toBe(false);
    expect(navigation.teachingAltitudeSource(drone)).toBeUndefined();
});

test('Sensors_rates_gps controls the shared position and velocity sample hold', () => {
    const measure = (rate: number) => {
        syncAutopilotRuntimeFromValues({ Sensors_rates_gps: rate });
        const drone = droneAt(5);
        navigation.enableTeachingGnss(drone);
        expect(sdk.pioneer2_gps_position(drone.id)?.[2]).toBe(5);
        drone.pos.z = 8;
        drone.vel.z = 2;
        advanceSimClock(0.1);
        navigation.updateTeachingGnss(drone);
        expect(ros2StateOf(drone.id)?.gnss).toEqual(sdk.pioneer2_gps_position(drone.id));
        return [sdk.pioneer2_gps_position(drone.id)?.[2], sdk.pioneer2_gps_velocity(drone.id)?.[2]];
    };
    expect(measure(5)).toEqual([5, 0]);
    expect(measure(20)).toEqual([8, 2]);
});

test('moving the city keeps receiver coordinates tied to the city datum', () => {
    syncAutopilotRuntimeFromValues({ Flight_com_navSystem: 0 });
    const drone = droneAt(4, 'pioneer-mini2');
    drone.pos.x = 12;
    drone.pos.y = -4;
    drone.fsmState = 'FLYING_HOVER';
    map.position.set(12, -4, 3);
    expect(sdk.pioneer2_go_global(drone.id, 59.902201814, 30.501234518, 8, 0, false)).toBe(true);
    expect(drone.target_pos.x).toBeCloseTo(12, 3);
    expect(drone.target_pos.y).toBeCloseTo(-4, 3);
    expect(drone.target_pos.z).toBe(11);
    expect(sdk.pioneer2_gps_position(drone.id)?.[2]).toBe(1);
});

test.each([0, 1])('an imported Classic GNSS board value of %i governs the live global route without changing Mini 2', (enabled) => {
    expect(importAutopilotProperties(
        `Flight_com_navSystem=0\nBoardPioneer_modules_gnss=${enabled}`,
        'GNSS teaching.properties', 'QA'
    ).ok).toBe(true);
    const classic = droneAt(2);
    const mini = droneAt(2, 'pioneer-mini2');
    for (const drone of [classic, mini]) {
        drone.fsmState = 'FLYING_HOVER';
        drone.target_pos = { ...drone.pos };
        expect(navigation.isTeachingGnssConnected(drone)).toBe(false);
    }
    runLuaScript(classic.id, 'function callback(event) end; ap.goToPoint(599022018, 305012345, 6)');
    expect(navigation.isTeachingGnssConnected(classic)).toBe(enabled === 1);
    expect(sdk.pioneer2_go_global(mini.id, 0, 0, 4, 0, true)).toBe(true);
    expect(navigation.isTeachingGnssConnected(mini)).toBe(true);
    for (let tick = 0; tick < 14 * 60; tick++) updatePhysics(1 / 60);
    expect(classic.pos.z).toBeCloseTo(enabled ? 6 : 2, 1);
    expect(sdk.pioneer2_gps_has_fix(classic.id)).toBe(enabled === 1);
    expect(mini.pos.z).toBeCloseTo(6, 1);
});

test.each([0, 1, 2])('Flight_com_navSystem=%i governs an SDK2 global waypoint and resulting altitude', nav => {
    syncAutopilotRuntimeFromValues({ Flight_com_navSystem: nav });
    const drone = droneAt(2, 'pioneer-mini2');
    drone.fsmState = 'FLYING_HOVER';
    drone.target_pos = { ...drone.pos };
    expect(sdk.pioneer2_go_global(drone.id, 0, 0, 4, 0, true)).toBe(nav === 0);
    for (let i = 0; i < 14 * 60; i++) updatePhysics(1 / 60);
    expect(drone.pos.z).toBeCloseTo(nav === 0 ? 6 : 2, 1);
});
