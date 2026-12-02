import fs from 'node:fs';
import * as Blockly from 'blockly';
import * as THREE from 'three';
import { setupLuaSim, type LuaSim } from './helpers/lua-sim-harness.js';
import { expectFlight, isSubsequence, type FlightExpectation } from './helpers/block-flight.js';
import { findPython, runPythonScenario } from './helpers/python-sdk-harness.js';
import { beginLearningCapture, finishLearningCapture } from '../public/modules/core/learning-journal.js';
import { syncAutopilotRuntimeFromValues } from '../public/modules/autopilot/params-runtime.js';
import { classicBlockLibrary } from '../public/modules/ui/controls/classic-block-library.js';
import type { Plan } from '../public/modules/environment/kudrovo/plan.js';

type Exercise = FlightExpectation & {
    file: string; seconds: number; targets: Array<'lua' | 'python'>; observe: string[]; extraLed?: string; gps?: boolean;
};

const exercises: Exercise[] = JSON.parse(fs.readFileSync('tests/fixtures/classic-block-practice.json', 'utf8'));
const id = 'lua_sim_harness';
let sim: LuaSim;
let compile: (workspace: Blockly.Workspace, target: 'lua' | 'python') => string;
let map: THREE.Group;
let environment: typeof import('../public/modules/environment/index.js');

beforeAll(async () => {
    sim = await setupLuaSim();
    const editor = await import('../public/modules/editor/blockly-mode/index.js');
    await import('../public/modules/editor/blockly-mode/blockly-core.js');
    await editor.ensureEditorBlocklyDefinitions();
    compile = editor.compilePioneerWorkspace;
    Object.assign(document, {
        documentElement: { dataset: {}, getAttribute: () => null },
        body: { dataset: {}, classList: { contains: () => false } },
        createElement: () => ({ getContext: () => null, style: {}, append: () => {}, appendChild: () => {} }),
        createElementNS: () => new EventTarget()
    });
    Object.assign(window, { addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true });
    environment = await import('../public/modules/environment/index.js');
    const { createKudrovo } = await import('../public/modules/environment/kudrovo/scene.js');
    environment.setupEnvironment(new THREE.Scene());
    const plan: Plan = JSON.parse(fs.readFileSync('public/assets/maps/kudrovo/kudrovo-plan.json', 'utf8'));
    map = createKudrovo(plan);
}, 120_000);

afterEach(() => {
    map.removeFromParent();
    syncAutopilotRuntimeFromValues({});
});

function codeFor(entry: Exercise, target: 'lua' | 'python'): string {
    const workspace = new Blockly.Workspace();
    try {
        Blockly.serialization.workspaces.load(JSON.parse(fs.readFileSync('examples-blocks/' + entry.file, 'utf8')), workspace);
        expect(workspace.getAllBlocks(false).length).toBeGreaterThan(2);
        return compile(workspace, target);
    } finally {
        workspace.dispose();
    }
}

test('every runnable practice exercise has a catalogue entry', () => {
    expect(exercises.length).toBeGreaterThanOrEqual(25);
    expect(Object.keys(classicBlockLibrary)).toEqual(exercises.map(({ file }) => file));
    for (const { file, targets } of exercises) {
        expect(classicBlockLibrary[file].title).toBeTruthy();
        expect(classicBlockLibrary[file].topic).toBeTruthy();
        if (targets.length === 1) expect(classicBlockLibrary[file].requirements).toMatch(/Lua/);
    }
});

test.each(exercises)('$file runs in real Lua with an observable result', (entry) => {
    if (entry.gps) {
        environment.envGroup.add(map);
        map.updateMatrixWorld(true);
        syncAutopilotRuntimeFromValues({ Flight_com_navSystem: 0, BoardPioneer_modules_gnss: 1, Sensors_rates_gps: 5 });
    }
    const token = beginLearningCapture(id);
    const trace = sim.run(codeFor(entry, 'lua'), entry.seconds);
    const evidence = finishLearningCapture(id, token);
    expectFlight(trace, entry);
    const printed = evidence.filter(event => event.kind === 'print').map(event => event.text ?? '');
    expect({ wanted: entry.observe, printed, ok: isSubsequence(entry.observe, printed) })
        .toEqual({ wanted: entry.observe, printed, ok: true });
    if (entry.lands) expect(trace).toContainEqual(expect.objectContaining({ what: 'fsm IDLE' }));
    else expect(trace.some(({ what }) => what === 'fsm PREFLIGHT')).toBe(false);
    if (entry.extraLed) {
        expect(trace).toContainEqual(expect.objectContaining({ what: entry.extraLed }));
        expect(trace.filter(({ what }) => what.startsWith('led 1 '))).toHaveLength(1);
    }
    if (entry.gps) {
        expect(evidence.find(event => event.kind === 'gps-waypoint')?.target).toMatchObject({
            x: expect.closeTo(1, 2), y: expect.closeTo(2, 2), z: expect.closeTo(1.3, 2)
        });
        expect(evidence.find(event => event.kind === 'gps-position')?.gps).toEqual([
            expect.closeTo(59.9022198, 5), expect.closeTo(30.5012524, 5), expect.closeTo(1.3, 0)
        ]);
        expect(printed.find(text => text.startsWith('ГНСС: '))).toMatch(/^ГНСС: 59\.90\d+, 30\.50\d+, 1\.\d+ м$/);
    }
}, 30_000);

test('the real GNSS example lands safely if GPS is unavailable', () => {
    const exercise = exercises.find(({ gps }) => gps)!;
    const token = beginLearningCapture(id);
    const trace = sim.run(codeFor(exercise, 'lua'), exercise.seconds);
    const evidence = finishLearningCapture(id, token);
    expect(evidence.some(event => event.kind === 'gps-waypoint' || event.kind === 'gps-position')).toBe(false);
    expect(evidence).toContainEqual(expect.objectContaining({ kind: 'print', text: expect.stringContaining('Точка ГНСС отклонена') }));
    expect(trace).toContainEqual(expect.objectContaining({ what: 'fsm IDLE' }));
});

const pythonTest = findPython() ? test : test.skip;
pythonTest.each(exercises.filter(({ targets }) => targets.includes('python')))('$file also runs in Python SDK1', (entry) => {
    const trace = runPythonScenario(codeFor(entry, 'python'), { seconds: entry.seconds, markers: [] });
    expectFlight(trace, entry);
    const printed = trace.filter(({ what }) => what.startsWith('print ')).map(({ what }) => what.slice(6));
    expect({ wanted: entry.observe, printed, ok: isSubsequence(entry.observe, printed) })
        .toEqual({ wanted: entry.observe, printed, ok: true });
});
