/** Repeatable close-ups of the stock drone in the main application. */
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright-core');
const { parseArgs } = require('node:util');

async function main(args) {
    const { positionals: [output, label, ...portArgs], values } = parseArgs({
        args, allowPositionals: true, options: {
            mini: { type: 'boolean' }, diagnostic: { type: 'boolean' }, startup: { type: 'boolean' }
        }
    });
    if (!output || !label || (values.startup && (values.diagnostic || values.mini))) {
        throw new Error('Usage: node tools/check-drone-render.cjs OUTPUT LABEL [5188 5197] [--mini] [--diagnostic | --startup]');
    }
    await fs.mkdir(output, { recursive: true });
    const browserArgs = values.startup ? [] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
    const browser = await chromium.launch({
        ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' }),
        args: [...browserArgs, '--no-proxy-server']
    });
    const ports = portArgs.length ? portArgs : [5188];
    try {
        for (const port of ports) {
            const model = values.mini ? 'pioneer-mini2' : 'pioneer-basic';
            const origin = `http://127.0.0.1:${port}`;
            const baseName = `${label}-${port}-${model}`;
            const page = await browser.newPage({ viewport: { width: 1380, height: 900 }, deviceScaleFactor: 1 });
            page.setDefaultTimeout(55_000);
            const run = { origin, model, mode: values.startup ? 'startup' : 'close-up', status: null,
                phase: null, timingsMs: {}, errors: [], failedRequests: [] };
            const started = Date.now();
            const enter = phase => {
                run.phase = phase;
                run.timingsMs[phase] = Date.now() - started;
            };
            try {
                const requests = [];
                const assetPattern = new RegExp(`${model}(?:[-.][^/?]*?)?\\.glb(?:[?#]|$)`, 'i');
                page.on('pageerror', error => run.errors.push(error.message));
                page.on('requestfailed', request => {
                    if (request.url().startsWith(`${origin}/`)) {
                        run.failedRequests.push({ url: request.url(), type: request.resourceType(), error: request.failure()?.errorText });
                    }
                });
                page.on('response', response => {
                    if (assetPattern.test(response.url())) requests.push(response);
                });
                if (!values.startup) {
                    await page.addInitScript(() => {
                        localStorage.setItem('geoskan_onboarding_tour_v3', 'skipped');
                        localStorage.setItem('geoskan_app_theme_v1', 'dark');
                    });
                }
                enter('navigation');
                const response = await page.goto(`${origin}/`, { waitUntil: 'commit' });
                run.status = response?.status();
                assert.equal(run.status, 200);
                enter('domcontentloaded');
                await page.waitForLoadState('domcontentloaded');
                enter('app-splash');
                await page.locator('#app-splash').waitFor({ state: 'hidden' });
                enter('scene');
                await page.waitForFunction(() => Boolean(window.transformControl?.getHelper()?.parent));
                if (values.mini) {
                    await page.evaluate((model) => window.dispatchEvent(new CustomEvent('drone-model-request', { detail: { model } })), model);
                }
                enter('drone-model');
                const context = await page.evaluate(async ({ model, startup }) => {
                    const control = window.transformControl, camera = control.camera;
                    const scene = control.getHelper().parent;
                    const expires = performance.now() + 40_000;
                    let drone;
                    do {
                        scene.traverse(object => {
                            if (object.userData.droneModel === model && object.userData.modelSource?.endsWith('.blend')) drone = object;
                        });
                        if (!drone) await new Promise(resolve => setTimeout(resolve, 100));
                    } while (!drone && performance.now() < expires);
                    if (!drone) throw new Error(`GLB assembly not found for ${model}`);
                    const target = drone.getWorldPosition(camera.position.clone()).add(camera.position.clone().set(0, 0, .056));
                    const position = target.clone().add(camera.position.clone().set(.43, -.53, .31));
                    const look = camera.clone();
                    look.position.copy(position);
                    look.up.set(0, 0, 1);
                    look.lookAt(target);
                    const original = scene.onBeforeRender;
                    scene.onBeforeRender = function(renderer, stage, view, renderTarget) {
                        original.call(this, renderer, stage, view, renderTarget);
                        if (view !== camera || renderTarget) return;
                        if (!startup) {
                            view.position.copy(position);
                            view.quaternion.copy(look.quaternion);
                            view.updateMatrixWorld(true);
                        }
                        const qa = window.droneRenderQa;
                        const appRatio = renderer.getPixelRatio();
                        if (qa.ratio && appRatio !== qa.ratio) renderer.setPixelRatio(qa.ratio);
                        const gl = renderer.getContext();
                        const vendor = gl.getExtension('WEBGL_debug_renderer_info');
                        qa.frame = {
                            appRatio, pixelRatio: renderer.getPixelRatio(), devicePixelRatio, antialias: gl.getContextAttributes().antialias,
                            samples: gl.getParameter(gl.SAMPLES), buffer: [gl.drawingBufferWidth, gl.drawingBufferHeight],
                            css: [renderer.domElement.clientWidth, renderer.domElement.clientHeight],
                            gpu: vendor && gl.getParameter(vendor.UNMASKED_RENDERER_WEBGL),
                            fov: view.fov, near: view.near, far: view.far,
                            camera: view.position.toArray()
                        };
                        qa.frames++;
                    };
                    window.droneRenderQa = { frames: 0, ratio: null };
                    return { source: drone.userData.modelSource, target: startup ? null : target.toArray(),
                        position: startup ? null : position.toArray(),
                        ground: Boolean(scene.getObjectByName('Ground')) };
                }, { model, startup: Boolean(values.startup) });
                assert.equal(context.ground, true);
                if (values.startup) {
                    enter('welcome');
                    const skip = page.getByRole('button', { name: 'Пропустить', exact: true });
                    if (await skip.isVisible()) {
                        run.welcomeFile = `${baseName}-welcome.png`;
                        await page.screenshot({ path: path.join(output, run.welcomeFile), animations: 'disabled' });
                        await skip.click();
                        await skip.waitFor({ state: 'hidden' });
                    }
                }
                const scenarios = [[values.startup ? 'startup' : 'app', null],
                    ...(values.diagnostic ? [['scaled-065', .65], ['native', 1], ['supersampled', 2]] : [])];
                const captures = {};
                for (const [name, ratio] of scenarios) {
                    enter(`capture-${name}`);
                    const frames = await page.evaluate(ratio => {
                        window.droneRenderQa.ratio = ratio;
                        return window.droneRenderQa.frames;
                    }, ratio);
                    await page.waitForFunction(frames => window.droneRenderQa?.frames > frames + 2, frames);
                    const rect = await page.locator('#canvas-container > canvas').boundingBox();
                    assert.ok(rect && rect.width > 580 && rect.height > 450, 'The main scene canvas should be visible');
                    const width = 620, height = 460;
                    const clip = values.startup ? null : {
                        x: Math.floor(rect.x + (rect.width - width) / 2), y: Math.floor(rect.y + (rect.height - height) / 2), width, height
                    };
                    const file = `${baseName}-${name}.png`;
                    await page.screenshot({ path: path.join(output, file), ...(clip && { clip }), animations: 'disabled' });
                    captures[name] = { file, clip, ...await page.evaluate(() => ({
                        ...window.droneRenderQa.frame,
                        quality: localStorage.getItem('pioneer.graphicsQuality') || 'auto',
                        qualityStatus: document.getElementById('graphics-quality-status')?.textContent
                    })) };
                }
                enter('verify-glb');
                const asset = requests.at(-1);
                assert.ok(asset?.ok(), 'Expected successful GLB request for the shown drone');
                const sha256 = crypto.createHash('sha256').update(await asset.body()).digest('hex');
                assert.deepEqual(run.errors, []);
                enter('complete');
                const report = { ...run, ...context, asset: new URL(asset.url()).pathname, sha256, captures };
                const suffix = values.startup ? '-startup' : '';
                await fs.writeFile(path.join(output, `${baseName}${suffix}.json`), JSON.stringify(report, null, 2) + '\n');
                console.log(JSON.stringify(report));
            } catch (error) {
                const failure = { ...run, error: error.message, browserUrl: page.url(), elapsedMs: Date.now() - started };
                const suffix = values.startup ? '-startup' : '';
                await fs.writeFile(path.join(output, `${baseName}${suffix}-failure.json`), JSON.stringify(failure, null, 2) + '\n');
                throw error;
            } finally {
                await page.close();
            }
        }
    } finally {
        await browser.close();
    }
}

main(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
