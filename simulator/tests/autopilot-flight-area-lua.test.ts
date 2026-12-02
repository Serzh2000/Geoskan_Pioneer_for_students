import { syncAutopilotRuntimeFromValues } from '../public/modules/autopilot/params-runtime.js';
import { setupLuaSim } from './helpers/lua-sim-harness.js';

const activeRoute = `
    local leds = Ledbar.new(4)
    ap.push(Ev.MCE_PREFLIGHT)

    function callback(event)
        if event == Ev.ENGINES_STARTED then ap.push(Ev.MCE_TAKEOFF) end
        if event == Ev.TAKEOFF_COMPLETE then ap.goToLocalPoint(8, 0, 1.3, 12) end
        if event == Ev.POINT_REACHED then leds:set(0, 0, 1, 0) end
    end
`;

afterEach(() => syncAutopilotRuntimeFromValues({}));

test('shrinking the area cancels an outward timed route and allows the next Lua waypoint inward', async () => {
    const sim = await setupLuaSim();
    syncAutopilotRuntimeFromValues({ Flight_com_flyAreaSize: 15 });
    const lua = activeRoute + 'Timer.callLater(12, function() ap.goToLocalPoint(0, 0, 1.3) end)';
    let reductionX: number | undefined;
    let holdX: number | undefined;
    let cancelled = false;
    const trace = sim.run(lua, 25, {
        onStep(time, { drone }) {
            if (reductionX === undefined && drone.pos.x > 2) {
                reductionX = drone.pos.x;
                syncAutopilotRuntimeFromValues({ Flight_com_flyAreaSize: 0.6 });
            } else if (reductionX !== undefined && time < 12 && drone.fsmState === 'FLYING_HOVER') {
                cancelled ||= !drone.timedGoTo && !drone.pointReachedFlag;
                holdX = drone.pos.x;
            }
        }
    });

    expect(reductionX).toBeGreaterThan(2);
    expect(cancelled).toBe(true);
    expect(holdX).toBeCloseTo(reductionX!, 5);
    const arrivals = trace.filter(event => event.what === 'led 0 0,255,0');
    expect(arrivals).toHaveLength(1);
    expect(arrivals[0].t).toBeGreaterThan(12);
});

test('shrinking the area during takeoff removes the queued timed Lua waypoint without an arrival', async () => {
    const sim = await setupLuaSim();
    syncAutopilotRuntimeFromValues({ Flight_com_flyAreaSize: 15 });
    const lua = `
        local leds = Ledbar.new(4)
        ap.push(Ev.MCE_PREFLIGHT)
        Timer.callLater(0.5, function() ap.goToLocalPoint(8, 0, 1.3, 12) end)

        function callback(event)
            if event == Ev.ENGINES_STARTED then ap.push(Ev.MCE_TAKEOFF) end
            if event == Ev.POINT_REACHED then leds:set(0, 0, 1, 0) end
        end
    `;
    let queued = false;
    let cleared = false;
    const trace = sim.run(lua, 8, {
        onStep(_time, { drone }) {
            if (!queued && drone.fsmState === 'TAKEOFF_PROCESS' && drone.pendingLocalPoint && drone.timedGoTo) {
                queued = true;
                syncAutopilotRuntimeFromValues({ Flight_com_flyAreaSize: 2 });
            } else if (queued) {
                cleared ||= !drone.pendingLocalPoint && !drone.pendingLocalPointTarget && !drone.timedGoTo;
            }
        }
    });

    expect(queued).toBe(true);
    expect(cleared).toBe(true);
    const events = trace.map(event => event.what);
    expect(events).toContain('fsm FLYING_HOVER');
    expect(events).not.toContain('fsm FLYING_MOVING');
    expect(events).not.toContain('led 0 0,255,0');
});

test('low measured voltage can start an emergency landing outside a newly reduced flight area', async () => {
    const sim = await setupLuaSim();
    syncAutopilotRuntimeFromValues({ Flight_com_flyAreaSize: 15 });
    let reductionX: number | undefined;
    let landingSample: { x: number; terminalVoltage: number; measuredVoltage: number } | undefined;
    const trace = sim.run(activeRoute, 25, {
        onStep(_time, { drone }) {
            if (reductionX === undefined && drone.pos.x > 2) {
                reductionX = drone.pos.x;
                syncAutopilotRuntimeFromValues({
                    Flight_com_flyAreaSize: 0.6,
                    Power_voltageRatio: 5,
                    Power_voltageFilter: 1
                });
            }
            if (drone.fsmState === 'LANDING_PROCESS') {
                landingSample ??= { x: drone.pos.x, terminalVoltage: drone.batteryTerminalVoltage, measuredVoltage: drone.batteryVoltage };
            }
        }
    });

    expect(reductionX).toBeGreaterThan(2);
    expect(landingSample?.x).toBeCloseTo(reductionX!, 5);
    expect(landingSample?.terminalVoltage).toBeGreaterThan(7.5);
    expect(landingSample?.measuredVoltage).toBeLessThan(6.8);
    const events = trace.map(event => event.what);
    expect(events).toContain('fsm IDLE');
    expect(events).not.toContain('led 0 0,255,0');
});
