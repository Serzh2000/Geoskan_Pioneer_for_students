import { jest } from '@jest/globals';

jest.unstable_mockModule('fengari-web', () => ({
    lua: {}, lauxlib: {}, lualib: {}, to_luastring: (value: string) => value, to_jsstring: (value: unknown) => value
}));
jest.unstable_mockModule('../public/modules/shared/logging/logger.js', () => ({ log: () => {}, logError: () => {} }));

const bridgeWindow = { addEventListener: () => {} };
Object.assign(globalThis, { window: bridgeWindow, document: { getElementById: () => null } });

const { createDroneState, drones, removeDroneState, simSettings } = await import('../public/modules/core/state.js');
const { syncAutopilotRuntimeFromValues } = await import('../public/modules/autopilot/params-runtime.js');
const { updatePhysics } = await import('../public/modules/physics/index.js');
const { installJsRuntimeAPI } = await import('../public/modules/python/pioneer-js-bridge.js');
installJsRuntimeAPI();

const sdk = bridgeWindow as unknown as {
    pioneer_arm(id: string): boolean;
    pioneer_takeoff(id: string): boolean;
    pioneer2_motion(id: string): number[];
    pioneer2_mag(id: string): readonly [number, number, number];
};
const tick = () => updatePhysics(1 / 120);
let sequence = 0;

beforeEach(() => {
    for (const id of Object.keys(drones)) removeDroneState(id);
    simSettings.gamepadConnected = false;
});
afterEach(() => syncAutopilotRuntimeFromValues({}));

test.each([
    ['ICM40609_accelRange', 3, 0, 'acceleration', 90],
    ['ICM40609_gyroRange', 7, 0, 'angular velocity', 8],
    ['Sensors_rates_compass', 5, 100, 'magnetic field', 0.1]
] as const)('%s changes whether the same SDK2 policy takes off', (key, hold, fly, sensor, threshold) => {
    function flyByReading(value: number) {
        syncAutopilotRuntimeFromValues({ [key]: value });
        const drone = createDroneState(`sdk2-feedback-${++sequence}`, 'Mini 2 feedback', 0, 0, 0, 'pioneer-mini2');
        try {
            tick();
            if (sensor === 'magnetic field') {
                drone.orientation.yaw = Math.PI / 2;
                for (let i = 0; i < 4; i++) tick();
            } else {
                // The next ground contact stops the same disturbance in both runs.
                drone.vel.x = 2;
                drone.orientation.roll = 0.6;
                tick();
            }

            const motion = sdk.pioneer2_motion(drone.id);
            const reading = sensor === 'magnetic field' ? sdk.pioneer2_mag(drone.id)[1]
                : sensor === 'acceleration' ? motion[3] : motion[7];
            const requestsTakeoff = Math.abs(reading) > threshold;
            if (requestsTakeoff) {
                expect(sdk.pioneer_arm(drone.id)).toBe(true);
                expect(sdk.pioneer_takeoff(drone.id)).toBe(true);
            }

            for (let i = 0; i < 480; i++) tick();
            return { requestsTakeoff, height: drone.pos.z, state: drone.fsmState };
        } finally {
            removeDroneState(drone.id);
        }
    }

    expect(flyByReading(hold)).toEqual({ requestsTakeoff: false, height: 0, state: 'IDLE' });
    const flown = flyByReading(fly);
    expect(flown.requestsTakeoff).toBe(true);
    expect(flown.height).toBeGreaterThan(0.35);
    expect(flown.state).toBe('FLYING_HOVER');
});
