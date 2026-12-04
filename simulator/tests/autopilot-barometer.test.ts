import { jest } from '@jest/globals';
import { setupLuaSim } from './helpers/lua-sim-harness.js';

jest.unstable_mockModule('../public/modules/shared/logging/logger.js', () => ({ log: () => {}, logError: () => {} }));
const bridgeWindow = { addEventListener: () => {} };
Object.assign(globalThis, { window: bridgeWindow });
await setupLuaSim();

const { createDroneState, drones, resetState, removeDroneState, simSettings } = await import('../public/modules/core/state.js');
const { setDroneFsmState } = await import('../public/modules/autopilot/fsm.js');
const { syncAutopilotRuntimeFromValues } = await import('../public/modules/autopilot/params-runtime.js');
const { updatePhysics } = await import('../public/modules/physics/index.js');
const { installJsRuntimeAPI } = await import('../public/modules/python/pioneer-js-bridge.js');
const { ros2StateOf } = await import('../public/modules/python/pioneer-ros2-bridge.js');
const { swarmStateOf } = await import('../public/modules/python/pioneer-swarm-bridge.js');
const { runLuaScript, stopLuaScript } = await import('../public/modules/lua/runtime.js');
installJsRuntimeAPI();

const api = bridgeWindow as unknown as {
    pioneer2_baro_altitude(id: string): number;
    pioneer_get_dist_sensor_data(id: string): number;
};
const STEP = 0.02;
const step = () => updatePhysics(STEP);
let sequence = 0;
const hoveringDrone = (z = 1) => {
    const drone = createDroneState(`test-baro-${++sequence}`, 'Barometer test', 0, 0, z);
    setDroneFsmState(drone, 'FLYING_HOVER');
    return drone;
};
function changeHeight(drone: ReturnType<typeof hoveringDrone>, height: number) {
    drone.pos.z = height;
    drone.target_pos.z = height;
}

beforeEach(() => {
    for (const id of Object.keys(drones)) {
        stopLuaScript(id);
        removeDroneState(id);
    }
    simSettings.gamepadConnected = false;
    syncAutopilotRuntimeFromValues({});
});

test('Sensors_rates_baro holds the last sample at low sampling rates', () => {
    const measure = (sampleRate: number) => {
        syncAutopilotRuntimeFromValues({ Sensors_rates_baro: sampleRate, Copter_alt_wBaro: 100 });
        const drone = hoveringDrone();
        step();
        changeHeight(drone, 4);
        step();
        return api.pioneer2_baro_altitude(drone.id);
    };
    expect(measure(5)).toBe(1);
    expect(measure(50)).toBeCloseTo(4, 4);
});

test('Sensors_pressure_filtering rejects one isolated pressure-altitude impulse', () => {
    const measure = (filtering: number) => {
        syncAutopilotRuntimeFromValues({
            Sensors_pressure_filtering: filtering, Sensors_rates_baro: 50, Copter_alt_wBaro: 100
        });
        const drone = hoveringDrone();
        step();
        changeHeight(drone, 10);
        step();
        const peak = api.pioneer2_baro_altitude(drone.id);
        changeHeight(drone, 1);
        step();
        expect(api.pioneer2_baro_altitude(drone.id)).toBeCloseTo(1, 4);
        return peak;
    };
    expect(measure(0)).toBeCloseTo(10, 4);
    expect(measure(1)).toBe(1);
});

test.each([
    ['Sensors_pressure_delay', 0, 20, 0, -1],
    ['Sensors_pressure_samples', 1, 4, 0, -0.25]
] as const)('%s changes SDK2 barometric zero after a pressure change during startup', (key, a, b, expectedA, expectedB) => {
    const measure = (value: number) => {
        syncAutopilotRuntimeFromValues({
            Sensors_rates_baro: 50, Copter_alt_wBaro: 100,
            Sensors_pressure_delay: 0, Sensors_pressure_samples: 1, [key]: value
        });
        const drone = createDroneState(`test-baro-${++sequence}`, 'Barometer startup', 0, 0, 0);
        step();
        // A pressure change equivalent to briefly lifting the unarmed sensor
        // one metre contaminates only the calibration windows that include it.
        drone.pos.z = 1;
        step();
        drone.pos.z = 0;
        for (let i = 0; i < 8; i++) step();
        expect(drone.pos.z).toBe(0);
        expect(ros2StateOf(drone.id)?.altitude).toBe(api.pioneer2_baro_altitude(drone.id));
        return api.pioneer2_baro_altitude(drone.id);
    };
    expect(measure(a)).toBeCloseTo(expectedA, 2);
    expect(measure(b)).toBeCloseTo(expectedB, 2);
});

test('arming during startup discards unfinished pressure calibration', () => {
    syncAutopilotRuntimeFromValues({
        Sensors_rates_baro: 50, Copter_alt_wBaro: 100, Sensors_pressure_delay: 20, Sensors_pressure_samples: 4
    });
    const drone = createDroneState(`test-baro-${++sequence}`, 'Armed during startup', 0, 0, 0);
    step();
    setDroneFsmState(drone, 'FLYING_HOVER');
    changeHeight(drone, 1);
    for (let i = 0; i < 8; i++) step();
    expect(api.pioneer2_baro_altitude(drone.id)).toBeCloseTo(1, 4);
    expect(drone.pos.z).toBe(1);
});

test('Copter_alt_wBaro limits response to a height change independently of reader count', () => {
    const measure = (bandwidth: number, repeatedReads: boolean) => {
        syncAutopilotRuntimeFromValues({ Copter_alt_wBaro: bandwidth });
        const drone = hoveringDrone();
        step();
        changeHeight(drone, 5);
        for (let i = 0; i < 10; i++) {
            step();
            if (repeatedReads) {
                const reading = api.pioneer2_baro_altitude(drone.id);
                expect(ros2StateOf(drone.id)?.altitude).toBe(reading);
                expect(swarmStateOf(drone.id)?.altitude).toBe(reading);
            }
        }
        return api.pioneer2_baro_altitude(drone.id);
    };
    const narrow = measure(0.2, false);
    const wide = measure(10, false);
    expect(narrow).toBeGreaterThan(1);
    expect(wide).toBeGreaterThan(narrow + 2);
    expect(measure(10, true)).toBeCloseTo(wide, 8);
});

test('Lua Sensors.altitude shares baro while position and range remain independent', () => {
    syncAutopilotRuntimeFromValues({ Sensors_rates_baro: 5 });
    const drone = hoveringDrone(2);
    step();
    expect(api.pioneer2_baro_altitude(drone.id)).toBe(2);
    changeHeight(drone, 4);
    step();
    expect(ros2StateOf(drone.id)).toMatchObject({ altitude: 2, pos: [0, 0, 4], dist: 4 });
    expect(api.pioneer_get_dist_sensor_data(drone.id)).toBe(4);
    drone.running = true;
    runLuaScript(drone.id, `
        assert(Sensors.altitude() == 2)
        local _, _, z = Sensors.lpsPosition()
        assert(z == 4 and Sensors.range() == 4)
        local leds = Ledbar.new(4)
        leds:set(0, 0, 1, 0)
    `);
    expect(drone.leds[0].g).toBe(255);
    resetState(drone.id);
    expect(api.pioneer2_baro_altitude(drone.id)).toBe(4);
});
