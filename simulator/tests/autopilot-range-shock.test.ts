import { jest } from '@jest/globals';
import { setupLuaSim } from './helpers/lua-sim-harness.js';

const messages: string[] = [];
jest.unstable_mockModule('../public/modules/shared/logging/logger.js', () => ({
    log: (message: string) => messages.push(message),
    logError: () => {}
}));
await setupLuaSim();
const { createDroneState, removeDroneState, simSettings } = await import('../public/modules/core/state.js');
const { setDroneFsmState } = await import('../public/modules/autopilot/fsm.js');
const { syncAutopilotRuntimeFromValues } = await import('../public/modules/autopilot/params-runtime.js');
const { runLuaScript, stopLuaScript } = await import('../public/modules/lua/runtime.js');
const { updatePhysics } = await import('../public/modules/physics/index.js');

const tick = () => updatePhysics(1 / 120);
let sequence = 0;
beforeEach(() => {
    simSettings.gamepadConnected = false;
});
afterEach(() => syncAutopilotRuntimeFromValues({}));

test('Copter_alt_minHeight changes a Lua route decision based on the downward rangefinder', () => {
    const script = `
        function callback(event)
            if event == Ev.ENGINES_STARTED then ap.push(Ev.MCE_TAKEOFF) end
            if event == Ev.TAKEOFF_COMPLETE and Sensors.range() > 0.2 then
                ap.goToLocalPoint(1, 0, 0.4)
            end
        end
        ap.push(Ev.MCE_PREFLIGHT)
    `;
    function finalPosition(minimum: number) {
        syncAutopilotRuntimeFromValues({ Copter_alt_minHeight: minimum });
        const drone = createDroneState(`range-min-${++sequence}`, 'Range minimum');
        try {
            drone.running = true;
            runLuaScript(drone.id, script);
            for (let i = 0; i < 960; i++) tick();
            expect(drone.fsmState).toBe('FLYING_HOVER');
            expect(drone.luaDiagnostics.lastFailureReason).toBeNull();
            return { ...drone.pos };
        } finally {
            stopLuaScript(drone.id);
            removeDroneState(drone.id);
        }
    }

    const accepted = finalPosition(0);
    const rejected = finalPosition(1);
    expect(accepted.z).toBeCloseTo(0.4, 2);
    expect(rejected.z).toBeCloseTo(accepted.z, 2);
    expect(accepted.x).toBeCloseTo(1, 2);
    expect(rejected.x).toBe(0);
});

test('Copter_shockAccel changes the physical impact outcome after the same Lua disarm', () => {
    function impact(threshold: number) {
        syncAutopilotRuntimeFromValues({ Copter_shockAccel: threshold });
        const drone = createDroneState(`impact-${++sequence}`, 'Ground impact', 0, 0, 2);
        try {
            drone.running = true;
            setDroneFsmState(drone, 'FLYING_HOVER');
            runLuaScript(drone.id, 'ap.push(Ev.ENGINES_DISARM)');
            tick();
            expect(drone.status).toBe('DISARMED_FALL');

            let impactSpeed = 0;
            for (let i = 0; i < 120 && drone.status === 'DISARMED_FALL'; i++) {
                impactSpeed = -drone.vel.z;
                tick();
            }
            expect(drone.pos.z).toBe(0);
            const impactLog = messages.find(message =>
                message.includes(drone.id) && /ударе о землю|безопасно отключен/.test(message)
            );
            return { impactSpeed, status: drone.status, message: impactLog };
        } finally {
            stopLuaScript(drone.id);
            removeDroneState(drone.id);
        }
    }

    const sensitive = impact(2);
    const tolerant = impact(4);
    expect(sensitive.impactSpeed).toBeGreaterThan(5);
    expect(sensitive.impactSpeed).toBeLessThan(10);
    expect(tolerant.impactSpeed).toBe(sensitive.impactSpeed);
    expect(sensitive).toMatchObject({ status: 'CRASHED', message: expect.stringContaining('разрушен при ударе о землю') });
    expect(tolerant).toMatchObject({ status: 'IDLE', message: expect.stringContaining('безопасно отключен после падения') });
});
