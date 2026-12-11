/** Exercise the two city presets via the scene panel, persisted scenes and file import. */
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');

async function main() {
    const url = process.env.SIMULATOR_URL || 'http://127.0.0.1:3014/';
    const browser = await chromium.launch({
        ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' }),
        args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader']
    });
    try {
        const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        page.setDefaultTimeout(60000);
        await page.addInitScript(() => {
            localStorage.setItem('geoskan_onboarding_tour_v3', 'skipped');
            localStorage.setItem('pioneer.graphicsQuality', 'low');
        });
        await page.goto(url, { waitUntil: 'domcontentloaded' });
        await page.locator('#app-splash').waitFor({ state: 'hidden' });
        async function checkCity(city) {
            const other = city === 'petersburg' ? 'kudrovo' : 'petersburg';
            await page.locator('#' + city + '-attribution').waitFor();
            await page.locator('#' + other + '-attribution').waitFor({ state: 'hidden' });
            await page.waitForFunction(({ city, other }) => {
                const data = JSON.parse(localStorage.getItem('pioneer_scene_session_v1') || '{}');
                return data.objects?.filter(o => o.sceneType === 'map-' + city).length === 1 &&
                    data.objects.every(o => o.sceneType !== 'map-' + other);
            }, { city, other });
        }
        async function add(city) {
            const card = page.locator('.scene-hotbar__item[data-type="map-' + city + '"]');
            if (!await card.isVisible()) await page.locator('#scene-hotbar-toggle-btn').click();
            await card.click();
            await checkCity(city);
        }
        await add('petersburg');
        const objects = await page.evaluate(() => JSON.parse(localStorage.getItem('pioneer_scene_session_v1')).objects);
        await add('kudrovo');
        await page.locator('#scene-import-input').setInputFiles({
            name: 'palace.scene.json', mimeType: 'application/json',
            buffer: Buffer.from(JSON.stringify({ format: 'pioneer-scene', version: 3, objects }))
        });
        await checkCity('petersburg');
        await page.reload({ waitUntil: 'domcontentloaded' });
        await checkCity('petersburg');
        assert.deepEqual(errors, []);
        console.log('Both city presets, OSM attribution, replacement, scene import and reload passed.');
    } finally {
        await browser.close();
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
