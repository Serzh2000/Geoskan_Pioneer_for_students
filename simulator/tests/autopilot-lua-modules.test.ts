import { setupLuaSim } from './helpers/lua-sim-harness.js';
import { syncAutopilotRuntimeFromValues } from '../public/modules/autopilot/params-runtime.js';

const mission = `
    function callback(event)
        if event == Ev.ENGINES_STARTED then ap.push(Ev.MCE_TAKEOFF) end
        if event == Ev.TAKEOFF_COMPLETE then ap.goToLocalPoint(1, 0, 0.4) end
    end
    %INIT%
    ap.push(Ev.MCE_PREFLIGHT)
`;

afterEach(() => syncAutopilotRuntimeFromValues({}));

test.each([
    ['Lua_mathModule', 'assert(math.abs(-1) == 1)'],
    ['Lua_stringModule', 'assert(string.sub("flight", 1, 1) == "f")'],
    ['Lua_tableModule', 'assert(table.concat({"x","y"}) == "xy")'],
    ['Lua_gpio', 'local magnet = Gpio.new(Gpio.C, 15, Gpio.OUTPUT); magnet:set()'],
    ['Lua_uart', 'local port = Uart.new(1, 9600); assert(port:bytesToRead() == 0)'],
    ['Lua_spi', 'local port = Spi.new(1); port:write("A")']
])('%s controls whether the flight program can initialize its requested module', async (key, init) => {
    const sim = await setupLuaSim();
    const script = mission.replace('%INIT%', init);
    syncAutopilotRuntimeFromValues({ [key]: 1 });
    const enabled = sim.run(script, 9);
    expect(enabled.map(e => e.what)).toContain('fsm FLYING_MOVING');
    if (key === 'Lua_gpio') expect(enabled.map(e => e.what)).toContain('cargo grab');
    syncAutopilotRuntimeFromValues({ [key]: 0 });
    const disabled = sim.run(script, 9);
    expect(disabled.some(e => e.what.startsWith('stopped'))).toBe(true);
    expect(disabled.map(e => e.what)).not.toContain('fsm TAKEOFF_PROCESS');
    // Physics and the bootstrap's timers and diagnostics still run without the user's optional library.
    expect(sim.run(mission.replace('%INIT%', ''), 9).map(e => e.what)).toContain('fsm FLYING_MOVING');
});

test('Modules_lua enables launch of the same Lua mission', async () => {
    const sim = await setupLuaSim();
    const script = mission.replace('%INIT%', '');
    syncAutopilotRuntimeFromValues({ Modules_lua: 0 });
    expect(() => sim.run(script, 8)).toThrow(/Modules_lua=0/);
    syncAutopilotRuntimeFromValues({ Modules_lua: 1 });
    expect(sim.run(script, 9).map(e => e.what)).toContain('fsm FLYING_MOVING');
});
