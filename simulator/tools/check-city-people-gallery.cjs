/** Exercises the full city catalogue against the real Vite viewer and Meshopt loader. */
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');

async function main() {
    const base = process.env.SIMULATOR_URL || 'http://127.0.0.1:5188/';
    const origin = new URL(base).origin;
    const browser = await chromium.launch({
        ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' }),
        args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader']
    });
    try {
        const page = await browser.newPage({ viewport: { width: 1100, height: 720 } });
        page.setDefaultTimeout(90000);
        const errors = [], external = [], models = new Set(), images = new Set();
        await page.route(url => /^https?:$/.test(url.protocol) && url.origin !== origin, route => {
            external.push(route.request().url());
            return route.abort();
        });
        page.on('pageerror', error => errors.push(error.message));
        page.on('response', response => {
            if (!response.ok()) return;
            const path = new URL(response.url()).pathname;
            if (/\/C\d{3}\.glb$/.test(path)) models.add(path.split('/').at(-1).slice(0, 4));
            if (/\/textures\/[^/]+\.webp$/.test(path)) images.add(path);
        });
        await page.goto(new URL('/modules/world/people-preview.html?animated', base).href, { waitUntil: 'commit' });
        const gallery = page.locator('#city-people-gallery');
        const ids = async count => {
            await page.waitForFunction(expected =>
                document.querySelector('#city-people-gallery')?.dataset.ids?.split(',').filter(Boolean).length === expected, count);
            return (await gallery.getAttribute('data-ids')).split(',');
        };
        const first = await ids(6);
        assert.deepEqual([...models].sort(), first.toSorted());
        assert.ok(images.size > 0);
        assert.match(await gallery.locator('output').textContent(), /120 из 120/);
        await gallery.getByRole('button', { name: 'Далее' }).click();
        const second = await ids(6);
        assert.ok(second.every(id => !first.includes(id)));
        assert.equal(models.size, 12);
        await page.selectOption('#gallery-sex', 'female');
        await page.selectOption('#gallery-age', 'elder');
        const selected = await ids(6);
        assert.match(await gallery.locator('output').textContent(), /15 из 120/);
        assert.ok(selected.every(id => id.startsWith('C')));
        await page.selectOption('#gallery-focus', selected[0]);
        await page.selectOption('#gallery-motion', 'run');
        await gallery.getByRole('button', { name: 'Пауза' }).click();
        await gallery.getByRole('button', { name: 'Продолжить' }).waitFor();
        await page.setViewportSize({ width: 390, height: 844 });
        await ids(2);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
        if (process.env.PEOPLE_GALLERY_ALL === '1') {
            await page.setViewportSize({ width: 1100, height: 720 });
            await page.selectOption('#gallery-sex', '');
            await page.selectOption('#gallery-age', '');
            const visited = new Set(await ids(6));
            const next = gallery.getByRole('button', { name: 'Далее' });
            while (await next.isEnabled()) {
                await next.click();
                for (const id of await ids(6)) visited.add(id);
            }
            assert.equal(visited.size, 120);
        }
        assert.deepEqual(external, []);
        assert.deepEqual(errors, []);
        console.log(JSON.stringify({ total: 120, first, second, selection: selected, modelRequests: models.size, textures: images.size }));
    } finally {
        await browser.close();
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
