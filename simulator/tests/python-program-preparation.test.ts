import { jest } from '@jest/globals';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { hasBundledPyodide, runBundledPyodide } from './helpers/bundled-pyodide.js';
import { findPython } from './helpers/python-sdk-harness.js';
import { PIONEER_CV_PRELUDE } from '../public/modules/python/pioneer-sdk-cv-prelude.js';
import { getVisionColorAcademyPractices } from '../public/modules/ui/mission-guide/academy/practices/vision-color.js';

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

withPython('lesson 151 and an immediate check share the same wheel and require no image codec', async () => {
    const lesson = getVisionColorAcademyPractices().find(item => item.academy?.number === 151)!;
    const source = lesson.solutionCode!;
    let finish!: () => void;
    loadPackage.mockImplementationOnce(() => new Promise<void>(resolve => {
        finish = () => { loadedPackages.numpy = 'local'; resolve(); };
    }));
    const preload = prepareBrowserPythonProgram(source);
    const check = prepareBrowserPythonProgram(source + '\n# edited');
    await new Promise(resolve => setImmediate(resolve));
    expect(loadPackage.mock.calls).toEqual([[['numpy']]]);
    finish();
    await Promise.all([preload, check]);
    await prepareBrowserPythonProgram(source);
    expect(loadPackage).toHaveBeenCalledTimes(1);
    await prepareBrowserPythonProgram(source + '\ncv2.imwrite("frame.png", frame)');
    expect(loadPackage).toHaveBeenLastCalledWith(['pillow']);
});

withPython.each([
    'from cv2 import imdecode as read',
    'from cv2 import *',
    'import cv2 as cv\nwrite = getattr(cv, "im" + "write")',
    'import cv2 as cv\nfrom operator import attrgetter as getter\nwrite = getter("imwrite")(cv)',
    'import cv2 as c\nwrite = c.__dict__["imwrite"]'
])('file access still prepares Pillow for %s', async code => {
    await prepareBrowserPythonProgram(code);
    expect(loadPackage.mock.calls).toEqual([[['numpy', 'pillow']]]);
});

(hasBundledPyodide ? test : test.skip)('оба проекта Bricks готовят пакеты и записывают четыре JPEG в чистую галерею Pyodide', async () => {
    const { compileBricksXml } = await import('./helpers/bricks-fixtures.js');
    const programs = ['bricks/u06_foto_ugly.xml', '11_camera/06_servo_image_pair.xml']
        .map(file => compileBricksXml(readFileSync('examples-blocks-mini2/' + file, 'utf8')));
    for (const code of programs) {
        for (const name of Object.keys(loadedPackages)) delete loadedPackages[name];
        await prepareBrowserPythonProgram(code);
    }
    expect(loadPackage.mock.calls).toEqual([[['numpy', 'pillow']], [['numpy', 'pillow']]]);
    const { result } = runBundledPyodide([
        'import asyncio, inspect, js, json, sys, time, types',
        'from pathlib import Path',
        "gallery = Path('/mnt/media/photos')",
        'assert not gallery.exists()',
        PIONEER_CV_PRELUDE,
        'import numpy as np',
        'class Camera:',
        '    def __init__(self, camera_type): pass',
        '    def get_cv_frame(self): return np.full((4, 8, 3), (0, 0, 255) if angle >= 0 else (255, 0, 0), np.uint8)',
        '    def stop(self): pass',
        'class Servo:',
        '    def set_angle(self, angle): globals()["angle"] = angle',
        'class Viewer:',
        '    def close(self): pass',
        'sys.modules["pioneer_sdk2"] = types.SimpleNamespace(Camera=Camera, ServoCamera=Servo, ImageViewer=Viewer, CameraType=types.SimpleNamespace(MAIN=0, OPT=1))',
        'time.sleep = lambda seconds: None',
        ...programs,
        'from PIL import Image',
        'photos = {}',
        'for file in gallery.glob("*.jpg"):',
        '    with Image.open(file) as photo:',
        '        red, _, blue = photo.getpixel((0, 0))',
        '        photos[file.stem] = [photo.format, photo.size, "red" if red > blue else "blue"]',
        'json.dumps(photos)'
    ].join('\n'), loadPackage.mock.calls[0][0]);
    const red = ['JPEG', [8, 4], 'red'];
    const blue = ['JPEG', [8, 4], 'blue'];
    expect(JSON.parse(result)).toEqual({ ugol_plus15: red, ugol_minus45: blue, view_level: red, view_down: blue });
}, 35_000);
