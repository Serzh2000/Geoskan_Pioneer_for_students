import { syncAutopilotRuntimeFromValues } from '../public/modules/autopilot/params-runtime.js';
import { setupLuaSim } from './helpers/lua-sim-harness.js';

afterEach(() => syncAutopilotRuntimeFromValues({}));

async function sampleRoute(profile: Record<string, number>, distance: number) {
    const sim = await setupLuaSim();
    const lua = `
        ap.push(Ev.MCE_PREFLIGHT)

        function callback(event)
            if event == Ev.ENGINES_STARTED then ap.push(Ev.MCE_TAKEOFF) end
            if event == Ev.TAKEOFF_COMPLETE then ap.goToLocalPoint(${distance}, 0, 0.4) end
        end
    `;
    syncAutopilotRuntimeFromValues({ Copter_pos_vMax: 1, Copter_pos_aMax: 3, ...profile });
    let start: number | undefined;
    let sample: { speed: number; roll: number } | undefined;
    sim.run(lua, 4, {
        onStep(time, { drone }) {
            if (drone.fsmState !== 'FLYING_MOVING') return;
            start ??= time;
            if (time - start >= 0.25) sample ??= { speed: drone.vel.x, roll: drone.orientation.roll };
        }
    });
    if (!sample) throw new Error('No airborne waypoint sample');
    return sample;
}

test('Copter_xyRate_ki changes actual acceleration toward the same waypoint', async () => {
    const low = await sampleRoute({ Copter_xyRate_ki: 0 }, 3);
    const high = await sampleRoute({ Copter_xyRate_ki: 50 }, 3);
    expect(high.speed - low.speed).toBeGreaterThan(0.2);
});

test('Copter_xyRate_kp changes actual speed in the positional feedback region', async () => {
    const low = await sampleRoute({ Copter_xyRate_kp: 0, Copter_pos_k: 0.2 }, 0.5);
    const high = await sampleRoute({ Copter_xyRate_kp: 0.2, Copter_pos_k: 0.2 }, 0.5);
    expect(high.speed - low.speed).toBeGreaterThan(0.1);
});

test('Copter_pos_aMax bounds actual route acceleration', async () => {
    const low = await sampleRoute({ Copter_pos_aMax: 0.2 }, 3);
    const high = await sampleRoute({ Copter_pos_aMax: 1.5 }, 3);
    expect(low.speed).toBeCloseTo(0.05, 2);
    expect(high.speed - low.speed).toBeGreaterThan(0.25);
});

test('Copter_pos_maxAttitude bounds actual route acceleration and tilt', async () => {
    const low = await sampleRoute({ Copter_pos_maxAttitude: 0.05 }, 3);
    const high = await sampleRoute({ Copter_pos_maxAttitude: 0.3 }, 3);
    expect(high.speed - low.speed).toBeGreaterThan(0.2);
    expect(low.roll).toBeLessThan(0.05);
    expect(high.roll).toBeGreaterThan(0.05);
});
