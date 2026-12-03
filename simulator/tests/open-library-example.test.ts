import { jest } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { barometerLuaExample, gnssPythonExample } from '../public/modules/docs/altitude-examples.js';
import { currentDroneId, currentScriptLanguage, drones, setCurrentScriptLanguage } from '../public/modules/core/state.js';
import { type DroneModelId, type ProgramLanguageChoice } from '../public/modules/core/drone-models.js';

const setEditorValue = jest.fn();
const prepareBrowserPythonProgram = jest.fn<(code: string) => Promise<void>>();
jest.unstable_mockModule('../public/modules/python/prepare-program.js', () => ({ prepareBrowserPythonProgram }));
const loadMainBlocklyJson = jest.fn();
const loadMainBricksProject = jest.fn();
let blocks = false;
jest.unstable_mockModule('../public/modules/editor/index.js', () => ({
    setEditorValue, loadMainBlocklyJson, loadMainBricksProject, isBlocklyEditorEnabled: () => blocks
}));
jest.unstable_mockModule('fengari-web', () => ({ lua: {}, lauxlib: {}, lualib: {} }));
const { openLibraryExample } = await import('../public/modules/app/open-library-example.js');

const originalWindow = globalThis.window;
const originalFetch = globalThis.fetch;
const fetchExample = jest.fn<typeof fetch>();
let events: EventTarget;

beforeEach(() => {
    events = new EventTarget();
    globalThis.window = events as unknown as Window & typeof globalThis;
    globalThis.fetch = fetchExample;
    const drone = drones[currentDroneId];
    drone.model = 'pioneer-basic';
    drone.pythonSdk = 'pioneer_sdk';
    drone.running = false;
    setCurrentScriptLanguage('lua');
    blocks = false;
    events.addEventListener('drone-model-request', (event) => {
        drone.model = (event as CustomEvent<{ model: DroneModelId }>).detail.model;
    });
    events.addEventListener('drone-language-request', (event) => {
        const { choice } = (event as CustomEvent<{ choice: ProgramLanguageChoice }>).detail;
        blocks = choice === 'blocks';
        if (choice !== 'blocks') setCurrentScriptLanguage(choice === 'lua' ? 'lua' : 'python');
        if (choice === 'python-sdk2') drone.pythonSdk = 'pioneer_sdk2';
        if (choice === 'python-sdk1') drone.pythonSdk = 'pioneer_sdk';
    });
    jest.clearAllMocks();
    fetchExample.mockReset();
});

afterEach(() => {
    globalThis.window = originalWindow;
    globalThis.fetch = originalFetch;
});

const response = (content: unknown) => ({ ok: true, json: async () => ({ content }) } as Response);

test('opens an attached Python program as text without fetching a library or preparing its runtime', async () => {
    const content = 'print("из переписки")';
    await openLibraryExample('program.py', 'python', 'pioneer-basic', undefined, { content });
    expect(fetchExample).not.toHaveBeenCalled();
    expect(prepareBrowserPythonProgram).not.toHaveBeenCalled();
    expect(setEditorValue).toHaveBeenCalledWith(content);
});

test('uses the exact bundled examples and skips matching switches', async () => {
    const model = jest.fn();
    const language = jest.fn();
    events.addEventListener('drone-model-request', model);
    events.addEventListener('drone-language-request', language);
    await openLibraryExample('@tutorial/barometer.lua', 'lua', 'pioneer-basic');
    expect(setEditorValue).toHaveBeenLastCalledWith(barometerLuaExample);
    expect(model).not.toHaveBeenCalled();
    expect(language).not.toHaveBeenCalled();
    await openLibraryExample('@tutorial/gnss.py', 'python-sdk2', 'pioneer-mini2');
    expect(setEditorValue).toHaveBeenLastCalledWith(gnssPythonExample);
    expect(model).toHaveBeenCalledTimes(1);
    expect(language).toHaveBeenCalledTimes(1);
    expect(fetchExample).not.toHaveBeenCalled();
});

test('switches to Python SDK1 on the current Basic model for a server file', async () => {
    const content = 'from pioneer_sdk import Pioneer';
    drones[currentDroneId].pythonSdk = 'pioneer_sdk2';
    fetchExample.mockResolvedValue(response(content));
    await openLibraryExample('lesson.py', 'python', 'pioneer-basic');
    expect(drones[currentDroneId].pythonSdk).toBe('pioneer_sdk');
    expect(setEditorValue).toHaveBeenLastCalledWith(content);
});

