import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

test('the pose example ships its pinned runtime through the Vite public directory', () => {
    const { scripts } = JSON.parse(read('package.json'));
    expect(scripts.build).toContain('node scripts/fetch-mediapipe.cjs');
    expect(scripts.vite).toContain('node scripts/fetch-mediapipe.cjs');
    expect(read('vite.config.ts')).toMatch(/publicDir: path\.resolve\(__dirname, 'static'\)/);
    const fetch = read('scripts/fetch-mediapipe.cjs');
    expect(fetch).toContain('../static/vendor/mediapipe');
    expect(fetch).toContain('@mediapipe/tasks-vision@0.10.22-rc.20250304/');
    expect(fetch).toContain('pose_landmarker_lite/float16/1/');
    for (const asset of ['vision_bundle.mjs', 'vision_wasm_internal.wasm', 'vision_wasm_nosimd_internal.wasm']) {
        expect(fetch).toContain(asset);
    }
    expect(read('public/modules/python/mediapipe.ts')).toContain("const vendor = '/vendor/mediapipe'");
    const image = readFileSync(new URL('../static/pose-demo/standing-person.jpg', import.meta.url));
    expect(image.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    const model = readFileSync(new URL('../static/vendor/mediapipe/pose_landmarker_lite.task', import.meta.url));
    expect(createHash('sha256').update(model).digest('hex')).toBe('59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a');
});
