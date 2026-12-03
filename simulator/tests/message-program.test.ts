import { jest } from '@jest/globals';
import { currentDroneId, drones, setCurrentScriptLanguage } from '../public/modules/core/state.js';
import type { DroneModelId, PythonSdkId } from '../public/modules/core/drone-models.js';

let blocks = false;
const editor = jest.fn(() => 'print(7)');
const open = jest.fn();
jest.unstable_mockModule('../public/modules/editor/index.js', () => ({
    getEditorValue: editor, getMainBlocklyWorkspace: () => ({ getAllBlocks: () => ['block'] }),
    isBlocklyEditorEnabled: () => blocks, exportMainBricksProject: () => ({ xml: '<xml/>', fileName: 'program.xml' })
}));
jest.unstable_mockModule('../public/modules/app/open-library-example.js', () => ({ openLibraryExample: open }));
jest.unstable_mockModule('blockly', () => ({ serialization: { workspaces: { save: () => ({ blocks: { blocks: [{ type: 'start' }] } }) } } }));
const { currentProgram, openMessageProgram } = await import('../public/modules/learning/message-program.js');
const saved = globalThis.window;
const confirm = jest.fn(() => true);
beforeEach(() => {
    jest.clearAllMocks();
    globalThis.window = { confirm } as unknown as typeof window;
    drones[currentDroneId].running = false;
});
afterEach(() => { globalThis.window = saved; });

test.each([
    ['pioneer-basic', 'pioneer_sdk', 'lua', false, 'lua', 'lua'],
    ['pioneer-basic', 'pioneer_sdk', 'python', false, 'python', 'python'],
    ['pioneer-basic', 'pioneer_sdk2', 'python', false, 'python', 'python-sdk2'],
    ['pioneer-mini2', 'pioneer_sdk2', 'python', false, 'python', 'python-sdk2'],
    ['pioneer-basic', 'pioneer_sdk', 'python', true, 'blocks', 'blocks'],
    ['pioneer-basic', 'pioneer_sdk', 'lua', true, 'blocks', 'blocks'],
    ['pioneer-mini2', 'pioneer_sdk2', 'python', true, 'bricks', 'blocks-bricks']
] as const)('round trip %s %s %s (blocks %s)', async (model: DroneModelId, sdk: PythonSdkId, language, blockMode, format, set) => {
    const drone = drones[currentDroneId];
    drone.model = model;
    drone.pythonSdk = sdk;
    setCurrentScriptLanguage(language);
    blocks = blockMode;
    const result = await currentProgram();
    expect(result.program).toBe(format);
    const content = await result.file.text();
    const signal = new AbortController().signal;
    await openMessageProgram(result.file.name, result.program, content, signal);
    expect(open).toHaveBeenCalledWith(result.file.name, set, model, signal, { content, blocksTarget: format === 'blocks' ? language : undefined });
});

test('preserves an active flight and lets the recipient keep their editor contents', async () => {
    const signal = new AbortController().signal;
    drones[currentDroneId].running = true;
    await expect(openMessageProgram('program.lua', 'lua', 'log(1)', signal)).rejects.toThrow('Остановите');
    drones[currentDroneId].running = false;
    confirm.mockReturnValueOnce(false);
    await openMessageProgram('program.lua', 'lua', 'log(1)', signal);
    expect(open).not.toHaveBeenCalled();
});
