import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { setupLuaSim, type LuaSim } from './helpers/lua-sim-harness.js';
import { getAutopilotRuntimeConfig, syncAutopilotRuntimeFromValues } from '../public/modules/autopilot/params-runtime.js';
import { getAutopilotSettingsState } from '../public/modules/ui/settings/autopilot-params-model.js';
import type { DroneState } from '../public/modules/core/state.js';
import type { Plan } from '../public/modules/environment/kudrovo/plan.js';
import { barometerLuaExample, gnssLuaExample } from '../public/modules/docs/altitude-examples.js';

let sim: LuaSim;
let map: THREE.Group;
let obstacleGroup: THREE.Group;

beforeAll(async () => {
    sim = await setupLuaSim();
    Object.assign(document, {
        documentElement: { dataset: {}, getAttribute: () => null },
        body: { dataset: {}, classList: { contains: () => false } },
        createElement: () => ({ getContext: () => null, style: {}, append: () => {}, appendChild: () => {} }),
        createElementNS: () => new EventTarget()
    });
    Object.assign(window, { addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true });
    const environment = await import('../public/modules/environment/index.js');
    const { createKudrovo } = await import('../public/modules/environment/kudrovo/scene.js');
    environment.setupEnvironment(new THREE.Scene());
    obstacleGroup = environment.envGroup;
    const plan: Plan = JSON.parse(readFileSync(new URL('../public/assets/maps/kudrovo/kudrovo-plan.json', import.meta.url), 'utf8'));
    map = createKudrovo(plan);
    obstacleGroup.add(map);
    map.updateMatrixWorld(true);
}, 120_000);

afterAll(() => {
    obstacleGroup?.remove(map);
});
afterEach(() => syncAutopilotRuntimeFromValues({}));

test('the exact Classic Lua listing in the book flies its WGS84 waypoint and lands in Kudrovo', async () => {
    const source = readFileSync(new URL('../../examples/lua/06_missions/mission_kudrovo_gnss.lua', import.meta.url), 'utf8');
    expect(readFileSync(new URL('../examples/06_missions/mission_kudrovo_gnss.lua', import.meta.url), 'utf8')).toBe(source);
    const { beginLearningCapture, finishLearningCapture } = await import('../public/modules/core/learning-journal.js');
    const id = 'lua_sim_harness';
    const token = beginLearningCapture(id);
    syncAutopilotRuntimeFromValues({ Flight_com_navSystem: 0, BoardPioneer_modules_gnss: 1, Sensors_rates_gps: 5 });
    const trace = sim.run(source, 25);
    const evidence = finishLearningCapture(id, token);
    const target = evidence.find(event => event.kind === 'gps-waypoint')?.target;
    expect(target?.x).toBeCloseTo(1, 2);
    expect(target?.y).toBeCloseTo(2, 2);
    expect(target?.z).toBeCloseTo(1, 2);
    const arrival = evidence.find(event => event.kind === 'print' && event.text?.startsWith('Положение: '));
    const position = arrival?.text?.slice('Положение: '.length).split(' ').map(Number) ?? [];
    expect(position).toHaveLength(3);
    expect(Math.hypot(position[0] - 1, position[1] - 2, position[2] - 1)).toBeLessThan(.18);
    expect(evidence).toContainEqual(expect.objectContaining({ kind: 'print', text: 'Посадка завершена' }));
    expect(trace.filter(event => event.what.startsWith('fsm')).map(event => event.what)).toEqual([
        'fsm PREFLIGHT', 'fsm TAKEOFF_PROCESS', 'fsm FLYING_MOVING', 'fsm FLYING_HOVER', 'fsm LANDING_PROCESS', 'fsm IDLE'
    ]);
}, 120_000);