test('prepares the MediaPipe lesson before replacing the editor and can retry a failed download', async () => {
    const path = 'PioneerHumanTracking/human-tracking.py';
    const content = readFileSync('examples-python/' + path, 'utf8');
    fetchExample.mockResolvedValue(response(content));
    prepareBrowserPythonProgram.mockRejectedValueOnce(new Error('Не удалось подготовить MediaPipe'));
    await expect(openLibraryExample(path, 'python', 'pioneer-basic')).rejects.toThrow('MediaPipe');
    expect(setEditorValue).not.toHaveBeenCalled();
    expect(currentScriptLanguage).toBe('lua');
    await openLibraryExample(path, 'python', 'pioneer-basic');
    expect(prepareBrowserPythonProgram).toHaveBeenLastCalledWith(content);
    expect(setEditorValue).toHaveBeenLastCalledWith(content);
});

test('closing the wizard during Python preparation leaves the previous program in place', async () => {
    const abort = new AbortController();
    let started!: () => void;
    let finish!: () => void;
    const preparing = new Promise<void>(resolve => { started = resolve; });
    prepareBrowserPythonProgram.mockImplementationOnce(() => {
        started();
        return new Promise<void>(resolve => { finish = resolve; });
    });
    fetchExample.mockResolvedValue(response('import matplotlib.pyplot as plt'));
    const opening = openLibraryExample('graph.py', 'python-sdk2', 'pioneer-mini2', abort.signal);
    await preparing;
    abort.abort();
    finish();
    await expect(opening).rejects.toHaveProperty('name', 'AbortError');
    expect(drones[currentDroneId].model).toBe('pioneer-basic');
    expect(setEditorValue).not.toHaveBeenCalled();
});

test('prepares the next example during a run without switching model, language or program', async () => {
    const drone = drones[currentDroneId];
    drone.running = true;
    const activeScript = drone.script;
    const switchModel = jest.fn();
    const switchLanguage = jest.fn();
    events.addEventListener('drone-model-request', switchModel);
    events.addEventListener('drone-language-request', switchLanguage);
    fetchExample.mockResolvedValue(response('print("Следующий запуск")'));
    await openLibraryExample('lesson.lua', 'lua', 'pioneer-basic');
    expect(setEditorValue).toHaveBeenLastCalledWith('print("Следующий запуск")');
    expect(switchModel).not.toHaveBeenCalled();
    expect(switchLanguage).not.toHaveBeenCalled();
    expect(drone.running).toBe(true);
    expect(drone.script).toBe(activeScript);
});

test.each([
    ['blocks', 'pioneer-basic', 'examples-blocks/01_start/01_takeoff_land.json'],
    ['blocks-bricks', 'pioneer-mini2', '../examples/python-onboard/bricks/u01_svetodiody.xml']
] as const)('loads bundled files for the %s editor', async (set, model, fixture) => {
    const content = readFileSync(fixture, 'utf8');
    fetchExample.mockResolvedValue(response(content));
    await openLibraryExample('lesson/file', set, model);
    expect(prepareBrowserPythonProgram).not.toHaveBeenCalled();
    expect(fetchExample).toHaveBeenCalledWith(`/api/file-content?path=lesson%2Ffile&lang=${set}`, { signal: undefined });
    expect(drones[currentDroneId].model).toBe(model);
    expect(blocks).toBe(true);
    expect(set === 'blocks' ? loadMainBlocklyJson : loadMainBricksProject).toHaveBeenCalledWith(content, undefined);
});

test.each(['bricks/u06_foto_ugly.xml', '11_camera/06_servo_image_pair.xml'])(
    'prepares the generated camera program before opening the Bricks library project %s', async path => {
        const content = readFileSync('examples-blocks-mini2/' + path, 'utf8');
        fetchExample.mockResolvedValue(response(content));
        await openLibraryExample(path, 'blocks-bricks', 'pioneer-mini2');
        expect(prepareBrowserPythonProgram).toHaveBeenCalledWith(expect.stringContaining('cv2.imwrite('));
        expect(loadMainBricksProject).toHaveBeenCalledWith(content, undefined);
    });

test('opens a Bricks camera attachment without inspecting or running its generated Python', async () => {
    const content = readFileSync('examples-blocks-mini2/11_camera/06_servo_image_pair.xml', 'utf8');
    await openLibraryExample('program.xml', 'blocks-bricks', 'pioneer-mini2', undefined, { content });
    expect(prepareBrowserPythonProgram).not.toHaveBeenCalled();
    expect(fetchExample).not.toHaveBeenCalled();
    expect(loadMainBricksProject).toHaveBeenCalledWith(content, undefined);
});

