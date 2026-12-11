import { jest } from '@jest/globals';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { UICallbacks } from '../public/modules/ui/index.js';
import { droneCollisionClearance } from '../public/modules/physics/constants.js';

const setCode = jest.fn<(code: string) => Promise<void>>().mockResolvedValue(undefined);
jest.unstable_mockModule('../public/modules/editor/index.js', () => ({
    setEditorValue: setCode, isBlocklyEditorEnabled: () => false, loadMainBlocklyJson: jest.fn(), loadMainBricksProject: jest.fn()
}));
jest.unstable_mockModule('../public/modules/python/prepare-program.js', () => ({ prepareBrowserPythonProgram: async () => {} }));
jest.unstable_mockModule('../public/modules/environment/kudrovo/loader.js', () => ({
    beginMapSelection: () => new AbortController().signal, isKudrovoPrepared: () => true,
    prepareKudrovo: async () => {}, createPreparedKudrovo: () => undefined, createPreparedPetersburg: () => undefined, prepareCityMap: async () => {}, selectCityMap: async () => {}, isKudrovoSnapshot: () => true
}));
jest.unstable_mockModule('fengari-web', () => ({ lua: {}, lauxlib: {}, lualib: {} }));
const state = await import('../public/modules/core/state.js');
const { openLibraryScenario } = await import('../public/modules/app/open-library-scenario.js');
const { swarmUnitRows } = await import('../public/modules/python/pioneer-swarm-bridge.js');
const { swarmPartnerFiles } = await import('../public/modules/python/swarm/example-roles.js');
const ping = 'swarm/swarm_02_ping_pong_ping.py';
const pong = 'swarm/swarm_02_ping_pong_pong.py';
const who = 'swarm/swarm_01_who_is_here.py';
const source = (file: string) => readFile(path.join('examples-python-swarm', path.basename(file)), 'utf8');
const { drones } = state;
const homeId = 'drone_1';
const environment = { window: globalThis.window, fetch: globalThis.fetch };
let callbacks: UICallbacks;
let objects: Map<string, string>;
let next: number;

beforeEach(() => {
    globalThis.window = new EventTarget() as Window & typeof globalThis;
    globalThis.fetch = async (input) => {
        const file = new URL(String(input), 'http://localhost').searchParams.get('path')!;
        return Response.json({ content: await source(file) });
    };
    for (const id of Object.keys(drones)) state.removeDroneState(id);
    state.createDroneState(homeId, 'Ученик 1', 2, 0, 0, 'pioneer-mini2');
    state.setCurrentDrone(homeId);
    state.setCurrentScriptLanguage('python');
    next = 0;
    objects = new Map([['original', 'flag']]);
    callbacks = { sceneManager: {
        list: () => [...objects].map(([id, sceneType]) => ({ id, sceneType, draggable: true })),
        add: (type: string) => { const id = String(++next); objects.set(id, type); return id; },
        remove: (id: string) => objects.delete(id), select: () => true, setTransform: () => true,
        clearSelection: () => {}, getSelectedId: () => null, resetDroneOrigin: () => true
    } } as unknown as UICallbacks;
});
afterAll(() => {
    Object.assign(globalThis, environment);
});
const open = (file: string) => openLibraryScenario(callbacks, file, 'python-sdk2', drones[state.currentDroneId].model);

test('поиск видит второго участника без запуска программы, Базовый с SDK1 сохраняет код и позицию', async () => {
    const unrelated = state.createDroneState('sdk1', 'Свой дрон', 0, 0, 0, 'pioneer-basic');
    unrelated.pythonScript = '# свой файл';
    await open(who);
    const rows = swarmUnitRows();
    const peer = drones[rows.find(row => row.drone !== homeId)!.drone];
    expect(rows).toHaveLength(2);
    expect(state.currentDroneId).toBe(homeId);
    expect(drones[homeId].pythonScript).toBe(await source(who));
    expect(unrelated.pythonScript).toBe('# свой файл');
    expect(unrelated.pos).toEqual({ x: 0, y: 0, z: 0 });
    const clearance = droneCollisionClearance(peer.model).wallRadius;
    expect(Math.hypot(peer.pos.x - drones[homeId].pos.x, peer.pos.y - drones[homeId].pos.y)).toBeGreaterThan(2 * clearance);
    expect(Math.hypot(drones[homeId].pos.x, drones[homeId].pos.y)).toBeGreaterThan(clearance);
    await open(who);
    expect(swarmUnitRows()).toEqual(rows);
    expect(Object.values(drones).every(drone => !drone.running)).toBe(true);
});

