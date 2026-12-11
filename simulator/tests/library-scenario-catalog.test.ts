import { jest } from '@jest/globals';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { UICallbacks } from '../public/modules/ui/index.js';
import type { DroneModelId, ExamplesSet, ProgramLanguageChoice } from '../public/modules/core/drone-models.js';
import { describeExample } from '../public/modules/ui/controls/example-metadata.js';

const setCode = jest.fn();
const setBlocks = jest.fn();
const setBricks = jest.fn();
let blocks = false;
jest.unstable_mockModule('../public/modules/editor/index.js', () => ({
    setEditorValue: setCode, loadMainBlocklyJson: setBlocks, loadMainBricksProject: setBricks, isBlocklyEditorEnabled: () => blocks
}));
jest.unstable_mockModule('../public/modules/python/prepare-program.js', () => ({ prepareBrowserPythonProgram: async () => {} }));
jest.unstable_mockModule('../public/modules/environment/kudrovo/loader.js', () => ({
    prepareKudrovo: async () => {}, isKudrovoPrepared: () => true, isKudrovoSnapshot: () => true,
    beginMapSelection: () => new AbortController().signal, createPreparedKudrovo: () => undefined, createPreparedPetersburg: () => undefined, prepareCityMap: async () => {}, selectCityMap: async () => {}
}));
jest.unstable_mockModule('fengari-web', () => ({ lua: {}, lauxlib: {}, lualib: {} }));
jest.unstable_mockModule('../server/mavlink-bridge.js', () => ({ registerMavlinkBridgeRoutes() {}, stopAllMavlinkBridges() {} }));
const { openLibraryScenario } = await import('../public/modules/app/open-library-scenario.js');
const { currentDroneId, drones, setCurrentScriptLanguage } = await import('../public/modules/core/state.js');
const { capturePanelAutopilotProfile, getAutopilotRuntimeConfig, releasePanelAutopilotProfile, setLibraryExampleAutopilot,
    syncAutopilotRuntimeFromValues, setDroneAutopilotParameter, updatePanelAutopilotProfile } = await import('../public/modules/autopilot/params-runtime.js');
const { startServer } = await import('../server.js');

test('каждый опубликованный пример загружает свою сцену поверх посторонних объектов и свой код', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'pioneer-example-scenes-'));
    const oldAccounts = process.env.ACCOUNTS_FILE;
    const oldLimit = process.env.RATE_LIMIT_MAX;
    process.env.ACCOUNTS_FILE = path.join(directory, 'accounts.json');
    process.env.RATE_LIMIT_MAX = '10000';
    const server = await startServer({ port: 0, host: '127.0.0.1' });
    const oldWindow = globalThis.window;
    const realFetch = globalThis.fetch;
    const events = new EventTarget();
    const drone = drones[currentDroneId];
    const ids = new Map<string, string>();
    let next = 1;
    let selected: string | null = null;
    const callbacks = { sceneManager: {
        list: () => [...ids].map(([id, type]) => ({ id, sceneType: type, depth: 0, draggable: true })),
        add: (type: string) => { const id = String(next++); ids.set(id, type); return id; },
        remove: (id: string) => ids.delete(id), clearSelection: () => { selected = null; },
        select: (id: string) => { selected = id; return ids.has(id); }, getSelectedId: () => selected,
        setTransform: () => selected !== null, resetDroneOrigin: () => { drone.pos = { x: 0, y: 0, z: 0 }; return true; }
    } } as unknown as UICallbacks;
    try {
        globalThis.window = events as unknown as Window & typeof globalThis;
        globalThis.fetch = (input, init) => realFetch(new URL(String(input), server.url), init);
        events.addEventListener('drone-model-request', e => { drone.model = (e as CustomEvent).detail.model; });
        events.addEventListener('drone-language-request', e => {
            const choice = (e as CustomEvent).detail.choice as ProgramLanguageChoice;
            blocks = choice === 'blocks';
            if (!blocks) setCurrentScriptLanguage(choice === 'lua' ? 'lua' : 'python');
            if (choice === 'python-sdk1' || choice === 'python-sdk2') drone.pythonSdk = choice === 'python-sdk1' ? 'pioneer_sdk' : 'pioneer_sdk2';
        });
        syncAutopilotRuntimeFromValues({ Flight_com_navSystem: 2, BoardPioneer_modules_gnss: 0, Sensors_rates_gps: 0 });
        const failures: string[] = [];
        const counts = new Map<ExamplesSet, number>();
        for (const set of ['lua', 'python', 'python-sdk2', 'blocks', 'blocks-bricks'] as const) {
            const response = await fetch('/api/files?lang=' + set);
            if (!response.ok) throw new Error(set + ' HTTP ' + response.status + ' ' + (await response.text()).slice(0, 800));
            const paths = await response.json() as string[];
            if (set === 'lua' || set === 'python-sdk2') {
                const ext = set === 'lua' ? 'lua' : 'py';
                paths.push('@tutorial/gnss.' + ext, '@tutorial/barometer.' + ext);
            }
            const models: DroneModelId[] = set === 'python-sdk2' ? ['pioneer-basic', 'pioneer-mini2']
                : [set === 'blocks-bricks' ? 'pioneer-mini2' : 'pioneer-basic'];
            for (const model of models) for (const file of new Set(paths)) {
                const meta = describeExample(set, file, model);
                if (meta.models && !meta.models.includes(model)) continue;
                ids.clear();
                ids.set('unrelated', 'unrelated');
                selected = 'unrelated';
                drone.pos = { x: 30, y: 12, z: 10 };
                const apply = set === 'blocks' ? setBlocks : set === 'blocks-bricks' ? setBricks : setCode;
                apply.mockClear();
                try {
                    await openLibraryScenario(callbacks, file, set, model);
                    expect(ids.has('unrelated')).toBe(false);
                    expect(ids.size).toBeGreaterThan(0);
                    expect(apply).toHaveBeenCalledTimes(1);
                    expect(drone.pos).toEqual({ x: 0, y: 0, z: 0 });
                    const config = getAutopilotRuntimeConfig(drone.id);
                    expect(config.mission.navSystem).toBe(meta.modules.includes('gnss') ? 0 : 2);
                    if (meta.modules.includes('gnss')) {
                        expect(config.sensors.gpsRate).toBeGreaterThan(0);
                        if (model === 'pioneer-basic') expect(config.sensors.basicGnssBoard).toBe(1);
                    }
                    counts.set(set, (counts.get(set) ?? 0) + 1);
                } catch (error) {
                    failures.push([model, set, file, (error as Error).message].join(' · '));
                }
            }
        }
        expect(failures).toEqual([]);
        expect(counts.size).toBe(5);
        console.info('Проверено открытий примеров', Object.fromEntries(counts));
        // An editor error must remove only staged objects and restore the original selection.
        ids.clear();
        ids.set('unrelated', 'unrelated');
        selected = 'unrelated';
        setCode.mockImplementationOnce(() => { throw new Error('Ошибка редактора'); });
        await expect(openLibraryScenario(callbacks, '@tutorial/barometer.lua', 'lua', 'pioneer-basic')).rejects.toThrow('Ошибка редактора');
        expect([...ids.keys()]).toEqual(['unrelated']);
        expect(selected).toBe('unrelated');
        drone.running = true;
        await expect(openLibraryScenario(callbacks, '@tutorial/barometer.lua', 'lua', 'pioneer-basic')).rejects.toThrow(/Остановите полёт/);
        expect([...ids.keys()]).toEqual(['unrelated']);
    } finally {
        drone.running = false;
        globalThis.window = oldWindow;
        globalThis.fetch = realFetch;
        await server.close();
        if (oldAccounts === undefined) delete process.env.ACCOUNTS_FILE;
        else process.env.ACCOUNTS_FILE = oldAccounts;
        if (oldLimit === undefined) delete process.env.RATE_LIMIT_MAX;
        else process.env.RATE_LIMIT_MAX = oldLimit;
        rmSync(directory, { recursive: true, force: true });
    }
}, 120_000);