test.each([
    ['барометр', 2, barometerLuaExample],
    ['ГНСС', 0, gnssLuaExample]
] as const)('пример «%s» из уведомления поднимается выше 4 м и возвращается на площадку', (_name, nav, source) => {
    syncAutopilotRuntimeFromValues({ Flight_com_navSystem: nav });
    let peak = 0;
    const trace = sim.run(source, 50, {
        onStep(_time, { drone }) { peak = Math.max(peak, drone.pos.z); }
    });
    expect(peak).toBeGreaterThan(5.8);
    expect(trace.map(event => event.what)).toEqual(expect.arrayContaining(['fsm FLYING_MOVING', 'fsm LANDING_PROCESS', 'fsm IDLE']));
    expect(trace.some(event => event.what.startsWith('stopped'))).toBe(false);
}, 120_000);

function runRoute(profile: Record<string, number>, z = 100, seconds = 290) {
    const lua = `
        Timer.callLater(0.5, function() ap.push(Ev.MCE_PREFLIGHT) end)
        local leds = Ledbar.new(4)
        local pointsReached = 0
        function callback(event)
            if event == Ev.ENGINES_STARTED then
                ap.push(Ev.MCE_TAKEOFF)
            elseif event == Ev.TAKEOFF_COMPLETE then
                Sensors.altitude()
                Sensors.altitude()
                ap.goToLocalPoint(0, 0, ${z})
            elseif event == Ev.POINT_REACHED then
                pointsReached = pointsReached + 1
                if pointsReached == 1 then
                    leds:set(0, 1, 0, 0)
                    ap.goToLocalPoint(0, 8, ${z})
                elseif pointsReached == 2 then
                    leds:set(0, 0, 1, 0)
                else
                    error("unexpected extra POINT_REACHED")
                end
            end
        end
    `;
    syncAutopilotRuntimeFromValues(profile);
    let liftoffZ: number | null | undefined;
    let final = { x: 0, y: 0, z: 0 };
    let target = { ...final };
    let maxZ = 0;
    let status = '';
    let lastFailure: string | null = null;
    const trace = sim.run(lua, seconds, {
        onStep(time, { drone }) {
            if (time === 0) {
                // The built-in S pad sits at the map origin, slightly above the ground.
                drone.pos = { x: 0, y: 0, z: 0.3 };
                drone.target_pos = { ...drone.pos };
            }
            liftoffZ = drone.liftoffZ;
            final = { ...drone.pos };
            target = { ...drone.target_pos };
            maxZ = Math.max(maxZ, final.z);
            status = drone.status;
            lastFailure = drone.luaDiagnostics.lastFailureReason;
        }
    });
    return { trace, liftoffZ, final, target, maxZ, status, lastFailure };
}

test('the default profile reaches both local points at 100 m from the Kudrovo start pad', () => {
    const defaults = getAutopilotSettingsState().values;
    syncAutopilotRuntimeFromValues({});
    expect(getAutopilotRuntimeConfig().mission.maxAltitude).toBe(defaults.Flight_com_maxAltitude);
    const { trace, liftoffZ, final, target, status, lastFailure } = runRoute(defaults);

    expect(liftoffZ).toBeCloseTo(0.025, 3);
    expect(target).toEqual({ x: 0, y: 8, z: 100 });
    expect(status).toBe('FLYING_HOVER');
    expect(lastFailure).toBeNull();
    expect(trace.some(event => event.what.startsWith('stopped'))).toBe(false);
    expect(trace.map(event => event.what).filter(event => event.startsWith('led 0 '))).toEqual([
        'led 0 255,0,0',
        'led 0 0,255,0'
    ]);
    expect(final.y).toBeCloseTo(8, 1);
    expect(final.z).toBeCloseTo(100, 1);
}, 120_000);

