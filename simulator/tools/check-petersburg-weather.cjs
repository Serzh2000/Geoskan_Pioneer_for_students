/** Weather acceptance in the main simulator, using the district selector and environment controls. */
const assert = require('node:assert/strict');
const { mkdir, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright-core');

const districts = [['palace', /^Дворцовая площадь$/], ['pushkin', /Пушкин/], ['kolpino', /Колпин/]];

async function loadCity(page, origin) {
    await page.addInitScript(() => {
        localStorage.setItem('geoskan_onboarding_tour_v3', 'skipped');
        localStorage.setItem('geoskan_app_theme_v1', 'light');
        localStorage.setItem('geoskan_atmosphere_v1', JSON.stringify({ mode: 'theme', hour: 12, season: 'summer', weather: 'clear', auto: false }));
    });
    assert.equal((await page.goto(origin, { waitUntil: 'domcontentloaded' })).status(), 200);
    await page.locator('#app-splash').waitFor({ state: 'hidden' });
    const rail = page.locator('#rail-toggle-btn');
    if (await rail.getAttribute('aria-expanded') === 'false') await rail.click();
    const panel = page.locator('#manager-panel');
    if (!await panel.evaluate(node => node.classList.contains('active'))) {
        await page.getByRole('button', { name: 'Сцена: менеджер объектов' }).click();
    }
    const library = page.locator('.scene-preset-library');
    if (await library.getAttribute('open') === null) await library.locator('summary').click();
    await page.locator('#scene-preset-options').getByRole('radio', { name: /Санкт-Петербург/ }).click();
    await page.locator('#scene-preset-btn').click();
    await page.getByRole('combobox', { name: 'Район Петербурга' }).waitFor();
    await page.evaluate(() => {
        window.petersburgWeatherQa = () => {
            const control = window.transformControl;
            const scene = control.getHelper().parent;
            let city;
            scene.traverse(object => {
                if (object.userData.presetName === 'map-petersburg' && object.userData.districtViews) city = object;
            });
            return { city, scene, camera: control.camera };
        };
    });
}

async function focusMapOverview(page) {
    await page.getByRole('group', { name: 'Камера', exact: true }).getByRole('button', { name: 'Земля' }).evaluate(button => button.click());
    await page.waitForFunction(() => {
        const { city, camera } = window.petersburgWeatherQa();
        if (!city) return false;
        const [x0, y0, x1, y1] = city.userData.worldBounds;
        const height = 40 + 1.1 * Math.max(y1 - y0, (x1 - x0) / camera.aspect) /
            (2 * Math.tan(camera.fov * Math.PI / 360));
        return camera.position.z >= .98 * height && city.overviewGround.material.map?.image?.width > 0;
    });
}

async function focusDistrict(page, pattern) {
    const select = page.getByRole('combobox', { name: 'Район Петербурга' });
    const labels = await select.locator('option').allTextContents();
    const label = labels.find(name => pattern.test(name));
    assert.ok(label, `District missing: ${pattern}`);
    await select.selectOption({ label });
    await page.waitForFunction(name => {
        const { city, camera } = window.petersburgWeatherQa();
        const target = city?.userData.districtViews.find(place => place.name === name)?.point;
        if (!target) return false;
        const eye = city.worldToLocal(camera.getWorldPosition(camera.position.clone()));
        const key = `${Math.floor(target[0] / 1000)}_${Math.floor(target[1] / 1000)}`;
        const targetTileLoaded = [...city.streamedSections].some(tile => tile.name.endsWith(` · ${key}`));
        return eye.z > 130 && eye.z < 200 && Math.hypot(eye.x - target[0], eye.y - target[1]) < 220 &&
            targetTileLoaded && !document.querySelector('#petersburg-tile-status').textContent;
    }, label);
    return label;
}

async function captureWeather(page, output, file, expected) {
    const state = await page.evaluate(() => {
        const { scene, camera } = window.petersburgWeatherQa();
        const weather = scene.getObjectByName('Погода');
        const clouds = weather?.getObjectByName('Облака');
        if (!weather || !clouds) throw new Error('Weather effects were not initialized');
        const active = Boolean(weather?.visible);
        return {
            camera: camera.position.toArray(),
            clouds: active && clouds?.visible ? clouds.children.filter(bank => bank.visible).length : 0,
            rain: active && weather.children.some(node => node.isLineSegments && node.visible),
            snow: active && weather.children.some(node => node.isPoints && node.visible),
        };
    });
    await page.screenshot({ path: path.join(output, file), animations: 'disabled' });
    const { camera, ...effects } = state;
    assert.deepEqual(effects, expected, file);
    return { file, camera, ...effects };
}

async function accept(browser, origin, output) {
    const port = new URL(origin).port || '80';
    const page = await browser.newPage({ viewport: { width: 1380, height: 880 }, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(80_000);
    const clear = { clouds: 0, rain: false, snow: false };
    const captures = [];
    try {
        await loadCity(page, origin);
        console.log(`${port}: loaded Saint Petersburg`);
        await focusMapOverview(page);
        for (const [slug, pattern] of districts) {
            const district = await focusDistrict(page, pattern);
            captures.push({ district, ...await captureWeather(page, output, `${port}-${slug}.png`, clear) });
            console.log(`${port}: ${district} has a clear view`);
        }

        await focusDistrict(page, districts[0][1]);
        const environment = page.getByRole('button', { name: 'Окружение', exact: true });
        const toggleEnvironment = () => environment.evaluate(button => button.click());
        const weather = page.getByRole('radiogroup', { name: 'Погода' });
        const setWeather = async name => {
            const radio = weather.getByRole('radio', { name, exact: true });
            await radio.evaluate(button => button.click());
            assert.equal(await radio.getAttribute('aria-checked'), 'true');
        };

        await toggleEnvironment();
        await setWeather('Облачно');
        await toggleEnvironment();
        captures.push(await captureWeather(page, output, `${port}-clouds.png`, { ...clear, clouds: 14 }));

        // Rain and snow particles are simulated near ground level.
        await page.getByRole('group', { name: 'Камера', exact: true }).getByRole('button', { name: 'Дрон', exact: true }).evaluate(button => button.click());
        await page.waitForFunction(() => window.transformControl.camera.position.z < 35);
        await toggleEnvironment();
        await setWeather('Дождь');
        await toggleEnvironment();
        captures.push(await captureWeather(page, output, `${port}-rain.png`, { ...clear, clouds: 18, rain: true }));

        await toggleEnvironment();
        await page.getByRole('radiogroup', { name: 'Сезон' }).getByRole('radio', { name: 'Зима' }).evaluate(button => button.click());
        await setWeather('Снег');
        await toggleEnvironment();
        captures.push(await captureWeather(page, output, `${port}-snow.png`, { ...clear, clouds: 18, snow: true }));

        await toggleEnvironment();
        await setWeather('Ясно');
        await toggleEnvironment();
        await focusDistrict(page, districts[0][1]);
        captures.push(await captureWeather(page, output, `${port}-clear-return.png`, clear));
        console.log(`${port}: cloudy, rain, snow and return to clear passed`);
        assert.deepEqual(errors, []);
    } finally {
        const scripts = await page.evaluate(() => [...document.scripts].map(script => script.src).filter(Boolean)).catch(() => []);
        await writeFile(path.join(output, `${port}-weather-report.json`), JSON.stringify({ origin, scripts, captures, errors }, null, 2) + '\n');
        await page.close();
    }
}

async function main([output, origin]) {
    if (!output || !origin) throw new Error('Usage: node tools/check-petersburg-weather.cjs OUTPUT http://127.0.0.1:5188/');
    await mkdir(output, { recursive: true });
    const browser = await chromium.launch({
        ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' }),
        args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-proxy-server'],
    });
    try {
        await accept(browser, origin, output);
    } finally {
        await browser.close();
    }
}

main(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
