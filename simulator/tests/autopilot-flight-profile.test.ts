import { setupLuaSim } from './helpers/lua-sim-harness.js';
import { syncAutopilotRuntimeFromValues } from '../public/modules/autopilot/params-runtime.js';
import { DEFAULT_TEMPLATE_PROPERTIES } from '../public/modules/ui/settings/autopilot-params-model/default-template.js';
import { parsePropertiesText } from '../public/modules/ui/settings/autopilot-params-model/properties-parser.js';
import { AUTOPILOT_PRESETS } from '../public/modules/ui/settings/autopilot-params-ui/presets.js';
import { MINI2_AUTOPILOT_PARAMS } from '../public/modules/python/autopilot-params-mini2.js';

const mission = `
ap.push(Ev.MCE_PREFLIGHT)

function callback(event)
    if event == Ev.ENGINES_STARTED then
        ap.push(Ev.MCE_TAKEOFF)
    elseif event == Ev.TAKEOFF_COMPLETE then
        Timer.callLater(0.1, function() ap.goToLocalPoint(1, 0, 1.3, 2) end)
    elseif event == Ev.POINT_REACHED then
        ap.push(Ev.MCE_LANDING)
    end
end
`;

test('distinct flight profiles change the real takeoff and still complete a timed mission', async () => {
    const sim = await setupLuaSim();
    const run = (takeoffAlt: number, takeoffSpeed: number) => {
        syncAutopilotRuntimeFromValues({
            Flight_com_takeoffAlt: takeoffAlt,
            Copter_pos_vTakeoff: takeoffSpeed,
            Copter_pos_vUp: 0.05,
            Copter_pos_vMax: 0.05,
            Copter_pos_vDown: 0.05,
            Copter_pos_vLanding: 0.3,
            Copter_pos_vDesc: 0.4
        });
        let takeoff: { time: number; height: number } | undefined;
        const trace = sim.run(mission, 16, {
            onStep(time, { drone }) {
                if (!takeoff && drone.fsmState === 'FLYING_HOVER') takeoff = { time, height: drone.pos.z };
            }
        });
        const waypoint = trace.find(event => event.what === 'goto 1,0,1.3');
        const landing = trace.find(event => event.what === 'fsm LANDING_PROCESS');
        expect(trace.some(event => event.what === 'fsm IDLE')).toBe(true);
        if (!waypoint || !landing) throw new Error('The autopilot did not finish the timed waypoint');
        expect(landing.t - waypoint.t).toBeGreaterThan(1.5);
        expect(landing.t - waypoint.t).toBeLessThan(2.5);
        if (!takeoff) throw new Error('The autopilot did not finish takeoff');
        return takeoff;
    };

    try {
        const slow = run(0.9, 0.2);
        const fast = run(0.9, 0.8);
        const low = run(0.4, 0.8);

        expect(low.height).toBeCloseTo(0.4, 1);
        expect(fast.height).toBeCloseTo(0.9, 1);
        expect(slow.height).toBeCloseTo(fast.height, 1);
        expect(fast.time).toBeLessThan(slow.time);
    } finally {
        syncAutopilotRuntimeFromValues({});
    }
});

test.each([
    ['Copter_pos_vMax', 'fsm FLYING_MOVING', 'x'],
    ['Copter_pos_vLanding', 'fsm LANDING_PROCESS', 'z']
] as const)('%s controls observed velocity on the corresponding untimed flight leg', async (key, event, axis) => {
    const sim = await setupLuaSim();
    const program = mission.replace('ap.goToLocalPoint(1, 0, 1.3, 2)', 'ap.goToLocalPoint(3, 0, 1.3)');
    const measure = (speed: number) => {
        syncAutopilotRuntimeFromValues({ Flight_com_takeoffAlt: 1.3, Flight_com_landingAlt: 2, [key]: speed });
        let peak = 0;
        const trace = sim.run(program, 30, {
            onStep(_time, { drone }) {
                if (`fsm ${drone.fsmState}` === event) peak = Math.max(peak, Math.abs(drone.vel[axis]));
            }
        });
        expect(trace.some(entry => entry.what === event)).toBe(true);
        return peak;
    };
    try {
        expect(measure(0.2)).toBeCloseTo(0.2, 2);
        const faster = measure(0.5);
        expect(faster).toBeGreaterThan(0.4);
        expect(faster).toBeLessThanOrEqual(0.5 + Number.EPSILON);
    } finally {
        syncAutopilotRuntimeFromValues({});
    }
});

