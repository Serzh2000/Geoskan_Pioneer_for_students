import { jest } from '@jest/globals';
import { setupLuaSim } from './helpers/lua-sim-harness.js';

await setupLuaSim();
const { createDroneState, removeDroneState } = await import('../public/modules/core/state.js');
const { syncAutopilotRuntimeFromValues } = await import('../public/modules/autopilot/params-runtime.js');
const { setDroneFsmState } = await import('../public/modules/autopilot/fsm.js');
const { runLuaScript, stopLuaScript } = await import('../public/modules/lua/runtime.js');
const { updatePhysics } = await import('../public/modules/physics/index.js');

const dt = 1 / 120;
let sequence = 0;
afterEach(() => syncAutopilotRuntimeFromValues({}));

// Each pair receives the same short disturbance on the pad, then runs the
// same Lua program. Its decision is observable in the flight itself.
test.each([
    ['ICM20689_accelRange', 0, 3, 'math.abs(ax) > 40'],
    ['ICM20689_gyroRange', 0, 3, 'math.abs(gy) > 8'],
    ['ICM20689_bandwidth', 6, 0, 'math.abs(ax) > 80'],
    ['ICM20689_sampleRate', 20, 250, 'math.abs(ax) > 8'],
    ['Sensors_rates_accel', 20, 250, 'math.abs(ax) > 8'],
    ['Sensors_rates_gyro', 20, 250, 'math.abs(gy) > 8'],
    ['Offsets_accel_xOffset', 0, 0.25, 'ax < -1'],
    ['Offsets_accel_yOffset', 0, 0.25, 'ay < -1'],
    ['Offsets_accel_zOffset', 0, 0.25, 'az < 9'],
    ['Offsets_gyro_xOffset', 0, 0.25, 'gx < -0.1'],
    ['Offsets_gyro_yOffset', 0, 0.25, 'gy < -0.1'],
    ['Offsets_gyro_zOffset', 0, 0.25, 'gz < -0.1']
] as const)('%s changes the takeoff decision of a Lua program reading the IMU', (key, hold, fly, condition) => {
    function altitudeAfterDecision(value: number) {
        syncAutopilotRuntimeFromValues({ [key]: value });
        const drone = createDroneState(`lua-feedback-${++sequence}`, 'IMU feedback');
        try {
            updatePhysics(dt);
            if (!key.startsWith('Offsets_')) {
                drone.vel.x = 2;
                drone.orientation.roll = 0.6;
            }
            updatePhysics(dt);
            drone.running = true;
            runLuaScript(drone.id, `
                function callback(event)
                    if event == Ev.ENGINES_STARTED then ap.push(Ev.MCE_TAKEOFF) end
                end
                local ax, ay, az = Sensors.accel()
                local gx, gy, gz = Sensors.gyro()
                if ${condition} then ap.push(Ev.MCE_PREFLIGHT) end
            `);
            for (let i = 0; i < 480; i++) updatePhysics(dt);
            expect(drone.luaDiagnostics.lastFailureReason).toBeNull();
            return drone.pos.z;
        } finally {
            stopLuaScript(drone.id);
            removeDroneState(drone.id);
        }
    }

    expect(altitudeAfterDecision(hold)).toBeCloseTo(0, 3);
    expect(altitudeAfterDecision(fly)).toBeGreaterThan(0.35);
});

test.each([
    ['Copter_optFlow_scale', 0, 0.048],
    ['Copter_optFlow_bandwidth', 0, 20]
] as const)('%s changes the landing decision of a Lua program watching optical flow', (key, hold, land) => {
    function altitudeAfterMotion(value: number) {
        syncAutopilotRuntimeFromValues({ [key]: value });
        const noise = jest.spyOn(Math, 'random').mockReturnValue(0.5);
        const drone = createDroneState(`lua-flow-${++sequence}`, 'Optical feedback', 0, 0, 2);
        try {
            drone.target_pos = { x: 0, y: 5, z: 2 };
            setDroneFsmState(drone, 'FLYING_MOVING');
            drone.running = true;
            runLuaScript(drone.id, `
                Sensors.opticalFlow()
                Timer.callLater(0.3, function()
                    local forward, _, quality = Sensors.opticalFlow()
                    if quality > 0 and forward > 0.05 then ap.push(Ev.MCE_LANDING) end
                end)
            `);
            for (let i = 0; i < 1200; i++) updatePhysics(dt);
            expect(drone.luaDiagnostics.lastFailureReason).toBeNull();
            return drone.pos.z;
        } finally {
            noise.mockRestore();
            stopLuaScript(drone.id);
            removeDroneState(drone.id);
        }
    }

    expect(altitudeAfterMotion(hold)).toBeCloseTo(2, 2);
    expect(altitudeAfterMotion(land)).toBeCloseTo(0, 2);
});

test.each([
    ['Copter_alt_wBaro', 0.18, 30, 0.08],
    ['Sensors_rates_baro', 2, 60, 0.08],
    ['Sensors_pressure_filtering', 1, 0, 0.04]
] as const)('%s changes the altitude at which the same Lua mission starts landing', async (key, slow, fast, minDelta) => {
    const sim = await setupLuaSim();
    const script = `
        function callback(event)
            if event == Ev.ENGINES_STARTED then ap.push(Ev.MCE_TAKEOFF) end
            if event == Ev.TAKEOFF_COMPLETE then ap.goToLocalPoint(0, 0, 5) end
        end
        local watch = Timer.new(0.016, function()
            if Sensors.altitude() > 0.86 then ap.push(Ev.MCE_LANDING) end
        end)
        watch:start()
        ap.push(Ev.MCE_PREFLIGHT)
    `;
    function landingHeight(value: number) {
        syncAutopilotRuntimeFromValues({ Sensors_rates_baro: 5, Copter_alt_wBaro: 30, [key]: value });
        let height: number | undefined;
        const trace = sim.run(script, 16, {
            onStep(_time, { drone }) {
                if (drone.fsmState === 'LANDING_PROCESS') height ??= drone.pos.z;
            }
        });
        expect(trace.some(({ what }) => what === 'fsm IDLE')).toBe(true);
        expect(height).toBeDefined();
        return height!;
    }
    expect(landingHeight(slow)).toBeGreaterThan(landingHeight(fast) + minDelta);
});
