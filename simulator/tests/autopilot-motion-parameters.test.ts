import { setupLuaSim } from './helpers/lua-sim-harness.js';
import { syncAutopilotRuntimeFromValues } from '../public/modules/autopilot/params-runtime.js';

const takeoff = `
ap.push(Ev.MCE_PREFLIGHT)
function callback(event)
    if event == Ev.ENGINES_STARTED then ap.push(Ev.MCE_TAKEOFF) end
end
`;

function waypoint(point: string) {
    return `
ap.push(Ev.MCE_PREFLIGHT)
function callback(event)
    if event == Ev.ENGINES_STARTED then ap.push(Ev.MCE_TAKEOFF) end
    if event == Ev.TAKEOFF_COMPLETE then ap.goToLocalPoint(${point}) end
end
`;
}

const landing = `
ap.push(Ev.MCE_PREFLIGHT)
function callback(event)
    if event == Ev.ENGINES_STARTED then ap.push(Ev.MCE_TAKEOFF) end
    if event == Ev.TAKEOFF_COMPLETE then
        Timer.callLater(0.5, function() ap.push(Ev.MCE_LANDING) end)
    end
end
`;

afterEach(() => syncAutopilotRuntimeFromValues({}));

async function climbAt(profile: Record<string, number>, elapsed: number, voltage?: number) {
    const sim = await setupLuaSim();
    syncAutopilotRuntimeFromValues({ Flight_com_takeoffAlt: 1, Copter_pos_vTakeoff: 1, ...profile });
    let start: number | undefined;
    let speed: number | undefined;
    sim.run(takeoff, 5, {
        onStep(time, { drone }) {
            if (voltage !== undefined) drone.batteryVoltage = voltage;
            if (drone.fsmState !== 'TAKEOFF_PROCESS') return;
            start ??= time;
            if (time - start >= elapsed) speed ??= drone.vel.z;
        }
    });
    if (speed === undefined) throw new Error('No climb sample');
    return speed;
}

test('Copter_alt_maxDelta limits how fast the vertical actuator builds climb speed', async () => {
    const limited = await climbAt({ Copter_alt_maxDelta: 0.1 }, 0.25);
    const nominal = await climbAt({ Copter_alt_maxDelta: 10 }, 0.25);
    expect(nominal - limited).toBeGreaterThan(0.2);
});

test('Copter_throttleRampCnt increases early climb during a finite number of gyro samples', async () => {
    const withoutRamp = await climbAt({ Copter_throttleRampCnt: 0 }, 0.25);
    const ramp = await climbAt({ Copter_throttleRampCnt: 100 }, 0.25);
    expect(ramp - withoutRamp).toBeGreaterThan(0.1);
});

test.each([
    ['Copter_thrLimit_thr0', 0.62, 0.8],
    ['Copter_thrLimit_thr1', 0.54, 0.68],
    ['Copter_thrLimit_v0', 7, 7.4],
    ['Copter_thrLimit_v1', 7.8, 8.2]
] as const)('%s changes available climb acceleration at the same measured voltage', async (key, low, high) => {
    const curve = {
        Copter_pos_vTakeoff: 3,
        Copter_thrLimit_thr0: 0.72,
        Copter_thrLimit_thr1: 0.52,
        Copter_thrLimit_v0: 7,
        Copter_thrLimit_v1: 8
    };
    const restricted = await climbAt({ ...curve, [key]: low }, 0.25, 7.5);
    const relaxed = await climbAt({ ...curve, [key]: high }, 0.25, 7.5);
    expect(relaxed - restricted).toBeGreaterThan(0.1);
});

async function landAt(profile: Record<string, number>) {
    const sim = await setupLuaSim();
    syncAutopilotRuntimeFromValues({
        Flight_com_takeoffAlt: 0.65,
        Copter_pos_vLanding: 0.12,
        Copter_offHeight: 0.3,
        Copter_touchTimeout: 250,
        ...profile
    });
    let speed: number | undefined;
    const trace = sim.run(landing, 15, {
        onStep(_time, { drone }) {
            if (drone.fsmState === 'LANDING_PROCESS' && drone.pos.z <= 0.16) speed ??= -drone.vel.z;
        }
    });
    const start = trace.find(event => event.what === 'fsm LANDING_PROCESS');
    const end = trace.find(event => event.what === 'fsm IDLE');
    if (!start || !end || speed === undefined) throw new Error('Landing did not complete');
    return { speed, duration: end.t - start.t };
}

test('Copter_offHeight sets the height band in which landing contact search can boost descent', async () => {
    const narrow = await landAt({ Copter_offHeight: 0.1 });
    const wide = await landAt({ Copter_offHeight: 0.3 });
    expect(wide.speed - narrow.speed).toBeGreaterThan(0.01);
    expect(wide.duration).toBeLessThan(narrow.duration);
});

test('Copter_touchTimeout sets how long the drone must stay near the surface before boosting descent', async () => {
    const fast = await landAt({ Copter_touchTimeout: 50 });
    const slow = await landAt({ Copter_touchTimeout: 4000 });
    expect(fast.speed - slow.speed).toBeGreaterThan(0.01);
    expect(fast.duration).toBeLessThan(slow.duration);
});

test('GPS landing reaches physical contact without boosting descent from the inactive Classic laser', async () => {
    const optical = await landAt({ Flight_com_navSystem: 2 });
    const gps = await landAt({ Flight_com_navSystem: 0 });
    expect(optical.speed - gps.speed).toBeGreaterThan(0.01);
    expect(optical.duration).toBeLessThan(gps.duration);
});