test.each([
    { name: 'steady tracking', maxError: 1, duration: 12, destination: 12, disturbances: [], recoveries: 0 },
    { name: 'disabled threshold', maxError: 0, duration: 12, destination: 12, disturbances: [2, 7], recoveries: 0 },
    { name: 'two separate disturbances', maxError: 1, duration: 12, destination: 12, disturbances: [2, 7], recoveries: 2 },
    { name: 'unreachable deadline', maxError: 1, duration: 0.4, destination: 24, disturbances: [2, 7], recoveries: 1 },
    { name: 'a disturbance while holding the final target', maxError: 0, duration: 0.4, destination: 24, disturbances: [5.1], recoveries: 0, enableAtDisturbance: true }
])('timed waypoint handles $name and reports one POINT_REACHED', async (scenario) => {
    const sim = await setupLuaSim();
    const lua = `
        local leds = Ledbar.new(4)
        local pointsReached = 0
        ap.push(Ev.MCE_PREFLIGHT)
        function callback(event)
            if event == Ev.ENGINES_STARTED then
                ap.push(Ev.MCE_TAKEOFF)
            elseif event == Ev.TAKEOFF_COMPLETE then
                ap.goToLocalPoint(${scenario.destination}, 0, 0.4, ${scenario.duration})
            elseif event == Ev.POINT_REACHED then
                pointsReached = pointsReached + 1
                if pointsReached == 1 then leds:set(0, 0, 1, 0) else leds:set(0, 1, 0, 0) end
            end
        end
    `;
    syncAutopilotRuntimeFromValues({ Copter_pos_maxError: scenario.maxError });
    const segments = new Map<number, number>();
    let firstStart: number | undefined;
    let disturbance = 0;
    let final = { x: 0, y: 0, z: 0 };
    try {
        const trace = sim.run(lua, 35, {
            onStep(time, { drone }) {
                final = { ...drone.pos };
                const route = drone.timedGoTo;
                if (!route || route.startTime === null) return;
                firstStart ??= route.startTime;
                segments.set(route.startTime, route.startTime + route.duration);
                if (time - firstStart >= (scenario.disturbances[disturbance] ?? Infinity)) {
                    if (scenario.enableAtDisturbance) syncAutopilotRuntimeFromValues({ Copter_pos_maxError: 1 });
                    drone.pos.y += 3;
                    disturbance += 1;
                }
            }
        });
        expect(disturbance).toBe(scenario.disturbances.length);
        expect(segments.size).toBe(1 + scenario.recoveries);
        if (scenario.recoveries === 2) {
            for (const deadline of segments.values()) expect(deadline).toBeCloseTo(firstStart! + scenario.duration);
        }
        expect(trace.map(event => event.what).filter(event => event.startsWith('led 0 '))).toEqual(['led 0 0,255,0']);
        expect(final.x).toBeCloseTo(scenario.destination, 1);
        expect(final.y).toBeCloseTo(0, 1);
        expect(final.z).toBeCloseTo(0.4, 1);
    } finally {
        syncAutopilotRuntimeFromValues({});
    }
});

function readProfile(text: string) {
    return Object.fromEntries(parsePropertiesText(text).entries.flatMap(
        ({ key, value }) => value === null ? [] : [[key, value] as const]
    ));
}

const altitudeProfiles: [string, Record<string, number>][] = [
    ['Classic', readProfile(DEFAULT_TEMPLATE_PROPERTIES)],
    ...AUTOPILOT_PRESETS.map(({ id, text }): [string, Record<string, number>] => [id, readProfile(text)]),
    ['Mini 2', MINI2_AUTOPILOT_PARAMS]
];

