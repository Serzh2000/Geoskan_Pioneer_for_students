/**
 * Optional real-browser test. Run against Vite with:
 * PLAYWRIGHT_MODULE=/path/to/playwright-core CHROMIUM_PATH=/path/to/chrome node tools/check-mediapipe-browser.cjs
 */
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

async function main() {
    const origin = new URL(process.env.SIMULATOR_URL || 'http://127.0.0.1:5187/').origin;
    const browser = await chromium.launch({
        executablePath: process.env.CHROMIUM_PATH,
        args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader']
    });
    try {
        const page = await browser.newPage();
        let failFirstBundle = true;
        await page.route('**/*', route => {
            const url = new URL(route.request().url());
            if (url.origin !== origin) return route.abort();
            if (url.pathname === '/__pose_smoke__') return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' });
            if (url.pathname.endsWith('/vision_bundle.mjs') && failFirstBundle) {
                failFirstBundle = false;
                return route.abort();
            }
            return route.continue();
        });
        await page.goto(origin + '/__pose_smoke__');
        const result = await page.evaluate(async () => {
            const { loadPyodide } = await import('/vendor/pyodide/pyodide.mjs');
            const runtime = await loadPyodide({ indexURL: '/vendor/pyodide/' });
            const { ensureMediaPipe } = await import('/modules/python/mediapipe.ts');
            let failed = false;
            try {
                await ensureMediaPipe(runtime);
            } catch (error) {
                failed = error.message.includes('Повторите запуск');
            }
            try {
                await ensureMediaPipe(runtime);
            } catch (error) {
                throw new Error(String(error.cause || error), { cause: error });
            }
            const measured = runtime.runPython(`
import json
import mediapipe as mp
import pioneer_mediapipe
assert mp is pioneer_mediapipe
image = mp.read_demo_image()
pose = mp.estimate_pose(image)
blank = mp.estimate_pose(image * 0)
json.dumps({
    "count": len(pose),
    "blank": len(blank),
    "confidence": pose[0]["visibility"] if pose else 0
})
`);
            return { failed, ...JSON.parse(measured) };
        });
        assert.equal(result.failed, true);
        assert.equal(result.count, 33);
        assert.equal(result.blank, 0);
        assert.ok(result.confidence > 0.5);
        console.log(result);
    } finally {
        await browser.close();
    }
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
