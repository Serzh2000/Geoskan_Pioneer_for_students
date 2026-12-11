/** Verify both city modes through the simulator's scene panel. Run against local Vite. */
const assert = require('node:assert/strict');
const { mkdir } = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require('playwright-core');

const markerFixture = [
    { sceneType: 'aruco', value: '17', position: { x: 278, y: 1113, z: .02 } },
    { sceneType: 'apriltag', value: '23', position: { x: 281, y: 1114, z: .02 } },
].map(marker => ({ ...marker, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } }));

async function readWorld(page) {
    return page.evaluate(async () => {
        // Use the very same ES module URL as the app in case Vite has attached an HMR timestamp.
        const sources = performance.getEntriesByType('resource');
        const entry = sources.findLast(r => new URL(r.name).pathname.endsWith('/modules/environment/index.ts'));
        if (!entry) return null;
        const { activeSceneLandscape, envGroup } = await import(entry.name);
        const map = activeSceneLandscape();
        if (!map || map.userData.presetName !== 'map-kudrovo') return null;
        const markers = envGroup.children.filter(o => ['ArUco', 'AprilTag'].includes(o.userData.markerKind))
            .map(o => ({ kind: o.userData.markerKind, value: String(o.userData.value), x: o.position.x, y: o.position.y }));
        const ordinary = map.children.filter(o => typeof o.userData.resident === 'string');
        const pilotGroup = map.children.find(o => o.children.some(c => Number.isInteger(c.userData.pilotPersonId)));
        const pilot = pilotGroup?.children.filter(o => Number.isInteger(o.userData.pilotPersonId)) ?? [];
        const pose = o => ({ id: o.userData.pilotPersonId ?? o.uuid, activity: o.userData.activity,
            visible: o.visible, x: o.position.x, y: o.position.y });
        return { markers, mapMarkers: map.children.filter(o => o.userData.markerKind === 'ArUco').length,
            pilot: pilot.map(pose), ordinary: ordinary.map(pose),
            cars: pilotGroup?.children.filter(o => Number.isInteger(o.userData.pilotVehicleId)).length ?? 0 };
    });
}

async function waitForWorld(page, description, matches) {
    const until = Date.now() + 60000;
    let state;
    do {
        state = await readWorld(page);
        if (state && matches(state)) return state;
        await delay(250);
    } while (Date.now() < until);
    throw new Error(`${description}: ${JSON.stringify(state)}`);
}