test.each(altitudeProfiles.filter(([, profile]) => profile.Modules_lua !== 0))('%s flies and lands through Lua', async (_name, profile) => {
    const sim = await setupLuaSim();
    syncAutopilotRuntimeFromValues(profile);
    try {
        let heightAtWaypoint = 0;
        let finalHeight = Infinity;
        let finalSpeed = Infinity;
        const trace = sim.run(mission.replace('1.3, 2)', '1.3)'), 45, {
            onStep(_time, { drone, setRcSwitch }) {
                setRcSwitch(8, 1000);
                if (drone.fsmState === 'LANDING_PROCESS' && !heightAtWaypoint) heightAtWaypoint = drone.pos.z;
                finalHeight = drone.pos.z;
                finalSpeed = drone.vel.z;
            }
        });
        expect(trace.map(event => event.what)).toEqual(expect.arrayContaining([
            'fsm TAKEOFF_PROCESS',
            'fsm FLYING_MOVING',
            'fsm LANDING_PROCESS',
            'fsm IDLE'
        ]));
        expect(heightAtWaypoint).toBeGreaterThan(1.15);
        expect(heightAtWaypoint).toBeLessThan(1.45);
        expect(finalHeight).toBeCloseTo(0);
        expect(finalSpeed).toBeCloseTo(0);
    } finally {
        syncAutopilotRuntimeFromValues({});
    }
});

test.each(altitudeProfiles.filter(([, profile]) => profile.Modules_lua === 0))('%s flies and lands through the SDK bridge with Lua disabled', async (name, profile) => {
    await setupLuaSim();
    Object.assign(window, { addEventListener: () => {} });
    const { installJsRuntimeAPI } = await import('../public/modules/python/pioneer-js-bridge.js');
    const { createDroneState, removeDroneState, simSettings } = await import('../public/modules/core/state.js');
    const { updatePhysics } = await import('../public/modules/physics/index.js');
    installJsRuntimeAPI();
    const bridge = window as unknown as {
        pioneer_arm(id: string): boolean;
        pioneer_takeoff(id: string): boolean;
        pioneer_go_to_local_point(id: string, x: number, y: number, z: number, yaw: null): boolean;
        pioneer2_go_to(id: string, x: number, y: number, z: number, yaw: null, time: number): boolean;
        pioneer_land(id: string): boolean;
    };
    const id = 'sdk_altitude_profile';
    const mini = name === 'Mini 2';
    const drone = createDroneState(id, name, 0, 0, 0, mini ? 'pioneer-mini2' : 'pioneer-basic');
    const stepUntil = (phase: typeof drone.fsmState) => {
        for (let tick = 0; tick < 45 * 120 && drone.fsmState !== phase; tick += 1) updatePhysics(1 / 120);
        expect(drone.fsmState).toBe(phase);
    };
    syncAutopilotRuntimeFromValues(profile);
    simSettings.gamepadConnected = true;
    drone.running = true;
    try {
        expect(bridge.pioneer_arm(id)).toBe(true);
        expect(bridge.pioneer_takeoff(id)).toBe(true);
        stepUntil('FLYING_HOVER');
        expect(mini ? bridge.pioneer2_go_to(id, 1, 0, 1.3, null, 0) : bridge.pioneer_go_to_local_point(id, 1, 0, 1.3, null)).toBe(true);
        stepUntil('FLYING_HOVER');
        expect(drone.pointReachedFlag).toBe(true);
        expect(drone.pos.z).toBeGreaterThan(1.15);
        expect(drone.pos.z).toBeLessThan(1.45);
        expect(bridge.pioneer_land(id)).toBe(true);
        stepUntil('IDLE');
        expect(drone.pos.z).toBe(0);
        expect(drone.vel.z).toBe(0);
    } finally {
        removeDroneState(id);
        simSettings.gamepadConnected = false;
        syncAutopilotRuntimeFromValues({});
    }
});
