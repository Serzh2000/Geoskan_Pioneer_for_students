import { setupLuaSim } from './helpers/lua-sim-harness.js';
import { advanceSimClock } from '../public/modules/physics/sim-clock.js';
import { findPython, runSdk2Scenario } from './helpers/python-sdk-harness.js';
import { DEFAULT_TEMPLATE_PROPERTIES } from '../public/modules/ui/settings/autopilot-params-model/default-template.js';

let state: typeof import('../public/modules/core/state.js');
let updateActiveFlight: typeof import('../public/modules/physics/flight-update.js').updateActiveFlight;
let readRefRcValue: typeof import('../public/modules/ui/settings/input/values.js').readRefRcValue;
let profile: typeof import('../public/modules/ui/settings/autopilot-params-model.js');
let runtime: typeof import('../public/modules/autopilot/params-runtime.js');
let updateOpticalFlow: typeof import('../public/modules/sensors/downward.js').updateOpticalFlow;
let bridge: Record<string, (...args: unknown[]) => unknown>;

beforeAll(async () => {
    await setupLuaSim();
    state = await import('../public/modules/core/state.js');
    profile = await import('../public/modules/ui/settings/autopilot-params-model.js');
    runtime = await import('../public/modules/autopilot/params-runtime.js');
    ({ updateActiveFlight } = await import('../public/modules/physics/flight-update.js'));
    ({ readRefRcValue } = await import('../public/modules/ui/settings/input/values.js'));
    ({ updateOpticalFlow } = await import('../public/modules/sensors/downward.js'));
    Object.assign(window, { addEventListener: () => undefined });
    const { installJsRuntimeAPI } = await import('../public/modules/python/pioneer-js-bridge.js');
    installJsRuntimeAPI();
    bridge = window as unknown as typeof bridge;
});

afterEach(() => {
    state.simSettings.gamepadConnected = false;
});

function fly(id: string, slot: number, mode?: number, yaw = 0) {
    const drone = state.createDroneState(id, id, 0, 0, 5);
    if (mode !== undefined) {
        expect(profile.importAutopilotProperties(`Copter_man_rcMode${slot}=${mode}`, 'rc-test.properties', 'QA').ok).toBe(true);
    }
    state.simSettings.gamepadConnected = true;
    drone.fsmState = 'FLYING_HOVER';
    drone.previousRcArmActive = true;
    drone.orientation.yaw = yaw;
    const pad = { axes: [slot - 1] } as unknown as Gamepad;
    drone.rcChannels = [1500, 2000, 1500, 1500, readRefRcValue(pad, 'a0', 'mode', false), 2000, 1000, 1000];
    expect(drone.rcChannels[4]).toBe(1000 + slot * 500);
    for (let tick = 0; tick < 60; tick++) updateActiveFlight(drone, id, 1 / 60, true, () => []);
    return drone;
}

beforeEach(() => {
    profile.loadAutopilotTemplateFromText('Copter_man_rcMode0=3\nCopter_man_rcMode1=2\nCopter_man_rcMode2=1\nCopter_throttleMode=0', 'rc-baseline.properties');
});

test('the installed teaching profile keeps the ordinary three-position USB workflow', () => {
    profile.loadAutopilotTemplateFromText(DEFAULT_TEMPLATE_PROPERTIES, 'teaching.properties');
    expect([0, 1, 2].map((slot) => fly(`rc-teaching-${slot}`, slot).flightMode)).toEqual(['LOITER', 'ALTHOLD', 'STABILIZE']);
});

test('CH5 position 0 imports rcMode0 and changes horizontal movement', () => {
    const previous = fly('rc0-loiter', 0);
    const configured = fly('rc0-stabilize', 0, 1);
    expect(previous.flightMode).toBe('LOITER');
    expect(configured.flightMode).toBe('STABILIZE');
    expect(Math.abs(configured.pos.y - previous.pos.y)).toBeGreaterThan(0.1);
});

test('CH5 position 1 imports rcMode1 and HEADLESS uses world axes after yaw', () => {
    const previous = fly('rc1-althold', 1, undefined, Math.PI / 2);
    const configured = fly('rc1-headless', 1, 4, Math.PI / 2);
    expect(previous.flightMode).toBe('ALTHOLD');
    expect(previous.pos.x).toBeLessThan(-0.2);
    expect(configured.flightMode).toBe('HEADLESS');
    expect(configured.pos.x).toBeCloseTo(0);
    expect(configured.pos.y).toBeGreaterThan(0.2);
});

test('CH5 position 2 imports rcMode2 and MISSION leaves horizontal sticks to AUTO', () => {
    const previous = fly('rc2-stabilize', 2);
    const configured = fly('rc2-mission', 2, 6);
    expect(previous.flightMode).toBe('STABILIZE');
    expect(previous.pos.y).toBeGreaterThan(0.2);
    expect(configured.flightMode).toBe('AUTO');
    expect(configured.pos.y).toBeCloseTo(0);
});

