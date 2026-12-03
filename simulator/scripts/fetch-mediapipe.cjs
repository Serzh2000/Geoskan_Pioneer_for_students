const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const readVendorCache = require('./read-vendor-cache.cjs');

const output = path.join(__dirname, '../static/vendor/mediapipe');
const base = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22-rc.20250304/';
const model = 'pose_landmarker_lite.task';
const assets = {
    'vision_bundle.mjs': '3252b10e0fd26c4095e4b6ee545c1c898120b3a3813388ecd4876abe6f1399a9',
    'wasm/vision_wasm_internal.js': '4a97e2520ba506c680ecd6ba6acfb146888afa0e2746d57f205352bc6ebb82eb',
    'wasm/vision_wasm_internal.wasm': 'f00ec4731faa23b3e714d00e88d4d10e2df5c0a427d3a2b4ae6e3526fdd14ef7',
    'wasm/vision_wasm_nosimd_internal.js': '927def7b465c51b86e4b3060f93646aca4e27121f4b8fc0483786e407ea9cf1f',
    'wasm/vision_wasm_nosimd_internal.wasm': '3821ea9b1f7fb8c549ef2a064ef5c85750bf375c545a49fd6eea0df44a95f1f4',
    [model]: '59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a'
};
const source = {
    [model]: `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/${model}`
};

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
async function writeAtomic(target, bytes) {
    const staged = `${target}.${randomUUID()}.tmp`;
    try {
        await fs.writeFile(staged, bytes, { flag: 'wx' });
        await fs.rename(staged, target);
    } finally {
        await fs.rm(staged, { force: true });
    }
}

async function fetchAsset(url, name) {
    for (let attempt = 1; ; attempt += 1) {
        try {
            const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
            if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
            return Buffer.from(await response.arrayBuffer());
        } catch (error) {
            if (attempt === 3) throw new Error(`${name}: ${error.message}`, { cause: error });
        }
    }
}

async function prepare(name, expected) {
    const target = path.join(output, name);
    const cached = await fs.readFile(target).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
        return null;
    });
    if (cached && hash(cached) === expected) return;
    const bytes = await readVendorCache('mediapipe', name, expected) ?? await fetchAsset(source[name] ?? base + name, name);
    if (hash(bytes) !== expected) throw new Error(`${name}: unexpected SHA-256`);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await writeAtomic(target, bytes);
}

async function main() {
    await Promise.all(Object.entries(assets).map(([name, expected]) => prepare(name, expected)));
    await writeAtomic(path.join(output, 'LICENSE'), await fs.readFile(path.join(__dirname, 'mediapipe-LICENSE')));
}
main().catch((error) => {
    console.error(`[MediaPipe] ${error.message}`);
    process.exitCode = 1;
});