test('route climb speed changes the arrival time at 100 m after the same automatic takeoff', () => {
    const defaults = getAutopilotSettingsState().values;
    function arrivalTimes(vUp: number, seconds: number) {
        const { trace } = runRoute({ ...defaults, Copter_pos_vUp: vUp }, 100, seconds);
        const command = trace.find(event => event.what === 'goto 0,0,100');
        const reached = trace.find(event => event.what === 'led 0 255,0,0');
        if (!command || !reached) throw new Error(`The point at 100 m was not reached with vUp=${vUp}`);
        return { takeoff: command.t, climb: reached.t - command.t };
    }

    const slow = arrivalTimes(1, 115);
    const fast = arrivalTimes(2, 65);
    expect(fast.takeoff).toBeCloseTo(slow.takeoff, 2);
    expect(slow.climb).toBeGreaterThan(99);
    expect(slow.climb).toBeLessThan(110);
    expect(fast.climb).toBeGreaterThan(49);
    expect(fast.climb).toBeLessThan(60);
}, 120_000);

test('a cold start reaches the geographic Lua waypoint at nonzero XY and 100 m', () => {
    syncAutopilotRuntimeFromValues({ ...getAutopilotSettingsState().values, Flight_com_navSystem: 0 });
    const lua = `
        local leds = Ledbar.new(4)
        local reached = false
        ap.push(Ev.MCE_PREFLIGHT)

        function callback(event)
            if event == Ev.ENGINES_STARTED then
                ap.push(Ev.MCE_TAKEOFF)
            elseif event == Ev.TAKEOFF_COMPLETE then
                ap.goToPoint(599022736, 305012524, 100)
            elseif event == Ev.POINT_REACHED then
                if reached then error("unexpected extra POINT_REACHED") end
                reached = true
                leds:set(0, 0, 1, 0)
            end
        end
    `;
    let flight: ReturnType<typeof observe> | undefined;
    function observe(drone: DroneState) {
        return { liftoffZ: drone.liftoffZ, target: { ...drone.target_pos }, position: { ...drone.pos }, status: drone.status };
    }
    const trace = sim.run(lua, 260, {
        onStep(_time, { drone }) {
            flight = observe(drone);
        }
    });

    expect(trace.map(event => event.what)).toContain('led 0 0,255,0');
    expect(trace.some(event => event.what.startsWith('stopped'))).toBe(false);
    expect(flight).toMatchObject({
        liftoffZ: 0,
        target: { z: 100 },
        status: 'FLYING_HOVER'
    });
    expect(flight?.target.x).toBeCloseTo(1, 2);
    expect(flight?.target.y).toBeCloseTo(8, 2);
    expect(flight?.position.x).toBeCloseTo(1, 1);
    expect(flight?.position.y).toBeCloseTo(8, 1);
    expect(flight?.position.z).toBeCloseTo(100, 1);
}, 120_000);

test('the former 50 m ceiling rejects the Lua waypoint on the same map', () => {
    const { trace, maxZ, target } = runRoute({ Flight_com_maxAltitude: 50 }, 100, 10);

    expect(trace.map(event => event.what)).toContain('goto 0,0,100');
    expect(trace.map(event => event.what)).toContain('fsm FLYING_HOVER');
    expect(trace.map(event => event.what)).not.toContain('fsm FLYING_MOVING');
    expect(trace.map(event => event.what)).not.toContain('led 0 255,0,0');
    expect(target.z).toBeLessThan(1);
    expect(maxZ).toBeLessThan(1);
}, 120_000);

test('the explicit ceiling is above the launch pad while the Lua target uses scene coordinates', () => {
    const allowed = runRoute({ Flight_com_maxAltitude: 100 }, 100.02, 10);
    const rejected = runRoute({ Flight_com_maxAltitude: 100 }, 100.03, 10);

    expect(allowed.liftoffZ).toBeCloseTo(0.025, 3);
    expect(allowed.trace.map(event => event.what)).toContain('fsm FLYING_MOVING');
    expect(allowed.target.z).toBe(100.02);
    expect(rejected.trace.map(event => event.what)).not.toContain('fsm FLYING_MOVING');
    expect(rejected.target.z).toBeLessThan(1);
}, 120_000);