test.each([
    ['Copter_man_attScale', 2, 0.1, 0.8, 'horizontal'],
    ['Copter_man_velScale', 0, 0.2, 1, 'horizontal'],
    ['Copter_man_vzScale', 1, 0.2, 1, 'vertical'],
    ['Copter_man_yawScale', 0, 0, 3, 'yaw'],
    ['Copter_throttleMode', 0, 1, 0, 'vertical']
] as const)('%s changes the measured response at the same RC input', (key, slot, low, high, axis) => {
    function response(value: number) {
        const drone = fly(`${key}-${value}`, slot);
        expect(runtime.setDroneAutopilotParameter(drone.id, key, value)).toBe(true);
        drone.rcChannels[1] = axis === 'horizontal' ? 2000 : 1500;
        drone.rcChannels[2] = key === 'Copter_man_vzScale' ? 1800 : 1500;
        drone.rcChannels[3] = axis === 'yaw' ? 1650 : 1500;
        for (let tick = 0; tick < 120; tick++) updateActiveFlight(drone, drone.id, 1 / 60, true, () => []);
        if (axis === 'horizontal') return drone.pos.y;
        if (axis === 'vertical') return drone.pos.z;
        return Math.abs(drone.orientation.yaw);
    }

    expect(response(high)).toBeGreaterThan(response(low) + 0.15);
});

test('custom transmitter ranges select the same profile slots and are not rewritten', () => {
    const rcRanges = state.simSettings.gamepadModeRanges;
    const original = structuredClone(rcRanges);
    try {
        rcRanges.loiter = { center: 2000, min: 1950, max: 2050 };
        rcRanges.stabilize = { center: 1000, min: 950, max: 1050 };
        const drone = fly('rc-calibrated', 2, 6);
        expect(drone.flightMode).toBe('LOITER');
        expect(drone.pos.y).toBeGreaterThan(0.2);
        expect(rcRanges.loiter.center).toBe(2000);
    } finally {
        Object.assign(rcRanges, original);
    }
});

test('virtual RC mux does not gate the ordinary physical CH5 switch', () => {
    const disabled = fly('rc-mux-disabled', 1);
    expect(profile.importAutopilotProperties('SensorMux_rc=2', 'sdk-rc.properties', 'QA').ok).toBe(true);
    const enabled = fly('rc-mux-enabled', 1);
    expect(enabled.flightMode).toBe('ALTHOLD');
    expect(enabled.pos).toEqual(disabled.pos);
});

const withPython = findPython() ? test : test.skip;
withPython('SensorMux_rc changes real flight through SDK2 and the installed JS speed bridge', () => {
    const rcProfile = { Copter_man_rcMode0: 6, Copter_man_rcMode1: 3, Copter_man_rcMode2: 3, Copter_flyWithoutRc: 1 };
    const flySdk = (mux: number) => {
        const drone = state.createDroneState(`sdk-mux-${mux}`, 'SDK RC Mini 2', 0, 0, 5, 'pioneer-mini2');
        drone.fsmState = 'FLYING_HOVER';
        drone.target_pos = { ...drone.pos };
        const values = { ...rcProfile, SensorMux_rc: mux };
        for (const [key, value] of Object.entries(values)) expect(bridge.pioneer2_set_param(drone.id, key, value)).toBe(true);
        const effective = Object.fromEntries(Object.keys(values).map((key) => [key, bridge.pioneer2_get_param(drone.id, key)]));
        const lines = runSdk2Scenario(`
import json
async def main():
    settings = json.loads('${JSON.stringify(effective)}')
    js.pioneer2_get_param = lambda drone, key: settings.get(key)
    pioneer = sdk2.Pioneer(logger=False)
    await pioneer.arm()
    await pioneer.takeoff()
    pioneer.send_rc_channels(channel_2=-1, channel_5=1)
    print("SPEED", json.dumps([c[1] for c in calls if c[0] == "speed"]))
`);
        const commands = JSON.parse(lines.find((line) => line.startsWith('SPEED '))!.slice(6)) as unknown[][];
        for (const command of commands) expect(bridge.pioneer2_set_manual_speed(drone.id, ...command)).toBe(true);
        for (let tick = 0; tick < 30; tick++) updateActiveFlight(drone, drone.id, 0.01, true, () => []);
        return { count: commands.length, position: drone.pos.y, speed: drone.vel.y };
    };
    expect(flySdk(0)).toEqual({ count: 0, position: 0, speed: 0 });
    const enabled = flySdk(2);
    expect(enabled.count).toBe(1);
    expect(enabled.position).toBeGreaterThan(0.02);
    expect(enabled.speed).toBeGreaterThan(0.1);
});

