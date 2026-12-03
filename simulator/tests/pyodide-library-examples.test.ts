import { existsSync, readFileSync } from 'node:fs';
import { hasBundledPyodide, runBundledPyodide } from './helpers/bundled-pyodide.js';

const withPyodide = hasBundledPyodide ? test : test.skip;

withPyodide('пример навигации по YAML проходит маршрут в чистой файловой системе', () => {
    const relative = 'advanced_navigation/19_map_creation_example4_navigation.py';
    const lesson = readFileSync('examples-python/' + relative, 'utf8');
    const canonicalPath = '../examples/python/' + relative;
    if (existsSync(canonicalPath)) expect(lesson).toBe(readFileSync(canonicalPath, 'utf8'));
    const { result, output } = runBundledPyodide([
        'import json, sys, time, types',
        'calls = []',
        'class Pioneer:',
        '    def arm(self): pass',
        '    def takeoff(self): calls.append("takeoff")',
        '    def go_to_local_point(self, x, y, z, yaw): calls.append([x, y, z])',
        '    def point_reached(self): return True',
        '    def land(self): calls.append("land")',
        '    def close_connection(self): pass',
        'sdk = types.ModuleType("pioneer_sdk")',
        'sdk.Pioneer = Pioneer',
        'sys.modules["pioneer_sdk"] = sdk',
        'time.sleep = lambda _seconds: None',
        lesson,
        'json.dumps(calls)'
    ].join('\n'), ['pyyaml']);
    expect(JSON.parse(result)).toEqual(['takeoff', [0, 0, 1.5], [0, 4.5, 1.5], [4.5, 4.5, 1.5], [4.5, 0, 1.5], [0, 0, 1.5], 'land']);
    expect(output).toContain('Используется встроенная учебная карта.');
}, 25_000);

withPyodide('пример SDK2 выводит отдельные дальности и сравнивает только два доступных показания', () => {
    const lesson = readFileSync('examples-python-sdk2/sdk2_08_sensors.py', 'utf8');
    const { output } = runBundledPyodide([
        'import sys, time, types',
        'class Pioneer:',
        '    def __init__(self): self.optical = iter([(0, 0, None), (0, 0, 5.2), None])',
        '    def get_optical_data(self): return next(self.optical)',
        '    def get_dist_sensor_data(self): return 5.3',
        '    def get_ranger_data(self): return (None,) * 5',
        '    def __getattr__(self, _name): return lambda: None',
        'sdk = types.ModuleType("pioneer_sdk2")',
        'sdk.Pioneer = Pioneer',
        'sys.modules["pioneer_sdk2"] = sdk',
        'time.sleep = lambda _seconds: None',
        lesson
    ].join('\n'));
    expect(output).toContain('дальномер вниз, м: 5.3');
    expect(output.filter(line => line.startsWith('дальность в оптическом отсчёте'))).toEqual([
        'дальность в оптическом отсчёте, м: нет данных',
        'дальность в оптическом отсчёте, м: 5.2',
        'дальность в оптическом отсчёте, м: нет данных'
    ]);
    expect(output.filter(line => line.startsWith('разница дальностей'))).toEqual(['разница дальностей, м: -0.1']);
}, 25_000);
