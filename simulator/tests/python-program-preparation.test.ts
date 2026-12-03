import { jest } from '@jest/globals';
import { execFileSync } from 'node:child_process';
import { hasBundledPyodide, runBundledPyodide } from './helpers/bundled-pyodide.js';
import { findPython } from './helpers/python-sdk-harness.js';

const python = findPython();
const withPython = python || hasBundledPyodide ? test : test.skip;
const loadedPackages: Record<string, string> = {};
const loadPackage = jest.fn(async (names: string[]) => {
    for (const name of names) loadedPackages[name] = 'local';
});
const runtime = {
    // Evaluate the inspection code with a real Python parser, returning its last expression like Pyodide.
    runPython(source: string) {
        if (!python) return runBundledPyodide(source).result;
        return execFileSync(python!, ['-X', 'utf8', '-c', [
            'import ast, sys', 'tree = ast.parse(sys.stdin.read())', 'result = tree.body.pop()',
            'exec(compile(tree, "<prepare>", "exec"))', 'print(eval(compile(ast.Expression(result.value), "<result>", "eval")))'
        ].join('\n')], { input: source, encoding: 'utf8' });
    },
    loadedPackages, loadPackage
};
jest.unstable_mockModule('../public/modules/python/pyodide-loader.js', () => ({ ensurePyodide: async () => runtime }));
const ensureMediaPipe = jest.fn(async () => {});
jest.unstable_mockModule('../public/modules/python/mediapipe.js', () => ({ ensureMediaPipe }));
const ensureExampleGrader = jest.fn();
jest.unstable_mockModule('../public/modules/python/example-grader.js', () => ({ ensureExampleGrader }));
const { prepareBrowserPythonProgram } = await import('../public/modules/python/prepare-program.js');

beforeEach(() => {
    for (const name of Object.keys(loadedPackages)) delete loadedPackages[name];
    jest.clearAllMocks();
});

withPython('recognizes nested and aliased imports without executing any student code', async () => {
    await prepareBrowserPythonProgram('raise RuntimeError("ran during preparation")\ndef demo():\n    import yaml as y, mediapipe as mp\n    from grader import FlightGrader');
    expect(loadPackage).toHaveBeenCalledWith(['numpy', 'pyyaml']);
    expect(ensureMediaPipe).toHaveBeenCalledWith(runtime);
    expect(ensureExampleGrader).toHaveBeenCalledWith(runtime);
});

withPython('a camera program gets NumPy once and names in comments or strings do not download packages', async () => {
    await prepareBrowserPythonProgram('# import yaml, cv2\nprint("import mediapipe")');
    expect(loadPackage).not.toHaveBeenCalled();
    expect(ensureMediaPipe).not.toHaveBeenCalled();
    await prepareBrowserPythonProgram('camera.get_cv_frame()');
    await prepareBrowserPythonProgram('import numpy as np');
    expect(loadPackage).toHaveBeenCalledTimes(1);
    expect(loadPackage).toHaveBeenCalledWith(['numpy']);
});

withPython('an incomplete wheel download is reported before execution and a later attempt loads it', async () => {
    loadPackage.mockResolvedValueOnce(undefined);
    await expect(prepareBrowserPythonProgram('import yaml')).rejects.toThrow(/pyyaml/);
    await prepareBrowserPythonProgram('import yaml');
    expect(loadedPackages.pyyaml).toBe('local');
});

withPython('an SDK1 camera imported under an alias prepares NumPy for indirect frame access', async () => {
    await prepareBrowserPythonProgram('from pioneer_sdk import Camera as SimCamera\ncamera = SimCamera()\nframe = getattr(camera, "get_" + "cv_frame")()\nchannel = frame[:, :, 0]');
    expect(loadPackage).toHaveBeenCalledWith(['numpy']);
});

withPython('cv2 loads Pillow once when Pyodide reports the canonical package name', async () => {
    loadPackage.mockImplementationOnce(async names => {
        expect(names).toEqual(['numpy', 'pillow']);
        loadedPackages.numpy = 'local';
        loadedPackages.Pillow = 'local';
    });
    await prepareBrowserPythonProgram('import cv2\ncv2.imread("photo.png")');
    await prepareBrowserPythonProgram('import cv2\ncv2.imwrite("result.png", frame)');
    expect(loadPackage).toHaveBeenCalledTimes(1);
});