test('OPTICAL_FLOW reduces neutral-stick drift only when the sensor sees a surface', () => {
    const tracking = fly('rc-flow-visible', 2, 5);
    const beyondRange = fly('rc-flow-outside', 2);
    expect(runtime.setDroneAutopilotParameter(beyondRange.id, 'Copter_optFlow_maxHeight', 1)).toBe(true);
    for (const drone of [tracking, beyondRange]) {
        drone.rcChannels[1] = 1500;
        drone.vel = { x: 1, y: 0, z: 0 };
        drone.orientation.yaw = 0;
    }
    for (let tick = 0; tick < 30; tick++) {
        advanceSimClock(1 / 60);
        for (const drone of [tracking, beyondRange]) {
            updateOpticalFlow(drone);
            updateActiveFlight(drone, drone.id, 1 / 60, true, () => []);
        }
    }
    expect(tracking.flightMode).toBe('OPTICAL_FLOW');
    expect(beyondRange.flightMode).toBe('OPTICAL_FLOW');
    expect(Math.abs(tracking.vel.x)).toBeLessThan(0.35);
    expect(beyondRange.vel.x).toBeCloseTo(1);
});

test('UDP/SDK1 and ROS RC frames affect only their recipient and expire even when no HID is attached', async () => {
    const { markPhysicalRcOwner, readActiveRcChannels } = await import('../public/modules/autopilot/rc-input.js');
    const { enterPreflight } = await import('../public/modules/autopilot/fsm.js');
    expect(profile.importAutopilotProperties('Copter_flyWithoutRc=0', 'rc-required.properties', 'QA').ok).toBe(true);
    const receiver = state.createDroneState('rc-virtual-rx', 'virtual receiver');
    const neighbor = state.createDroneState('rc-virtual-neighbor', 'another drone');
    state.simSettings.gamepadConnected = false;
    expect(enterPreflight(receiver)).toBe(false);
    expect(bridge.pioneer_send_rc_channels(receiver.id, 1500, 1800, 1500, 1500, 1000, 2000, 1000, 1000)).toBe(true);
    expect(readActiveRcChannels(receiver)?.[1]).toBe(1800);
    expect(readActiveRcChannels(neighbor)).toBeUndefined();
    expect(state.simSettings.gamepadConnected).toBe(false);
    expect(enterPreflight(receiver)).toBe(true);
    expect(enterPreflight(neighbor)).toBe(false);
    for (const drone of [receiver, neighbor]) {
        drone.fsmState = 'FLYING_HOVER';
        drone.pos.z = 5;
        drone.target_pos = { ...drone.pos };
    }
    const originalLoiter = state.simSettings.gamepadModeRanges.loiter;
    state.simSettings.gamepadModeRanges.loiter = { center: 2000, min: 1950, max: 2050 };
    try {
        for (let tick = 0; tick < 10; tick++) {
            for (const drone of [receiver, neighbor]) updateActiveFlight(drone, drone.id, 0.02, true, () => []);
        }
    } finally {
        state.simSettings.gamepadModeRanges.loiter = originalLoiter;
    }
    expect(receiver.flightMode).toBe('LOITER');
    expect(receiver.pos.y).toBeGreaterThan(0.05);
    expect(neighbor.pos.y).toBeCloseTo(0);
    advanceSimClock(0.3);
    expect(bridge.ros2_rc(receiver.id, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 2000)).toBe(true);
    expect(readActiveRcChannels(receiver)?.[1]).toBe(1800);
    expect(readActiveRcChannels(receiver)?.[7]).toBe(2000);
    const selected = state.drones[state.currentDroneId];
    state.simSettings.gamepadConnected = true;
    markPhysicalRcOwner(selected);
    expect(readActiveRcChannels(selected)).toBe(selected.rcChannels);
    expect(readActiveRcChannels(neighbor)).toBeUndefined();
    expect(readActiveRcChannels(receiver)?.[7]).toBe(2000);
    state.simSettings.gamepadConnected = false;
    markPhysicalRcOwner(undefined);
    advanceSimClock(0.51);
    expect(readActiveRcChannels(receiver)).toBeUndefined();
    expect(readActiveRcChannels(neighbor)).toBeUndefined();
});

test.each([0, 7])('unmodeled board mode %s preserves the current flight mode', (code) => {
    const drone = fly(`rc-unsupported-${code}`, 0);
    expect(runtime.setDroneAutopilotParameter(drone.id, 'Copter_man_rcMode0', code)).toBe(true);
    updateActiveFlight(drone, drone.id, 0.05, true, () => []);
    expect(drone.flightMode).toBe('LOITER');
});