async function checkMode(browser, base, pilotEnabled, output) {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: Number(process.env.CITY_QA_DPR || 1) });
    const mode = pilotEnabled ? 'pilot' : 'default';
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(60000);
    try {
        await page.addInitScript(() => {
            localStorage.setItem('geoskan_onboarding_tour_v3', 'skipped');
            localStorage.setItem('pioneer.graphicsQuality', 'low');
        });
        const url = new URL('/', base);
        if (pilotEnabled) url.searchParams.set('pedestrianPilot', '1');
        await page.goto(url.href, { waitUntil: 'commit' });
        await page.locator('#app-splash').waitFor({ state: 'hidden' });
        await page.getByRole('button', { name: 'Сцена: менеджер объектов' }).press('Enter');

        // Place ordinary markers in the district with the same scene-file input the UI uses.
        await page.locator('#scene-import-input').setInputFiles({
            name: 'kudrovo-scene-markers.json', mimeType: 'application/json',
            buffer: Buffer.from(JSON.stringify({ format: 'pioneer-scene', version: 3, objects: markerFixture })),
        });
        const markerFocus = page.locator('.scene-tree-row').filter({ has: page.getByText('знач. 17', { exact: true }) })
            .getByRole('button', { name: 'Навести камеру: ArUco маркер', exact: true });
        await markerFocus.waitFor();
        await page.getByText('Готовые полигоны', { exact: true }).click();
        await page.getByRole('radio', { name: /^Кудрово/ }).click();
        await page.getByRole('button', { name: 'Добавить «Кудрово»', exact: true }).click();
        await page.locator('#kudrovo-attribution').waitFor();
        await markerFocus.click();

        const initial = await waitForWorld(page, `${mode} residents near the camera`, state =>
            pilotEnabled ? state.pilot.length === 30 && state.pilot.some(p => p.visible) : state.ordinary.some(p => p.visible));
        const residents = state => pilotEnabled ? state.pilot : state.ordinary;
        const visible = new Map(residents(initial).filter(p => p.visible).map(p => [p.id, p]));
        const moved = people => people.filter(p => {
            const previous = visible.get(p.id);
            return p.visible && previous && Math.hypot(p.x - previous.x, p.y - previous.y) >= .08;
        });
        const current = await waitForWorld(page, `${mode} residents advanced`, state => moved(residents(state)).length > 0);
        assert.deepEqual(current.markers, [
            { kind: 'ArUco', value: '17', x: 278, y: 1113 }, { kind: 'AprilTag', value: '23', x: 281, y: 1114 },
        ]);
        assert.equal(current.mapMarkers, 4);
        if (pilotEnabled) {
            assert.deepEqual(current.pilot.map(p => p.id).sort((a, b) => a - b), Array.from({ length: 30 }, (_, i) => i));
            assert.equal(new Set(current.pilot.map(p => p.activity)).size, 10);
            assert.equal(current.cars, 2);
            assert.equal(current.ordinary.length, 0);
        } else {
            assert.equal(current.pilot.length, 0);
            assert.equal(current.cars, 0);
        }
        assert.deepEqual(errors, []);
        const result = { mode, markers: current.markers.length, mapMarkers: current.mapMarkers, pilot: current.pilot.length,
            ordinary: current.ordinary.length, moved: moved(residents(current)).length };
        if (!pilotEnabled && process.env.CITY_QA_DPR) {
            result.resolution = await page.evaluate(async () => {
                const source = name => performance.getEntriesByType('resource').findLast(r => new URL(r.name).pathname.endsWith(name)).name;
                const {setQualitySetting, getQualityTier, canvasPixelRatio} = await import(source('/scene/core/quality.ts'));
                const {renderer} = await import(source('/scene/core/scene-init.ts'));
                const sizes = {};
                for (const profile of ['low','medium','high','auto']) {
                    setQualitySetting(profile);
                    for (let i=0;i<4;i++) await new Promise(requestAnimationFrame);
                    const canvas=renderer.domElement, rect=canvas.getBoundingClientRect();
                    sizes[profile] = { css:[rect.width,rect.height], buffer:[canvas.width,canvas.height],
                        expected:canvasPixelRatio(getQualityTier(),devicePixelRatio,rect.width*rect.height) };
                }
                return sizes;
            });
            for (const sample of Object.values(result.resolution)) {
                for (let axis=0;axis<2;axis++) assert.ok(Math.abs(sample.buffer[axis] - sample.css[axis]*sample.expected) < 4,
                    'Canvas buffer must follow the selected quality at the actual CSS viewport size');
            }
        }
        console.log(JSON.stringify(result));
        if (output) await page.screenshot({ path: path.join(output, 'kudrovo-scene-' + mode + '.png') });
    } catch (error) {
        if (output) await page.screenshot({ path: path.join(output, 'kudrovo-scene-' + mode + '-failure.png') }).catch(() => {});
        const status = await page.locator('#kudrovo-load-status').textContent({ timeout: 1000 }).catch(() => '');
        throw new Error(`${mode}: ${error.message}\n${[status, ...errors].filter(Boolean).join('\n')}`, { cause: error });
    } finally {
        await page.close();
    }
}

async function main() {
    const base = process.env.SIMULATOR_URL || 'http://127.0.0.1:5188/';
    const output = process.env.PEOPLE_QA_DIR;
    if (output) await mkdir(output, { recursive: true });
    const browser = await chromium.launch({
        ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' }),
        args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'],
    });
    try {
        for (const enabled of [true, false]) {
            try { await checkMode(browser, base, enabled, output); }
            catch (error) { console.error(error); process.exitCode = 1; }
        }
    } finally {
        await browser.close();
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
