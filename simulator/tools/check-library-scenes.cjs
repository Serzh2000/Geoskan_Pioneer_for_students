/** Open a project in each editor from the actual examples dialog, starting every time in a saved, unrelated scene. */
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright-core');
const url = process.env.SIMULATOR_URL || 'http://127.0.0.1:3014/';
const samples = [
    ['pioneer-basic', 'lua', '@tutorial/barometer.lua'],
    ['pioneer-basic', 'blocks', '08_practice/practice_gnss_fix.json'],
    ['pioneer-mini2', 'blocks-bricks', '05_sensors/02_ranger.xml'],
    ['pioneer-basic', 'python', 'get_telemetry/GET_local_position.py'],
    ['pioneer-mini2', 'python-sdk2', 'sdk2_02_takeoff_land.py'],
    ['pioneer-mini2', 'python-sdk2', 'swarm/swarm_02_ping_pong_ping.py']
];

async function openExample(page, model, set, path) {
    await page.locator('#open-example-wizard').click();
    const wizard = page.locator('#example-wizard');
    await wizard.locator('#example-model').selectOption(model);
    await wizard.locator('#example-language').selectOption(set);
    await wizard.getByRole('searchbox').fill(path);
    const card = wizard.locator('.example-card');
    try { await card.click(); }
    catch (error) { throw new Error(path + ': ' + await wizard.locator('#example-status').innerText(), { cause: error }); }
    await wizard.getByRole('button', { name: 'Открыть пример и сцену' }).click();
    try { await wizard.waitFor({ state: 'hidden' }); }
    catch (error) { throw new Error(path + ': ' + await wizard.locator('#example-status').innerText(), { cause: error }); }
}

async function checkSwarmRoster(page, roster) {
    try {
        // The roster is inside a closed sidebar panel until the user selects «Рой».
        await roster.nth(1).waitFor({ state: 'attached', timeout: 10_000 });
        assert.equal(await roster.count(), 2);
    } catch (cause) {
        const state = await page.evaluate(() => ({
            editor: document.querySelector('#editor-document-name').textContent,
            roster: document.querySelector('#drone-list').textContent,
            poses: JSON.parse(localStorage.getItem('pioneer_scene_session_v1')).drones,
            swarm: window.swarm_units?.()
        }));
        throw new Error('Expected exactly two swarm participants: ' + JSON.stringify(state), { cause });
    }
}

async function check() {
    const browser = await chromium.launch({
        ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' }),
        args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
    });
    try {
        const page = await browser.newPage({ viewport: { width: 1350, height: 900 } });
        page.setDefaultTimeout(90_000);
        await page.addInitScript(() => {
            localStorage.setItem('geoskan_onboarding_tour_v3', 'skipped');
            localStorage.setItem('geoskan_sidebar_active_panel_v1', 'editor-panel');
            localStorage.setItem('pioneer_scene_session_v1', JSON.stringify({ version: 1, savedAt: 1,
                objects: [{ sceneType: 'flag', position: { x: 31, y: -37, z: 0 },
                    rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } }],
                drones: { drone_1: { x: 14, y: -14, z: 0, pitch: 0, roll: 0, yaw: 0 } } }));
        });
        assert.equal((await page.goto(url, { waitUntil: 'commit' })).status(), 200);
        await page.locator('#open-example-wizard').waitFor({ state: 'attached' });
        await page.locator('#app-splash').waitFor({ state: 'hidden' });
        const original = await page.evaluate(() => JSON.parse(localStorage.getItem('pioneer_scene_session_v1')).objects);
        const previousScene = Buffer.from(JSON.stringify({ format: 'pioneer-scene', version: 3, objects: original }));
        const selectedSamples = process.env.SWARM_ONLY ? samples.slice(-1) : samples;
        for (const [index, [model, set, path]] of selectedSamples.entries()) {
            if (index > 0) {
                await page.locator('#scene-import-input').setInputFiles({ name: 'other.scene.json', mimeType: 'application/json', buffer: previousScene });
                await page.waitForFunction(() => JSON.parse(localStorage.getItem('pioneer_scene_session_v1')).objects
                    .some(o => o.sceneType === 'flag' && o.position.x === 31));
            }
            await openExample(page, model, set, path);
            // The ordinary session writer serializes live objects, including their transforms, through the scene manager.
            await page.waitForFunction(() => {
                const scene = JSON.parse(localStorage.getItem('pioneer_scene_session_v1') || '{}');
                return scene.objects?.length && scene.objects.every(o => !(o.sceneType === 'flag' && o.position.x === 31))
                    && scene.drones.drone_1.x === 0 && scene.drones.drone_1.y === 0;
            });
            const objects = await page.evaluate(() => JSON.parse(localStorage.getItem('pioneer_scene_session_v1')).objects.map(o => o.sceneType));
            if (path.includes('gnss')) assert.ok(objects.includes('map-kudrovo'), path + ': спутниковая карта отсутствует');
            console.log(JSON.stringify({ model, set, path, objects }));
        }
        const roster = page.locator('#drone-list [role=option]');
        await checkSwarmRoster(page, roster);
        assert.equal(await roster.first().getAttribute('aria-selected'), 'true');
        const checkCode = async file => {
            await page.locator('#editor-panel .editor-file-menu summary').click();
            const download = page.waitForEvent('download');
            await page.locator('#download-code-btn').click();
            const actual = await readFile(await (await download).path(), 'utf8');
            const expected = await readFile(path.join('examples-python-swarm', file), 'utf8');
            assert.equal(actual.replace(/\r\n/g, '\n'), expected.replace(/\r\n/g, '\n'));
        };
        await checkCode('swarm_02_ping_pong_ping.py');
        await page.getByRole('button', { name: 'Рой дронов', exact: true }).click();
        await roster.nth(1).click();
        await page.getByRole('button', { name: 'Код', exact: true }).click();
        await checkCode('swarm_02_ping_pong_pong.py');
        await openExample(page, 'pioneer-mini2', 'python-sdk2', 'swarm/swarm_02_ping_pong_pong.py');
        await checkSwarmRoster(page, roster);
        assert.equal(await roster.nth(1).getAttribute('aria-selected'), 'true');
        const peerId = await roster.nth(1).getAttribute('data-drone-id');
        await page.waitForFunction(id => Boolean(JSON.parse(localStorage.getItem('pioneer_scene_session_v1')).drones[id]),
            peerId, { timeout: 10_000 });
        const poses = await page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('pioneer_scene_session_v1')).drones));
        assert.equal(poses.length, 2);
        assert.ok(Math.hypot(poses[0].x - poses[1].x, poses[0].y - poses[1].y) > .2);
        console.log('The swarm pair shares the scene and retains both programs and the selected board.');
    } finally {
        await browser.close();
    }
}

check().catch(error => { console.error(error); process.exitCode = 1; });
