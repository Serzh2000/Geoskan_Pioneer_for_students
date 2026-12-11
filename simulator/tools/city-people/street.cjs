/** Capture a passing pair from the normal Kudrovo scene and measure page frame intervals. */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright-core');

const simulator = process.env.SIMULATOR_URL || 'http://127.0.0.1:5188/';
const quality = 'medium';
const viewport = { width: 1380, height: 860 };
const warmupMs = 3000;
const sampleMs = 5000;

async function main() {
    const destination = process.argv[2];
    if (!destination) throw new Error('Usage: node tools/city-people/street.cjs <output-directory>');
    const output = path.resolve(destination);
    await fs.mkdir(output, { recursive: true });
    const browser = await chromium.launch({
        ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' }),
        args: process.platform === 'win32' ? ['--enable-gpu', '--use-angle=d3d11'] : ['--enable-gpu']
    });
    try {
        const page = await browser.newPage({ viewport });
        page.setDefaultTimeout(90000);
        const errors = [];
        const assets = new Set();
        page.on('pageerror', error => errors.push(error.message));
        page.on('response', response => {
            const pathName = new URL(response.url()).pathname;
            if (response.ok() && /\/UBC_\w+\.glb$/.test(pathName)) assets.add(path.posix.basename(pathName));
        });
        await page.addInitScript(preset => {
            performance.setResourceTimingBufferSize(5000);
            localStorage.setItem('geoskan_onboarding_tour_v3', 'skipped');
            localStorage.setItem('pioneer.graphicsQuality', preset);
        }, quality);
        await page.goto(simulator, { waitUntil: 'domcontentloaded' });
        await page.locator('#app-splash').waitFor({ state: 'hidden' });
        const card = page.locator('.scene-hotbar__item[data-type="map-kudrovo"]');
        if (!(await card.isVisible())) await page.locator('#scene-hotbar-toggle-btn').click();
        await card.click();
        await page.locator('#kudrovo-attribution').waitFor();
        await page.keyboard.press('Escape');

        await page.evaluate(async () => {
            // Vite can append a timestamp to the module the application imported.
            // Importing the bare URL would give the inspector a second, uninitialized scene.
            const deadline = performance.now() + 20_000;
            async function liveModule(pathname, ready) {
                while (performance.now() < deadline) {
                    const loaded = performance.getEntriesByType('resource').reverse()
                        .map(entry => entry.name)
                        .filter(url => new URL(url).pathname === pathname);
                    for (const url of new Set(loaded)) {
                        const module = await import(url).catch(() => undefined);
                        if (module && ready(module)) return module;
                    }
                    await new Promise(resolve => setTimeout(resolve, 100));
                }
                throw new Error(`The simulator did not initialize ${pathname}`);
            }
            const [core, mode, physics] = await Promise.all([
                liveModule('/modules/scene/core/scene-init.ts', module => module.scene && module.renderer && module.controls),
                liveModule('/modules/scene/core/camera-mode-state.ts', module => module.setCameraMode),
                liveModule('/modules/physics/sim-clock.ts', module => module.simClock)
            ]);
            const { scene, camera, renderer, controls } = core;
            const { setCameraMode, setFreeCameraSubMode } = mode;
            const { simClock } = physics;
            let map;
            scene.traverse(child => { if (child.updateStreetWalkers) map = child; });
            if (!map) throw new Error('Kudrovo scene missing');
            const time = simClock(), eye = camera.position.clone();
            const originX = -385, originY = -245;
            const distance = point => Math.hypot(point.x - originX, point.y - originY);
            const solids = [];
            map.streetSolidsNear(time, originX, originY, 700, solids);
            const candidates = solids.filter(actor => actor.round && actor.z1 > 1.2)
                .sort((left, right) => distance(left) - distance(right));
            let pair = [];
            for (const actor of candidates.slice(0, 100)) {
                eye.set(actor.x, actor.y, 2.15);
                map.updateStreetWalkers(time, map.localToWorld(eye.clone()), 0);
                const adults = map.children.filter(child => child.userData.activity === 'couple' &&
                    child.userData.profile === 'Adult' && child.position.distanceTo(eye) < 9);
                const first = adults.find(left => adults.some(right => left !== right &&
                    left.position.distanceTo(right.position) < 1.2));
                if (!first) continue;
                const second = adults.find(child => child !== first && child.position.distanceTo(first.position) < 1.2);
                pair = [first, second];
                break;
            }
            if (pair.length !== 2) throw new Error('No nearby adult couple found in Kudrovo');

            camera.userData.preserveOrbitOnEntry = true;
            setCameraMode('free');
            setFreeCameraSubMode('orbit');
            camera.up.set(0, 0, 1);
            camera.fov = 51;
            camera.updateProjectionMatrix();
            const aim = camera.position.clone();
            const position = camera.position.clone();
            function followPair() {
                if (pair.every(actor => actor.parent === map)) {
                    aim.copy(pair[0].position).lerp(pair[1].position, .5).setZ(.92);
                    const angle = pair[0].rotation.z + .56;
                    position.set(aim.x + Math.cos(angle) * 4.6, aim.y + Math.sin(angle) * 4.6, 1.69);
                    camera.position.copy(map.localToWorld(position));
                    controls.target.copy(map.localToWorld(aim));
                    controls.syncSphericalFromCamera();
                    controls.update();
                }
                requestAnimationFrame(followPair);
            }
            followPair();
            window.pilotStreet = { map, camera, renderer, controls, pair };
        });
        await page.waitForFunction(() => window.pilotStreet?.pair.every(actor => actor.visible && actor.userData.animatedPedestrian));

        const report = await page.evaluate(async ({ warmupMs, sampleMs, quality }) => {
            const { map, camera, renderer, controls, pair } = window.pilotStreet;
            const gl = renderer.getContext(), extension = gl.getExtension('WEBGL_debug_renderer_info');
            const device = gl.getParameter(extension?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
            await new Promise(resolve => setTimeout(resolve, warmupMs));
            const frames = [];
            await new Promise(resolve => {
                requestAnimationFrame(start => {
                    let last = start;
                    function sample(now) {
                        frames.push(now - last);
                        last = now;
                        if (now - start < sampleMs) requestAnimationFrame(sample);
                        else resolve();
                    }
                    requestAnimationFrame(sample);
                });
            });
            const elapsedMs = frames.reduce((total, interval) => total + interval, 0);
            const sorted = frames.toSorted((a, b) => a - b);
            let actors = 0, skinned = 0;
            for (const child of map.children) {
                if (child.visible && child.userData.resident) actors++;
                if (child.visible && child.userData.animatedPedestrian) skinned++;
            }
            return {
                device, method: 'requestAnimationFrame on the full simulator page, following an adult couple',
                quality, warmupMs, sampleMs, elapsedMs, frames: frames.length,
                fps: frames.length * 1000 / elapsedMs, p50Ms: sorted[Math.floor(sorted.length / 2)],
                activeStreetActors: actors, activeSkinnedActors: skinned,
                viewport: [innerWidth, innerHeight], devicePixelRatio,
                renderCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles,
                camera: camera.position.toArray(), target: controls.target.toArray(),
                pair: pair.map(actor => ({ identity: actor.userData.resident, activity: actor.userData.activity,
                    position: actor.position.toArray(), skinned: !!actor.userData.animatedPedestrian }))
            };
        }, { warmupMs, sampleMs, quality });
        assert.ok(report.pair.every(actor => actor.skinned), 'Pair left the detailed render range');
        assert.ok(assets.size > 0, 'No UBC assets were loaded');
        assert.deepEqual(errors, []);
        await page.screenshot({ path: path.join(output, 'street.png') });
        const result = { ...report, assets: [...assets].sort(), errors };
        await fs.writeFile(path.join(output, 'street-report.json'), JSON.stringify(result, null, 2) + '\n');
        console.log(JSON.stringify(result));
    } finally {
        await browser.close();
    }
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