test('парный пример готов на новом участнике; другой пример можно открыть, пока первый слушает', async () => {
    await open(pong);
    expect(state.currentDroneId).toBe(homeId);
    expect(drones[homeId].pythonScript).toBe(await source(pong));
    const peerId = swarmUnitRows().find(row => row.drone !== homeId)!.drone;
    const peer = drones[peerId];
    expect(peer.pythonScript).toBe(await source(ping));
    expect(peer.running).toBe(false);
    const originalObjects = [...objects];
    const originalPose = { ...peer.pos };
    drones[homeId].running = true;
    drones[homeId].pythonScript += '\n# работа участника';
    state.setCurrentDrone(peerId);
    await open(ping);
    expect(state.currentDroneId).toBe(peerId);
    expect(peer.pos).toEqual(originalPose);
    expect([...objects]).toEqual(originalObjects);
    expect(drones[homeId].running).toBe(true);
    expect(drones[homeId].pythonScript).toContain('# работа участника');
    expect(Object.keys(drones)).toHaveLength(2);
});

test('ошибка редактора, отмена и ошибка загрузки парного файла оставляют сцену и рой целыми', async () => {
    const before = drones[homeId].pythonScript;
    setCode.mockRejectedValueOnce(new Error('Редактор недоступен'));
    await expect(open(ping)).rejects.toThrow('Редактор недоступен');
    const controller = new AbortController();
    setCode.mockImplementationOnce(async () => controller.abort());
    await expect(openLibraryScenario(callbacks, ping, 'python-sdk2', 'pioneer-mini2', controller.signal)).rejects.toThrow();
    globalThis.fetch = async () => new Response('', { status: 404 });
    await expect(open(ping)).rejects.toThrow(/получить пример/);
    expect(drones[homeId].pythonScript).toBe(before);
    expect(Object.keys(drones)).toEqual([homeId]);
    expect([...objects.keys()]).toEqual(['original']);
});

test('у готовых участников код и положение сохраняются; состав строя соответствует файлам каталога', async () => {
    const peer = state.createDroneState('own', 'Мой Мини 2', 4, 3, 0, 'pioneer-mini2');
    peer.pythonScript = '# собственная программа';
    await open(ping);
    expect(peer.pythonScript).toBe('# собственная программа');
    expect(peer.pos).toEqual({ x: 4, y: 3, z: 0 });
    const formation = 'swarm/swarm_08_formation_follower.py';
    expect(swarmPartnerFiles(formation)).toHaveLength(2);
    await open(formation);
    expect(swarmUnitRows()).toHaveLength(3);
    expect(peer.pythonScript).toBe('# собственная программа');
    await open(formation);
    expect(swarmUnitRows()).toHaveLength(3);
});

test('ведомый может открыть строй первым, оба ведомых получают ID фактического ведущего в копиях программ', async () => {
    const formation = 'swarm/swarm_08_formation_follower.py';
    const leader = 'swarm/swarm_05_follow_leader.py';
    await open(formation);
    const rows = swarmUnitRows();
    const leaderCode = await source(leader);
    const leaderRow = rows.find(row => drones[row.drone].pythonScript === leaderCode)!;
    expect(leaderRow.machine_id).toBe('pioneer2');
    const followers = rows.filter(row => row !== leaderRow);
    expect(followers).toHaveLength(2);
    for (const follower of followers) {
        expect(drones[follower.drone].pythonScript).toContain("LEADER = 'pioneer2'");
        expect(drones[follower.drone].running).toBe(false);
    }
    state.setCurrentDrone(followers[1].drone);
    await open(formation);
    expect(drones[state.currentDroneId].pythonScript).toContain("LEADER = 'pioneer2'");
    expect(drones[leaderRow.drone].pythonScript).toBe(leaderCode);
    expect(await source(formation)).toContain("LEADER = 'pioneer1'");
});
