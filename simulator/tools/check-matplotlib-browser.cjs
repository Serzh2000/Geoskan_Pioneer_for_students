/**
 * Run against Vite with a local Chromium installation:
 * PLAYWRIGHT_MODULE=/path/to/playwright-core CHROMIUM_PATH=/path/to/chrome node tools/check-matplotlib-browser.cjs
 */
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

async function main() {
    const origin = new URL(process.env.SIMULATOR_URL || 'http://127.0.0.1:5187/').origin;
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
    try {
        const page = await browser.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.route('**/*', route => {
            const url = new URL(route.request().url());
            if (url.origin !== origin) return route.abort();
            if (url.pathname === '/__matplotlib_smoke__') return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' });
            return route.continue();
        });
        await page.goto(origin + '/__matplotlib_smoke__');
        await page.evaluate(async () => {
            const { prepareBrowserPythonProgram } = await import('/modules/python/prepare-program.ts');
            const { ensurePyodide } = await import('/modules/python/pyodide-loader.ts');
            const runtime = await ensurePyodide();
            await prepareBrowserPythonProgram('print("Без графика")');
            if (runtime.loadedPackages.matplotlib) throw new Error('Matplotlib loaded for a program without it');
            await prepareBrowserPythonProgram('from matplotlib import pyplot as plt');
            const firstShow = runtime.runPython('from matplotlib import pyplot as plt; id(plt.show)');
            await prepareBrowserPythonProgram('import matplotlib.pyplot as plt');
            if (runtime.runPython('id(plt.show)') !== firstShow) throw new Error('Matplotlib was configured twice');
            window.runPython = code => runtime.runPython(code);
            window.runPython('plt.figure(); plt.savefig("save-only.png"); plt.close(); plt.show()');
        });
        const dialog = page.locator('#sim-matplotlib-dialog');
        assert.equal(await dialog.count(), 0);

        await page.evaluate(() => window.runPython('plt.figure(); plt.plot([1, 2]); plt.figure(); plt.plot([2, 1]); plt.show()'));
        await dialog.waitFor({ state: 'visible' });
        // The backend creates overlay canvases as well. Check each main canvas for rendered pixels.
        const rendered = await dialog.locator('canvas[id$="canvas"]').evaluateAll(canvases =>
            canvases.map(canvas => canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
                .data.some((value, i) => i % 4 === 3 && value > 0)));
        assert.deepEqual(rendered, [true, true]);
        assert.equal(await page.evaluate(() => Object.hasOwn(document, 'pyodideMplTarget')), false);
        await page.evaluate(() => window.runPython('plt.show()'));
        assert.equal(await dialog.locator('canvas[id$="canvas"]').count(), 2);
        await dialog.getByRole('button', { name: 'Закрыть графики' }).click();
        await dialog.locator('canvas').first().waitFor({ state: 'detached' });
        assert.equal(await page.evaluate(() => window.runPython('len(plt.get_fignums())')), 0);

        const lesson = readFileSync(join(__dirname, '../examples-python-sdk2/10b_plot_log.py'), 'utf8');
        await page.evaluate(code => window.runPython(code), lesson);
        await dialog.waitFor({ state: 'visible' });
        assert.equal(await dialog.locator('canvas[id$="canvas"]').count(), 1);
        assert.equal(await page.evaluate(() => window.runPython('import os; os.stat("flight_demo.png").st_size > 1000')), true);
        await page.keyboard.press('Escape');
        await dialog.locator('canvas').first().waitFor({ state: 'detached' });
        assert.equal(await dialog.isVisible(), false);
        assert.deepEqual(errors, []);
        console.log('Matplotlib browser checks passed.');
    } finally {
        await browser.close();
    }
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
