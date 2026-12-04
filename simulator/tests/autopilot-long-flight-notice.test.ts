import { jest } from '@jest/globals';
import { setupLuaSim } from './helpers/lua-sim-harness.js';
import { onMissionNotices, type LongFlightNotice } from '../public/modules/core/mission-notices.js';

const sim = await setupLuaSim();
const { createDroneState } = await import('../public/modules/core/state.js');
const { applyGoToLocalPointRequest, beginEventCallbackPhase, setDroneFsmState, withCommandSource } = await import('../public/modules/autopilot/fsm.js');
const { setDroneAutopilotParameter, syncAutopilotRuntimeFromValues } = await import('../public/modules/autopilot/params-runtime.js');
const { beginScriptRun, finishScriptRun } = await import('../public/modules/core/script-runs.js');
const { loadAutopilotTemplateFromText } = await import('../public/modules/ui/settings/autopilot-params-model.js');
const received: LongFlightNotice[] = [];
let sequence = 0;
const hoveringAt = (height: number) => {
    const drone = createDroneState(`long-leg-${++sequence}`, 'Пионер', 0, 0, height);
    setDroneFsmState(drone, 'FLYING_HOVER');
    return drone;
};
beforeEach(() => {
    received.length = 0;
    syncAutopilotRuntimeFromValues({});
    onMissionNotices({
        scriptFailure: jest.fn(), missionGamepadOverride: jest.fn(), missingCallbackMission: jest.fn(),
        earlyRoute: jest.fn(), simultaneousCommands: jest.fn(), genericNotice: jest.fn(),
        longFlight: (notice) => received.push(notice)
    });
});

test('100 m Lua waypoint warns about the active climb speed once and the mission continues moving', () => {
    let lastAltitude = 0;
    sim.run(`
        function callback(event)
            if event == Ev.ENGINES_STARTED then ap.push(Ev.MCE_TAKEOFF) end
            if event == Ev.TAKEOFF_COMPLETE then
                Sensors.altitude()
                ap.goToLocalPoint(0, 0, 100)
            end
        end
        Timer.callLater(5, function() ap.goToLocalPoint(0, 0, 100) end)
        ap.push(Ev.MCE_PREFLIGHT)
    `, 15, { onStep(_time, { drone }) { lastAltitude = drone.pos.z; } });
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({ speedParameter: 'Copter_pos_vUp' });
    expect(received[0].seconds).toBeCloseTo(199.2, 0);
    expect(lastAltitude).toBeGreaterThan(5);
});

test('a diagonal leg uses concurrent axis limits and the recipient’s active profile', () => {
    const drone = hoveringAt(80);
    const neighbor = hoveringAt(80);
    setDroneAutopilotParameter(drone.id, 'Copter_pos_vDown', 0.2);
    setDroneAutopilotParameter(neighbor.id, 'Copter_pos_vMax', 3);
    const target = { x: 40, y: 30, z: 50 };
    expect(applyGoToLocalPointRequest(drone, target)).toBe(true);
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({ seconds: 150, speedParameter: 'Copter_pos_vDown', droneName: 'Пионер' });
    expect(received[0].distance).toBeCloseTo(Math.hypot(50, 30));
    expect(applyGoToLocalPointRequest(neighbor, target)).toBe(true);
    expect(received).toHaveLength(1);
});

test('a profile loaded during startup affects a later run and its waypoint estimate together', () => {
    const drone = hoveringAt(1);
    const target = { x: 44, y: 0, z: 1 };
    syncAutopilotRuntimeFromValues({ Copter_pos_vMax: 1.2 });
    const starting = beginScriptRun(drone, 'python');
    loadAutopilotTemplateFromText('Copter_pos_vMax=0.25', 'late.properties');
    expect(withCommandSource(drone, 'python', () => applyGoToLocalPointRequest(drone, target))).toBe(true);
    expect(received).toHaveLength(0);
    finishScriptRun(drone, 'python', 'ОСТАНОВЛЕН', starting);
    const next = beginScriptRun(drone, 'python');
    beginEventCallbackPhase(drone);
    expect(withCommandSource(drone, 'python', () => applyGoToLocalPointRequest(drone, target))).toBe(true);
    expect(received[0]).toMatchObject({ seconds: 176, speedParameter: 'Copter_pos_vMax' });
    finishScriptRun(drone, 'python', 'ОСТАНОВЛЕН', next);
});

test('accepted segments at two minutes warn, while rejected commands and short timed legs stay quiet', () => {
    const drone = hoveringAt(1);
    expect(applyGoToLocalPointRequest(drone, { x: 0, y: 0, z: 150 })).toBe(false);
    expect(applyGoToLocalPointRequest(drone, { x: 48, y: 0, z: 1 }, { duration: 12 })).toBe(true);
    expect(drone.timedGoTo?.duration).toBe(12);
    expect(received).toHaveLength(0);
    beginEventCallbackPhase(drone);
    expect(applyGoToLocalPointRequest(drone, { x: 48, y: 0, z: 1 })).toBe(true);
    expect(drone.timedGoTo).toBeNull();
    expect(received[0]).toMatchObject({ seconds: 120, speedParameter: 'Copter_pos_vMax' });
});

test('queued timed waypoint reports its explicit duration only once', () => {
    const drone = hoveringAt(1);
    setDroneFsmState(drone, 'TAKEOFF_PROCESS');
    drone.target_alt = 2;
    expect(withCommandSource(drone, 'python', () => applyGoToLocalPointRequest(drone, { x: 5, y: 0, z: 2 }, { duration: 180 }))).toBe(true);
    expect(received[0]).toMatchObject({ seconds: 180, commandSeconds: 180, distance: 5 });
    expect(drone.pendingLocalPoint).toBe(true);
});
