import { jest } from '@jest/globals';
import { setupLuaSim } from './helpers/lua-sim-harness.js';

jest.unstable_mockModule('../public/modules/shared/logging/logger.js', () => ({ log: () => {}, logError: () => {} }));
function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
    return { promise, resolve, reject };
}
const backend = { runPython: jest.fn((_code: string) => '{"ok":true}'), runPythonAsync: jest.fn(() => hostResult.promise) };
let hostResult = deferred<void>();
let pyodideLoad: Promise<typeof backend> = Promise.resolve(backend);
jest.unstable_mockModule('../public/modules/python/pyodide-loader.js', () => ({
    ensurePyodide: () => pyodideLoad
}));
jest.unstable_mockModule('../public/modules/python/prepare-program.js', () => ({ prepareBrowserPythonProgram: async () => {} }));
const bridgeWindow = { addEventListener: () => {} };
Object.assign(globalThis, { window: bridgeWindow });
await setupLuaSim();

const { createDroneState, drones, ensureDronePythonConnectionSettings, resetState, removeDroneState, simSettings } = await import('../public/modules/core/state.js');
const { enterPreflight } = await import('../public/modules/autopilot/fsm.js');
const { getAutopilotRuntimeConfig, syncAutopilotRuntimeFromValues } = await import('../public/modules/autopilot/params-runtime.js');
const { importAutopilotProperties } = await import('../public/modules/ui/settings/autopilot-params-model.js');
const { updatePhysics } = await import('../public/modules/physics/index.js');
const { installJsRuntimeAPI } = await import('../public/modules/python/pioneer-js-bridge.js');
const { runLuaScript, stopLuaScript, updateTimers } = await import('../public/modules/lua/runtime.js');
const { disposePythonRunState, runPythonScript, stopPythonScript } = await import('../public/modules/python/runtime.js');
const { cancelledRuns } = await import('../public/modules/python/runtime-shared.js');
installJsRuntimeAPI();

const api = bridgeWindow as unknown as {
    pioneer_lua_script_upload(id: string, code: string): boolean;
    pioneer_lua_script_control(id: string, command: string): boolean;
    pioneer_reboot_board(id: string): boolean;
};
const onboard = 'local leds = Ledbar.new(4) leds:set(0, 1, 0, 0)';
const draft = 'local leds = Ledbar.new(4) leds:set(0, 0, 1, 0)';
const step = (ms: number) => updatePhysics(ms / 1000);
const makeDrone = () => createDroneState('test-boot', 'Boot test');

beforeEach(() => {
    for (const id of Object.keys(drones)) {
        stopLuaScript(id);
        disposePythonRunState(id);
        removeDroneState(id);
    }
    simSettings.gamepadConnected = false;
    syncAutopilotRuntimeFromValues({});
    hostResult = deferred<void>();
    pyodideLoad = Promise.resolve(backend);
    backend.runPythonAsync.mockClear();
    backend.runPython.mockClear();
});

test.each([50, 120])('Lua_scriptDelayMs=%i starts an uploaded Lua program at the corresponding virtual boot time', (delay) => {
    const drone = makeDrone();
    drone.script = draft;
    syncAutopilotRuntimeFromValues({ Lua_scriptDelayMs: delay });
    expect(api.pioneer_lua_script_upload(drone.id, onboard)).toBe(true);
    expect(drone.script).toBe(draft);
    step(500);
    expect(drone.leds[0].r).toBe(0);
    expect(api.pioneer_reboot_board(drone.id)).toBe(true);
    step(delay - 1);
    expect(drone.leds[0].r).toBe(0);
    step(1);
    expect(drone.leds[0]).toMatchObject({ r: 255, g: 0 });
});

test.each([
    ['default zero delay', {}, true],
    ['disabled Lua module', { Lua_scriptDelayMs: 100, Modules_lua: 0 }, true],
    ['only an editor draft', { Lua_scriptDelayMs: 100 }, false]
] as const)('a reboot does not run %s', (_, config, upload) => {
    const drone = makeDrone();
    drone.script = draft;
    syncAutopilotRuntimeFromValues(config);
    if (upload) expect(api.pioneer_lua_script_upload(drone.id, onboard)).toBe(true);
    expect(api.pioneer_reboot_board(drone.id)).toBe(true);
    step(250);
    expect(drone.luaState).toBeNull();
    expect(drone.leds[0]).toMatchObject({ r: 0, g: 0 });
});

test('a second reboot restarts the delay, preserving charge and the active Python clock', async () => {
    const drone = makeDrone();
    syncAutopilotRuntimeFromValues({ Lua_scriptDelayMs: 100 });
    api.pioneer_lua_script_upload(drone.id, onboard);
    expect(await runPythonScript(drone.id, 'print(1)')).toBe(true);
    drone.current_time = 17;
    drone.batteryChargeMah = 941;
    drone.batteryCurrent = 2.4;
    expect(enterPreflight(drone)).toBe(true);
    expect(api.pioneer_reboot_board(drone.id)).toBe(true);
    expect(drone.running).toBe(true);
    expect(drone.current_time).toBe(17);
    expect(drone.fsmState).toBe('IDLE');
    expect(drone.batteryChargeMah).toBe(941);
    expect(drone.batteryCurrent).toBe(2.4);
    step(80);
    expect(api.pioneer_reboot_board(drone.id)).toBe(true);
    step(30);
    expect(drone.leds[0].r).toBe(0);
    step(70);
    expect(drone.leds[0].r).toBe(255);
    expect(drone.current_time).toBeGreaterThan(17);
    hostResult.resolve(undefined);
    await hostResult.promise;
    expect(drone.running).toBe(true);
    expect(drone.status).toBe('РАБОТАЕТ');
});

