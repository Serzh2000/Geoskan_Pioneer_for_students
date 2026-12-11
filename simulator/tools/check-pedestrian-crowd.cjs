/** Benchmark the actual three.js animation path (4 rigs and 196 VAT instances).
 * SIMULATOR_URL points to local Vite. Optional PEOPLE_QA_DIR stores the JSON and screenshot.
 */
const { chromium } = require('playwright-core');
const { mkdir, writeFile } = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

async function main() {
    const base = process.env.SIMULATOR_URL || 'http://127.0.0.1:5173/';
    const count = process.env.PEOPLE_COUNT === '300' ? 300 : 200;
    const browser = await chromium.launch({
        ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' }),
        args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--disable-background-timer-throttling']
    });
    try {
        for (const map of process.env.PEOPLE_MAP ? [process.env.PEOPLE_MAP] : ['studio', 'kudrovo']) {
            const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
            const errors = [];
            page.on('pageerror', error => errors.push(error.message));
            page.on('console', message => {
                if (message.type() === 'error') errors.push(`${message.text()} ${message.location().url}`);
            });
            try {
                const url = new URL('/modules/world/people-preview.html?crowd='+count, base);
                if (map === 'kudrovo') url.searchParams.set('map', map);
                await page.goto(url.href, { waitUntil: 'commit' });
                await page.locator('#hud[data-benchmark]').waitFor({ state: 'attached', timeout: 240000 });
                const metrics = JSON.parse(await page.locator('#hud').getAttribute('data-benchmark'));
                assert.deepEqual(errors, []);
                assert.equal(metrics.visible, count);
                assert.equal(metrics.heroes, 4);
                assert.ok(metrics.appearances >= 36, 'the test crowd should exercise different palettes');
                assert.equal(metrics.catalogModels, 120);
                assert.equal(metrics.renderedCatalogModels, 120);
                assert.equal(metrics.fallback, 0);
                assert.ok(metrics.fps > 0 && metrics.p95Ms > 0 && metrics.triangles > 0);
                console.log(JSON.stringify(metrics));
                if (process.env.PEOPLE_QA_DIR) {
                    const directory = path.resolve(process.env.PEOPLE_QA_DIR);
                    await mkdir(directory, { recursive: true });
                    await writeFile(path.join(directory, `${count}-${map}.json`), JSON.stringify(metrics, null, 2));
                    await page.screenshot({ path: path.join(directory, `${count}-${map}.png`) });
                }
            } catch (error) {
                throw new Error(`${map}: ${error.message}\n${errors.join('\n')}`, { cause: error });
            } finally {
                await page.close();
            }
        }
    } finally {
        await browser.close();
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
