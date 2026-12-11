/** Browser acceptance for the full Petersburg map in the main simulator. */
const assert = require('node:assert/strict');
const { mkdir, readFile, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { gunzipSync } = require('node:zlib');
const { chromium } = require('playwright-core');

const size = 1000;
const districts = [
    ['palace', /^Дворцовая площадь$/], ['kronstadt', /Кронштадт/],
    ['pushkin', /Пушкин/], ['kolpino', /Колпин/], ['kurortny', /Курортный/]
];
const tileAt = point => `${Math.floor(point[0] / size)}_${Math.floor(point[1] / size)}`;

function interior(rings) {
    const outer = rings[0];
    if (!outer?.length) return;
    const xs = outer.map(point => point[0]), ys = outer.map(point => point[1]);
    const west = Math.min(...xs), north = Math.min(...ys);
    const width = Math.max(...xs) - west, height = Math.max(...ys) - north;
    if (width * height < 35) return;
    for (const fx of [.5, .35, .65, .2, .8]) for (const fy of [.5, .35, .65, .2, .8]) {
        const x = west + fx * width, y = north + fy * height;
        let inside = false;
        for (const ring of rings) {
            for (let i = 1; i < ring.length; i++) {
                const [a, b] = ring[i - 1], [c, d] = ring[i];
                if ((b > y) !== (d > y) && x < a + (c - a) * (y - b) / (d - b)) inside = !inside;
            }
        }
        if (inside) return [x, y];
    }
}

function observeTiles(page) {
    const tiles = new Map(), downloaded = new Set();
    const failures = [];
    page.on('response', response => {
        const match = /\/(-?\d+_-?\d+)(?:-[\w-]+)?\.json\.gz$/.exec(new URL(response.url()).pathname);
        if (!match) return;
        const [, key] = match;
        if (!response.ok()) {
            failures.push({ key, status: response.status() });
            return;
        }
        downloaded.add(key);
        const result = response.body().then(bytes => JSON.parse((bytes[0] === 0x1f && bytes[1] === 0x8b
            ? gunzipSync(bytes) : bytes).toString('utf8'))).catch(() => undefined);
        tiles.set(key, result);
    });
    return { tiles, downloaded, failures };
}

async function openScenePanel(page) {
    const rail = page.locator('#rail-toggle-btn');
    if (await rail.getAttribute('aria-expanded') === 'false') await rail.click();
    if (!await page.locator('#manager-panel').evaluate(panel => panel.classList.contains('active'))) {
        await page.getByRole('button', { name: 'Сцена: менеджер объектов' }).click();
    }
    const library = page.locator('.scene-preset-library');
    if (await library.getAttribute('open') === null) await library.locator('summary').click();
}

async function appState(page) {
    await page.evaluate(() => {
        window.petersburgQa = () => {
            const control = window.transformControl;
            const scene = control.getHelper().parent;
            let city, drone;
            scene.traverse(object => {
                if (object.userData.presetName === 'map-petersburg' && object.userData.districtViews) city = object;
                if (!drone && object.userData.droneModel && object.userData.modelSource) drone = object;
            });
            return { control, city, drone, camera: control.camera };
        };
    });
}

async function settledDistrict(page, label, expectedTile) {
    await page.locator('#petersburg-district-view').selectOption({ label });
    await page.waitForFunction(({ size, label, expectedTile }) => {
        const { city, camera } = window.petersburgQa();
        if (!city) return false;
        const target = city.userData.districtViews.find(place => place.name === label).point;
        const eye = city.worldToLocal(camera.getWorldPosition(camera.position.clone()));
        const key = `${Math.floor(eye.x / size)}_${Math.floor(eye.y / size)}`;
        const tiles = new Set([...city.streamedSections].map(tile => tile.name.split(' · ').at(-1)));
        return eye.z > 30 && eye.z < 500 && Math.hypot(eye.x - target[0], eye.y - target[1]) < 220 &&
            tiles.has(key) && tiles.has(expectedTile) && !document.querySelector('#petersburg-tile-status').textContent;
    }, { size, label, expectedTile });
}

async function inspectHeights(page, selectedTiles, target) {
    const candidates = selectedTiles.flatMap(data => data?.buildings ?? []).map(building => {
        const point = interior(building.rings);
        const height = building.height ?? (building.levels && building.levels * 3);
        return { id: building.id, point, height, source: building.height ? 'height' : 'levels' };
    }).filter(building => building.point && building.height > 3)
        .sort((a, b) => Math.hypot(a.point[0] - target[0], a.point[1] - target[1]) -
            Math.hypot(b.point[0] - target[0], b.point[1] - target[1])).slice(0, 22);
    return page.evaluate(candidates => {
        const { control, city, camera } = window.petersburgQa();
        const Raycaster = control.getRaycaster().constructor;
        const sample = camera.position.clone();
        const direction = camera.position.clone().set(0, 0, -1).transformDirection(city.matrixWorld);
        const ground = city.localToWorld(sample.set(0, 0, 0)).z;
        const measured = [];
        for (const candidate of candidates) {
            const [x, y] = candidate.point;
            const origin = city.localToWorld(sample.set(x, y, Math.max(180, candidate.height + 35)));
            const ray = new Raycaster(origin, direction, 0, 350);
            const roof = ray.intersectObject(city).filter(hit => hit.object.userData.kudrovoShell)
                .find(hit => Math.abs((hit.point.z - ground) - candidate.height) < .05);
            if (roof) measured.push({ ...candidate, measured: Number((roof.point.z - ground).toFixed(3)) });
            if (measured.length === 3) break;
        }
        return { measured, camera: city.worldToLocal(camera.getWorldPosition(sample)).toArray(),
            loadedTiles: [...city.streamedSections].map(tile => tile.name.split(' · ').at(-1)).sort() };
    }, candidates);
}

async function accept(browser, origin, output) {
    const port = new URL(origin).port || '80';
    const context = await browser.newContext({ viewport: { width: 1380, height: 880 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const errors = [];
    const diagnostics = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
        if (['error', 'warning'].includes(message.type()) && /Петербург|petersburg|vite|net::|module/i.test(message.text())) {
            diagnostics.push(message.text());
        }
    });
    page.on('response', response => {
        if (response.status() >= 400 && /petersburg|\/modules\/environment\//i.test(response.url())) {
            diagnostics.push(`${response.status()} ${response.url()}`);
        }
    });
    page.setDefaultTimeout(80_000);
    const recorder = observeTiles(page);
    try {
        await page.addInitScript(() => {
            localStorage.setItem('geoskan_onboarding_tour_v3', 'skipped');
            localStorage.setItem('geoskan_app_theme_v1', 'light');
        });
        assert.equal((await page.goto(origin, { waitUntil: 'domcontentloaded' })).status(), 200);
        process.stdout.write(`${port}: opened simulator\n`);
        await page.locator('#app-splash').waitFor({ state: 'hidden' });
        await openScenePanel(page);
        await page.locator('#scene-preset-options').getByRole('radio', { name: /Санкт-Петербург/ }).click();
        await page.locator('#scene-preset-btn').click();
        const selector = page.locator('#petersburg-district-view');
        const loaded = await page.waitForFunction(() => {
            const status = document.getElementById('kudrovo-load-status')?.textContent;
            if (status?.includes('Не удалось')) return status;
            if (document.getElementById('petersburg-district-view')?.options.length > 1) return 'ready';
        });
        assert.equal(await loaded.jsonValue(), 'ready');
        await selector.waitFor({ state: 'visible' });
        await appState(page);
        const index = await page.evaluate(() => {
            const { city } = window.petersburgQa();
            return { count: city.userData.tileCount, bounds: city.userData.worldBounds, places: city.userData.districtViews };
        });
        assert.equal(index.count, 2488, 'The full regional index should be installed');
        assert.equal(index.places.length, 19, 'The selector should include the Palace Square and all 18 districts');
        await page.locator('#petersburg-attribution').waitFor({ state: 'visible' });

        await page.getByRole('group', { name: 'Камера', exact: true }).getByRole('button', { name: 'Земля' }).click();
        await page.waitForFunction(() => {
            const { city, camera } = window.petersburgQa();
            const [x0, y0, x1, y1] = city.userData.worldBounds;
            const height = 40 + 1.1 * Math.max(y1 - y0, (x1 - x0) / camera.aspect) /
                (2 * Math.tan(camera.fov * Math.PI / 360));
            return camera.position.z >= .98 * height && city.overviewGround.material.map?.image?.width > 0;
        });
        const overviewFile = `${port}-overview.png`;
        await page.screenshot({ path: path.join(output, overviewFile), animations: 'disabled' });
        const reports = [];
        const central = JSON.parse(await readFile(path.resolve(__dirname, '../public/assets/maps/petersburg/district.json'), 'utf8'));
        for (const [slug, pattern] of districts) {
            const place = index.places.find(place => pattern.test(place.name));
            assert.ok(place, `Missing district ${slug}`);
            const key = tileAt(place.point);
            await settledDistrict(page, place.name, key);
            const file = `${port}-${slug}.png`;
            await page.screenshot({ path: path.join(output, file), animations: 'disabled' });
            const state = await page.evaluate(() => {
                const { city, drone } = window.petersburgQa();
                return { keys: [...city.streamedSections].map(tile => tile.name.split(' · ').at(-1)),
                    drone: city.worldToLocal(drone.getWorldPosition(drone.position.clone())).toArray() };
            });
            const nearby = state.keys.filter(id => {
                const [x, y] = id.split('_').map(Number), [tx, ty] = key.split('_').map(Number);
                return Math.max(Math.abs(x - tx), Math.abs(y - ty)) <= 1;
            });
            const data = await Promise.all(nearby.map(id => recorder.tiles.get(id)));
            const heights = await inspectHeights(page, slug === 'palace' ? [central, ...data] : data, place.point);
            reports.push({ name: place.name, file, tile: key, observedCenterResponse: recorder.downloaded.has(key),
                target: place.point, drone: state.drone, ...heights });
            process.stdout.write(`${port} ${place.name}: ${state.keys.length} tiles; ${heights.measured.length} measured roofs\n`);
        }
        const report = { origin, index, overviewFile, districts: reports,
            tileErrors: recorder.failures, pageErrors: errors, diagnostics };
        await writeFile(path.join(output, `${port}-petersburg-report.json`), JSON.stringify(report, null, 2) + '\n');
        assert.deepEqual(errors, []);
        assert.deepEqual(recorder.failures, []);
        assert.ok(reports.every(item => item.observedCenterResponse && item.measured.length > 0), 'Each district should have real streamed geometry');
        assert.ok(reports.slice(1).every(item => item.loadedTiles.includes(tileAt(item.drone)) &&
            tileAt(item.drone) !== item.tile), 'The distant camera and the drone should keep their own independent tiles');
    } catch (error) {
        await page.screenshot({ path: path.join(output, `${port}-petersburg-failed.png`) }).catch(() => {});
        const state = await page.evaluate(() => {
            const app = window.petersburgQa?.();
            const select = document.getElementById('petersburg-district-view');
            return { place: select?.selectedOptions[0]?.text, camera: app?.camera?.position.toArray(),
                cityLoaded: Boolean(app?.city), tiles: app?.city?.userData.loadedTiles,
                status: document.getElementById('petersburg-tile-status')?.textContent };
        }).catch(() => ({}));
        throw new Error(`${origin} ${error.message}\n${JSON.stringify({ state, errors, diagnostics, tileErrors: recorder.failures })}`,
            { cause: error });
    } finally {
        await context.close();
    }
}

async function main([output, ...origins]) {
    if (!output || !origins.length) {
        throw new Error('Usage: node tools/check-petersburg-city.cjs OUTPUT http://127.0.0.1:5188/ [http://127.0.0.1:5197/]');
    }
    await mkdir(output, { recursive: true });
    const browser = await chromium.launch({
        ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' }),
        args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-proxy-server']
    });
    try {
        for (const origin of origins) await accept(browser, origin, output);
    } finally {
        await browser.close();
    }
}

main(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
