import { syncAutopilotRuntimeFromValues } from '../public/modules/autopilot/params-runtime.js';
import { setupLuaSim } from './helpers/lua-sim-harness.js';

const route = `
    ap.push(Ev.MCE_PREFLIGHT)

    function callback(event)
        if event == Ev.ENGINES_STARTED then ap.push(Ev.MCE_TAKEOFF) end
        if event == Ev.TAKEOFF_COMPLETE then ap.goToLocalPoint(4, 0, 2) end
    end
`;

afterEach(() => syncAutopilotRuntimeFromValues({}));

async function sampleRtl(altitudeMode: number, threshold: number) {
    const sim = await setupLuaSim();
    const profile = {
        Flight_com_landingVol: 0,
        Flight_com_returnAlt: altitudeMode === 0 ? 5 : 0.5,
        Flight_com_rtlAltMode: altitudeMode,
        Flight_com_descThr: threshold
    };
    syncAutopilotRuntimeFromValues(profile);
    let triggeredAt: number | undefined;
    let sample: { targetZ: number; velocityZ: number } | undefined;
    sim.run(route, 15, {
        onStep(time, { drone }) {
            if (triggeredAt === undefined && drone.pos.x >= 1.3 && drone.pos.z >= 1.8) {
                triggeredAt = time;
                syncAutopilotRuntimeFromValues({ ...profile, Flight_com_rtlVoltage: 8.5 });
            }
            if (triggeredAt !== undefined && time - triggeredAt >= 1.2) {
                sample ??= { targetZ: drone.target_pos.z, velocityZ: drone.vel.z };
            }
        }
    });
    if (!sample) throw new Error('No airborne RTL sample');
    return sample;
}

test('Flight_com_descThr smooths vertical motion within a larger altitude difference in nonlinear RTL', async () => {
    const close = await sampleRtl(0, 1);
    const gradual = await sampleRtl(0, 12);
    const disabled = await sampleRtl(0, 0);

    expect(disabled).toEqual(close);
    expect(close.targetZ).toBe(5);
    expect(gradual.targetZ).toBe(5);
    expect(close.velocityZ).toBeGreaterThan(0.25);
    expect(close.velocityZ - gradual.velocityZ).toBeGreaterThan(0.1);
});

test('linear descent does not use Flight_com_descThr', async () => {
    const close = await sampleRtl(1, 1);
    const gradual = await sampleRtl(1, 12);

    expect(close.targetZ).toBe(0.5);
    expect(close.velocityZ).toBeLessThan(-0.05);
    expect(gradual).toEqual(close);
});