test('Lua attaching to a rebooted Python host inherits its panel snapshot', async () => {
    const drone = makeDrone();
    expect(importAutopilotProperties('Copter_pos_vMax=0.3\nLua_scriptDelayMs=100', 'before.properties', 'QA').ok).toBe(true);
    await runPythonScript(drone.id, 'print(1)');
    expect(importAutopilotProperties('Copter_pos_vMax=1.2\nLua_scriptDelayMs=0', 'after.properties', 'QA').ok).toBe(true);
    api.pioneer_lua_script_upload(drone.id, onboard);
    expect(api.pioneer_reboot_board(drone.id)).toBe(true);
    step(100);
    expect(drone.leds[0].r).toBe(255);
    expect(getAutopilotRuntimeConfig(drone.id).mission.vMax).toBe(0.3);
    stopPythonScript(drone.id);
    expect(getAutopilotRuntimeConfig(drone.id).mission.vMax).toBe(0.3);
    stopLuaScript(drone.id);
    expect(getAutopilotRuntimeConfig(drone.id).mission.vMax).toBe(1.2);
    hostResult.resolve(undefined);
    await hostResult.promise;
});

test('rebooting a Lua-only board stops it until an uploaded program actually boots', () => {
    const drone = makeDrone();
    runLuaScript(drone.id, onboard);
    expect(drone.running).toBe(true);
    expect(api.pioneer_reboot_board(drone.id)).toBe(true);
    expect(drone.running).toBe(false);
    expect(drone.luaState).toBeNull();
    expect(drone.status).not.toBe('РАБОТАЕТ');
});

test('uploading a newer program during boot runs the program actually installed at startup', () => {
    const drone = makeDrone();
    syncAutopilotRuntimeFromValues({ Lua_scriptDelayMs: 100 });
    api.pioneer_lua_script_upload(drone.id, onboard);
    expect(api.pioneer_reboot_board(drone.id)).toBe(true);
    step(50);
    api.pioneer_lua_script_upload(drone.id, draft);
    step(50);
    expect(drone.leds[0]).toMatchObject({ r: 0, g: 255 });
});

test.each(['python', 'lua'] as const)('stopping %s preserves the other runtime on the same drone', async (language) => {
    const drone = makeDrone();
    await runPythonScript(drone.id, 'print(1)');
    api.pioneer_lua_script_upload(drone.id, 'local leds = Ledbar.new(4) Timer.callLater(0.1, function() leds:set(0, 1, 0, 0) end)');
    expect(api.pioneer_lua_script_control(drone.id, 'start')).toBe(true);
    if (language === 'python') stopPythonScript(drone.id);
    else expect(api.pioneer_lua_script_control(drone.id, 'stop')).toBe(true);
    expect(drone.running).toBe(true);
    expect(drone.status).toBe('РАБОТАЕТ');
    step(100);
    updateTimers();
    expect(drone.leds[0].r).toBe(language === 'python' ? 255 : 0);
    hostResult.resolve(undefined);
    await hostResult.promise;
    expect(drone.running).toBe(language === 'python');
});

test('an onboard Lua error leaves the active host Python lifecycle intact', async () => {
    const drone = makeDrone();
    await runPythonScript(drone.id, 'print(1)');
    syncAutopilotRuntimeFromValues({ Lua_scriptDelayMs: 100 });
    api.pioneer_lua_script_upload(drone.id, 'error("bad Lua")');
    expect(api.pioneer_reboot_board(drone.id)).toBe(true);
    step(100);
    expect(drone.running).toBe(true);
    expect(drone.status).toBe('РАБОТАЕТ');
    hostResult.resolve(undefined);
    await hostResult.promise;
    expect(drone.running).toBe(false);
    expect(drone.status).toBe('ЗАВЕРШЕН');
});

test.each(['stop', 'replace'] as const)('%s invalidates a Python run still initializing Pyodide', async (action) => {
    const drone = makeDrone();
    const loading = deferred<typeof backend>();
    pyodideLoad = loading.promise;
    const starting = runPythonScript(drone.id, 'print(1)');
    if (action === 'stop') stopPythonScript(drone.id);
    else {
        removeDroneState(drone.id);
        makeDrone();
    }
    loading.resolve(backend);
    expect(await starting).toBe(false);
    expect(backend.runPythonAsync).not.toHaveBeenCalled();
    expect(drones[drone.id].running).toBe(false);
});

