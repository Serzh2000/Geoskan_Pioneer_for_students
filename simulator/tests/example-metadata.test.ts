import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ExamplesSet } from '../public/modules/core/drone-models.js';
import { describeExample, exampleModules } from '../public/modules/ui/controls/example-metadata.js';
import { exampleTopics } from '../public/modules/ui/controls/example-topics.js';
import { classicBlockLibrary } from '../public/modules/ui/controls/classic-block-library.js';
import { miniBlockLibrary } from '../public/modules/ui/controls/mini-block-library.js';

type Root = readonly [folder: string, prefix?: string];
const examples: Record<ExamplesSet, { extension: string; roots: Root[] }> = {
    lua: { extension: '.lua', roots: [['examples'], ['../examples/lua']] },
    python: { extension: '.py', roots: [['examples-python'], ['../examples/python']] },
    'python-sdk2': {
        extension: '.py',
        roots: [
            ['examples-python-sdk2'], ['../examples/python-onboard/pioneer_sdk2'], ['../examples/python-onboard/pioneer_rknn'],
            ['examples-python-ros2', 'ros2/'], ['../examples/python-onboard/ros2', 'ros2/'],
            ['examples-python-swarm', 'swarm/'], ['../examples/python-onboard/swarm', 'swarm/']
        ]
    },
    blocks: { extension: '.json', roots: [['examples-blocks']] },
    'blocks-bricks': { extension: '.xml', roots: [['examples-blocks-mini2']] }
};

function listExamples(folder: string, extension: string, prefix = ''): string[] {
    const root = resolve(folder);
    if (folder.startsWith('../') && !existsSync(root)) return [];
    function walk(directory: string, relativePrefix: string): string[] {
        return readdirSync(directory, { withFileTypes: true }).flatMap(file => {
            const relativePath = relativePrefix + file.name;
            if (file.isDirectory()) return walk(resolve(directory, file.name), relativePath + '/');
            return file.isFile() && file.name.endsWith(extension) ? [relativePath] : [];
        });
    }
    return walk(root, prefix);
}

test.each(Object.entries(examples) as [ExamplesSet, typeof examples[ExamplesSet]][])(
    'all %s library files have learner-facing descriptions', (set, { extension, roots }) => {
        const files = new Set(roots.flatMap(([folder, prefix]) => listExamples(folder, extension, prefix)));
        expect(files.size).toBeGreaterThan(30);
        const undescribed = Array.from(files).filter(path => {
            const { title } = describeExample(set, path);
            return title === path.split('/').at(-1) || !/[а-яё]/iu.test(title);
        });
        expect(undescribed).toEqual([]);
        for (const path of files) {
            const metadata = describeExample(set, path);
            expect(exampleTopics).toContain(metadata.topic);
            expect(metadata.description).toMatch(/[а-яё]/iu);
            expect(metadata.description).not.toContain('Откройте файл, чтобы посмотреть его содержание');
            for (const module of metadata.modules) expect(exampleModules[module]).toBeTruthy();
        }
    }
);

test.each([
    ['blocks', 'examples-blocks', '.json', classicBlockLibrary, 30, 80],
    ['blocks-bricks', 'examples-blocks-mini2', '.xml', miniBlockLibrary, 28, 75]
] as const)('new %s cards describe real files and keep their assigned topics', (set, folder, extension, library, added, total) => {
    const files = listExamples(folder, extension);
    expect(files).toHaveLength(total);
    expect(Object.keys(library)).toHaveLength(added);
    for (const [file, project] of Object.entries(library)) {
        expect(files).toContain(file);
        expect(project).toBeDefined();
        expect(exampleTopics).toContain(project!.topic);
        expect(describeExample(set, file)).toMatchObject(project!);
        expect(describeExample(set, file.replaceAll('/', '\\'))).toMatchObject(project!);
    }
});

test('ordinary flight and optional readings do not require extra hardware', () => {
    expect(describeExample('lua', '06_missions/mission_takeoff_landing.lua').modules).toEqual([]);
    expect(describeExample('python-sdk2', 'sdk2_03_square.py').modules).toEqual([]);
    expect(describeExample('python-sdk2', 'sdk2_08_sensors.py').models).toBeUndefined();
    expect(describeExample('python-sdk2', 'sdk2_08_sensors.py').modules).not.toContain('ranger');
});

test('dedicated peripherals, visuals and neural models are described by real requirements', () => {
    expect(describeExample('blocks-bricks', '05_sensors/02_ranger.xml')).toMatchObject({
        models: ['pioneer-mini2'], modules: ['ranger']
    });
    expect(describeExample('python-sdk2', 'sdk2_07_servo_camera.py')).toMatchObject({
        models: ['pioneer-mini2'], modules: ['camera', 'servo']
    });
    expect(describeExample('python-sdk2', 'sdk2_06_camera_stream.py').models).toEqual(['pioneer-mini2']);
    expect(describeExample('python-sdk2', '22_marker_field_led.py').models).toBeUndefined();
    expect(describeExample('python-sdk2', 'rknn_04_ocr.py').modules).toEqual(['npu', 'camera']);
    expect(describeExample('python-sdk2', 'rknn_04_ocr.py').models).toEqual(['pioneer-mini2']);
    expect(describeExample('python-sdk2', 'ros2/ros2_05_grab_cargo.py').models).toBeUndefined();
    expect(describeExample('python-sdk2', 'swarm/swarm_05_follow_follower.py').modules).toEqual(['swarm']);
});

test('height tutorials and book examples retain their language and distinguish built-in and fitted sensors', () => {
    expect(exampleModules.barometer).toMatch(/встроенный/iu);
    expect(describeExample('lua', '@tutorial/barometer.lua').modules).toEqual(['barometer']);
    expect(describeExample('python-sdk2', '@tutorial/barometer.py').modules).toEqual(['barometer']);
    for (const [set, path] of [
        ['lua', '@tutorial/gnss.lua'], ['python-sdk2', '@tutorial/gnss.py'],
        ['lua', '06_missions/mission_kudrovo_gnss.lua'], ['python-sdk2', 'sdk2_10_gnss_route.py']
    ] as const) {
        expect(describeExample(set, path)).toMatchObject({ modules: ['gnss'], requirements: expect.stringContaining('Кудрово') });
    }
    expect(describeExample('python-sdk2', '@tutorial/gnss.py', 'pioneer-basic').requirements)
        .toContain('BoardPioneer_modules_gnss = 1');
    expect(describeExample('python-sdk2', '@tutorial/gnss.py', 'pioneer-mini2').requirements)
        .not.toContain('BoardPioneer_modules_gnss');
    expect(describeExample('python', '@tutorial/gnss.lua').modules).toEqual([]);
    expect(describeExample('lua', 'constructor.lua')).toMatchObject({ title: 'constructor.lua', modules: [] });
});