test('opens a Lua-only workspace in Blockly with the required Lua target', async () => {
    blocks = true;
    setCurrentScriptLanguage('python');
    const content = readFileSync('examples-blocks/08_practice/practice_gnss_fix.json', 'utf8');
    fetchExample.mockResolvedValue(response(content));
    await openLibraryExample('08_practice/practice_gnss_fix.json', 'blocks', 'pioneer-basic');
    expect(drones[currentDroneId].model).toBe('pioneer-basic');
    expect(currentScriptLanguage).toBe('lua');
    expect(blocks).toBe(true);
    expect(loadMainBlocklyJson).toHaveBeenCalledWith(content, undefined);
});

test('opens the classic battery workspace with SDK1 when the Python target was using SDK2', async () => {
    setCurrentScriptLanguage('python');
    drones[currentDroneId].pythonSdk = 'pioneer_sdk2';
    const path = '08_practice/practice_ground_battery.json';
    const content = readFileSync('examples-blocks/' + path, 'utf8');
    fetchExample.mockResolvedValue(response(content));

    await openLibraryExample(path, 'blocks', 'pioneer-basic');

    expect(currentScriptLanguage).toBe('python');
    expect(drones[currentDroneId].pythonSdk).toBe('pioneer_sdk');
    expect(blocks).toBe(true);
    expect(loadMainBlocklyJson).toHaveBeenCalledWith(content, undefined);
});

test('leaves Blockly and the flight untouched if a Lua-only example would require switching targets', async () => {
    blocks = true;
    setCurrentScriptLanguage('python');
    const drone = drones[currentDroneId];
    drone.running = true;
    const previousProgram = drone.pythonScript;
    const content = readFileSync('examples-blocks/08_practice/practice_barometer_ladder.json', 'utf8');
    fetchExample.mockResolvedValue(response(content));
    await expect(openLibraryExample('08_practice/practice_barometer_ladder.json', 'blocks', 'pioneer-basic')).rejects.toThrow(/Остановите/);
    expect(loadMainBlocklyJson).not.toHaveBeenCalled();
    expect(drone.running).toBe(true);
    expect(drone.pythonScript).toBe(previousProgram);
    expect(currentScriptLanguage).toBe('python');
});

test.each([
    ['python-sdk2', 'pioneer-mini2', 'from pioneer_sdk import Pioneer', /SDK2/],
    ['blocks', 'pioneer-basic', '{"blocks":{"blocks":[{"type":"unknown_block"}]}}', /Blockly/],
    ['blocks-bricks', 'pioneer-mini2', '<xml><block type="unknown_block" /></xml>', /Bricks/],
    ['python-sdk2', 'pioneer-mini2', null, /пуст или повреждён/]
] as const)('rejects invalid %s content before switching', async (set, model, content, message) => {
    fetchExample.mockResolvedValue(response(content));
    await expect(openLibraryExample('invalid', set, model)).rejects.toThrow(message);
    expect(drones[currentDroneId].model).toBe('pioneer-basic');
    expect(blocks).toBe(false);
    expect(setEditorValue).not.toHaveBeenCalled();
});

test('handles errors and aborts without applying a pending file', async () => {
    fetchExample.mockResolvedValueOnce({ ok: false } as Response);
    await expect(openLibraryExample('missing', 'python-sdk2', 'pioneer-mini2')).rejects.toThrow(/библиотеки/);
    const controller = new AbortController();
    let resolve!: (value: Response) => void;
    fetchExample.mockReturnValue(new Promise((complete) => { resolve = complete; }));
    const pending = openLibraryExample('pending', 'python-sdk2', 'pioneer-mini2', controller.signal);
    controller.abort();
    resolve(response('from pioneer_sdk2 import Pioneer'));
    await expect(pending).rejects.toHaveProperty('name', 'AbortError');
    expect(drones[currentDroneId].model).toBe('pioneer-basic');
    expect(setEditorValue).not.toHaveBeenCalled();
});

test('reports incompatible or unavailable model changes and running programs', async () => {
    await expect(openLibraryExample('@tutorial/barometer.lua', 'lua', 'pioneer-mini2')).rejects.toThrow(/формат/);
    drones[currentDroneId].running = true;
    await expect(openLibraryExample('@tutorial/gnss.py', 'python-sdk2', 'pioneer-mini2')).rejects.toThrow(/Остановите/);
    drones[currentDroneId].running = false;
    globalThis.window = new EventTarget() as unknown as Window & typeof globalThis;
    await expect(openLibraryExample('@tutorial/gnss.py', 'python-sdk2', 'pioneer-mini2')).rejects.toThrow(/переключить модель/);
    expect(setEditorValue).not.toHaveBeenCalled();
});