test('a replaced drone cannot receive a late error from its previous Python program', async () => {
    const previous = makeDrone();
    await runPythonScript(previous.id, 'print(1)');
    removeDroneState(previous.id);
    const replacement = makeDrone();
    runLuaScript(replacement.id, onboard);
    hostResult.reject(new Error('late error from old drone'));
    await hostResult.promise.catch(() => undefined);
    expect(replacement.running).toBe(true);
    expect(replacement.status).toBe('РАБОТАЕТ');
    expect(replacement.leds[0].r).toBe(255);
});

test('restarting Python waits for the cancelled program to leave before activating its replacement', async () => {
    const drone = makeDrone();
    const key = 'Copter_pos_vMax';
    importAutopilotProperties(`${key}=0.3`, 'slow.properties', 'QA');
    expect(await runPythonScript(drone.id, 'print(1)')).toBe(true);
    const firstRun = hostResult;
    const neighbor = createDroneState('second-python-program', 'Second Python');
    hostResult = deferred<void>();
    expect(await runPythonScript(neighbor.id, 'print(3)')).toBe(true);
    const neighborRun = hostResult;
    importAutopilotProperties(`${key}=1.2`, 'faster.properties', 'QA');
    expect(getAutopilotRuntimeConfig(drone.id).mission.vMax).toBe(0.3);
    const replacement = runPythonScript(drone.id, 'print(2)');
    await Promise.resolve();
    expect(backend.runPython.mock.calls.at(-1)?.[0]).toMatch(/__sim_main_task_\d+\.cancel\(\)/);
    expect(cancelledRuns[drone.id]).toBe(true);
    expect(backend.runPythonAsync).toHaveBeenCalledTimes(2);
    expect(getAutopilotRuntimeConfig(drone.id).mission.vMax).toBe(1.2);
    expect(getAutopilotRuntimeConfig(neighbor.id).mission.vMax).toBe(0.3);
    hostResult = deferred<void>();
    firstRun.resolve(undefined);
    expect(await replacement).toBe(true);
    expect(cancelledRuns[drone.id]).toBe(false);
    expect(backend.runPythonAsync).toHaveBeenCalledTimes(3);
    expect(drone.running).toBe(true);
    expect(neighbor.running).toBe(true);
    hostResult.resolve(undefined);
    neighborRun.resolve(undefined);
    await hostResult.promise;
});

test('legacy Python connection settings run and stop in the browser', async () => {
    const drone = makeDrone();
    const connection = ensureDronePythonConnectionSettings(drone.id);
    Object.assign(connection, JSON.parse('{"executionTarget":"local","pythonExecutable":"python","mavlinkPort":8010}'));
    const http = jest.spyOn(globalThis, 'fetch');
    try {
        expect(await runPythonScript(drone.id, 'print(1)')).toBe(true);
        expect(backend.runPythonAsync).toHaveBeenCalledTimes(1);
        stopPythonScript(drone.id);
        expect(http).not.toHaveBeenCalled();
        expect(connection.mavlinkPort).toBe(8010);
        hostResult.resolve(undefined);
    } finally {
        http.mockRestore();
    }
});

test.each(['stop', 'reset', 'remove', 'switch off Lua'] as const)('%s cancels a pending board boot', (action) => {
    const drone = makeDrone();
    syncAutopilotRuntimeFromValues({ Lua_scriptDelayMs: 100 });
    api.pioneer_lua_script_upload(drone.id, onboard);
    expect(api.pioneer_reboot_board(drone.id)).toBe(true);
    step(50);
    if (action === 'stop') expect(api.pioneer_lua_script_control(drone.id, 'Stop')).toBe(true);
    if (action === 'reset') resetState(drone.id);
    if (action === 'remove') {
        removeDroneState(drone.id);
        makeDrone();
    }
    if (action === 'switch off Lua') syncAutopilotRuntimeFromValues({ Lua_scriptDelayMs: 100, Modules_lua: 0 });
    step(150);
    expect(drones[drone.id].luaState).toBeNull();
    expect(drones[drone.id].leds[0].r).toBe(0);
});

test('starting in the editor is immediate and overrides a pending onboard start', () => {
    const drone = makeDrone();
    syncAutopilotRuntimeFromValues({ Lua_scriptDelayMs: 100 });
    api.pioneer_lua_script_upload(drone.id, onboard);
    expect(api.pioneer_reboot_board(drone.id)).toBe(true);
    drone.running = true;
    runLuaScript(drone.id, draft);
    expect(drone.leds[0]).toMatchObject({ r: 0, g: 255 });
    step(150);
    expect(drone.leds[0]).toMatchObject({ r: 0, g: 255 });
});

test('Mini 2 rejects the Lua upload, Lua start and board reboot commands', () => {
    const drone = createDroneState('test-mini2', 'Mini 2', 0, 0, 0, 'pioneer-mini2');
    expect(api.pioneer_lua_script_upload(drone.id, onboard)).toBe(false);
    expect(api.pioneer_lua_script_control(drone.id, 'Start')).toBe(false);
    expect(api.pioneer_reboot_board(drone.id)).toBe(false);
});