async function rollDuringRoute(profile: Record<string, number>) {
    const sim = await setupLuaSim();
    syncAutopilotRuntimeFromValues({ Copter_pos_aMax: 3, Copter_pos_vMax: 2, ...profile });
    let start: number | undefined;
    let roll: number | undefined;
    sim.run(waypoint('10, 0, 0.4'), 5, {
        onStep(time, { drone }) {
            if (drone.fsmState !== 'FLYING_MOVING') return;
            start ??= time;
            if (time - start >= 0.15) roll ??= drone.orientation.roll;
        }
    });
    if (roll === undefined) throw new Error('No attitude sample');
    return roll;
}

test('Copter_xyRate_wc changes the bandwidth of the AUTO attitude response', async () => {
    const slow = await rollDuringRoute({ Copter_xyRate_wc: 5 });
    const quick = await rollDuringRoute({ Copter_xyRate_wc: 40 });
    expect(quick - slow).toBeGreaterThan(0.1);
});

test('Copter_xyRate_rateK controls how strongly the angular slew is reduced beyond the threshold', async () => {
    const normal = await rollDuringRoute({ Copter_xyRate_rateK: 0, Copter_xyRate_rateLim: 0.1 });
    const damped = await rollDuringRoute({ Copter_xyRate_rateK: 8, Copter_xyRate_rateLim: 0.1 });
    expect(normal - damped).toBeGreaterThan(0.1);
});

test('Copter_xyRate_rateLim changes the threshold at which angular slew reduction starts', async () => {
    const low = await rollDuringRoute({ Copter_xyRate_rateK: 8, Copter_xyRate_rateLim: 0.1 });
    const high = await rollDuringRoute({ Copter_xyRate_rateK: 8, Copter_xyRate_rateLim: 2 });
    expect(high - low).toBeGreaterThan(0.1);
});

async function timedSpeedAt(profile: Record<string, number>, elapsed: number) {
    const sim = await setupLuaSim();
    syncAutopilotRuntimeFromValues({ Copter_pos_aMax: 3, ...profile });
    let speed: number | undefined;
    sim.run(waypoint('4, 0, 0.4, 4'), 7, {
        onStep(time, { drone }) {
            const start = drone.timedGoTo?.startTime;
            if (start != null && time - start >= elapsed) speed ??= drone.vel.x;
        }
    });
    if (speed === undefined) throw new Error('No timed speed sample');
    return speed;
}

test('Copter_pos_ff0 weights the planned position preview on a timed waypoint', async () => {
    const nominal = await timedSpeedAt({ Copter_pos_ff0: 1 }, 0.5);
    const preview = await timedSpeedAt({ Copter_pos_ff0: 3 }, 0.5);
    expect(preview - nominal).toBeGreaterThan(0.02);
});

test('Copter_pos_ff1 adds the planned velocity on a timed waypoint', async () => {
    const nominal = await timedSpeedAt({ Copter_pos_ff1: 0 }, 0.5);
    const velocity = await timedSpeedAt({ Copter_pos_ff1: 1 }, 0.5);
    expect(velocity - nominal).toBeGreaterThan(0.02);
});

test('Copter_pos_ff2 adds the planned acceleration during the timed route ramp', async () => {
    const nominal = await timedSpeedAt({ Copter_pos_ff2: 0 }, 0.05);
    const acceleration = await timedSpeedAt({ Copter_pos_ff2: 1 }, 0.05);
    expect(acceleration - nominal).toBeGreaterThan(0.05);
});

async function headingDuringHold(profile: Record<string, number>) {
    const sim = await setupLuaSim();
    const lua = `
ap.push(Ev.MCE_PREFLIGHT)
function callback(event)
    if event == Ev.ENGINES_STARTED then ap.push(Ev.MCE_TAKEOFF) end
    if event == Ev.TAKEOFF_COMPLETE then ap.updateYaw(1.3) end
end
`;
    syncAutopilotRuntimeFromValues(profile);
    let start: number | undefined;
    let heading: number | undefined;
    sim.run(lua, 5, {
        onStep(time, { drone }) {
            if (drone.fsmState !== 'FLYING_HOVER') return;
            start ??= time;
            if (time - start >= 0.15) heading ??= drone.orientation.yaw;
        }
    });
    if (heading === undefined) throw new Error('No heading sample');
    return heading;
}

test('Copter_zRate_p adjusts how much yaw rate is requested to correct the heading error', async () => {
    const low = await headingDuringHold({ Copter_zRate_p: 1 });
    const nominal = await headingDuringHold({ Copter_zRate_p: 3 });
    expect(nominal - low).toBeGreaterThan(0.1);
});

test('Copter_zRate_kp scales the yaw rate output in AUTO heading hold', async () => {
    const low = await headingDuringHold({ Copter_zRate_kp: 1 });
    const nominal = await headingDuringHold({ Copter_zRate_kp: 6 });
    expect(nominal - low).toBeGreaterThan(0.1);
});

test('Copter_zRate_wc changes the yaw rate tracking bandwidth', async () => {
    const slow = await headingDuringHold({ Copter_zRate_wc: 2 });
    const nominal = await headingDuringHold({ Copter_zRate_wc: 10 });
    expect(nominal - slow).toBeGreaterThan(0.1);
});