test('навигация примера действует у выбранного дрона, явная правка применится после остановки программы', () => {
    const id = 'scenario-profile-test';
    syncAutopilotRuntimeFromValues({ Flight_com_navSystem: 2 });
    setLibraryExampleAutopilot(id, { Flight_com_navSystem: 0, BoardPioneer_modules_gnss: 1 });
    expect(getAutopilotRuntimeConfig(id).mission.navSystem).toBe(0);
    expect(getAutopilotRuntimeConfig().mission.navSystem).toBe(2);
    capturePanelAutopilotProfile(id);
    updatePanelAutopilotProfile({ Flight_com_navSystem: 1 });
    expect(getAutopilotRuntimeConfig(id).mission.navSystem).toBe(0);
    releasePanelAutopilotProfile(id);
    expect(getAutopilotRuntimeConfig(id).mission.navSystem).toBe(1);
});

test('после примера восстанавливаются персональные настройки дрона, включая введённые через SDK', () => {
    const id = 'scenario-personal-settings';
    syncAutopilotRuntimeFromValues({ Sensors_rates_gps: 5, Flight_com_navSystem: 0 });
    setDroneAutopilotParameter(id, 'Sensors_rates_gps', 12);
    setDroneAutopilotParameter(id, 'Flight_com_navSystem', 2);
    setLibraryExampleAutopilot(id, { Sensors_rates_gps: 5, Flight_com_navSystem: 0 });
    capturePanelAutopilotProfile(id);
    expect(getAutopilotRuntimeConfig(id).mission.navSystem).toBe(0);
    expect(getAutopilotRuntimeConfig(id).sensors.gpsRate).toBe(5);
    updatePanelAutopilotProfile({ Sensors_rates_gps: 9, Flight_com_navSystem: 1 });
    setDroneAutopilotParameter(id, 'Sensors_rates_gps', 15);
    expect(getAutopilotRuntimeConfig(id).mission.navSystem).toBe(0);
    expect(getAutopilotRuntimeConfig(id).sensors.gpsRate).toBe(15);
    releasePanelAutopilotProfile(id);
    setLibraryExampleAutopilot(id, {});
    expect(getAutopilotRuntimeConfig(id).mission.navSystem).toBe(2);
    expect(getAutopilotRuntimeConfig(id).sensors.gpsRate).toBe(15);
    expect(getAutopilotRuntimeConfig().sensors.gpsRate).toBe(9);
});
