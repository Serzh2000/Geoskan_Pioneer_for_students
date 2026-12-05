/**
 * Real guest UI, WebGL camera, Python SDK 1 and locally served Pyodide.
 * Run against a local build with SIMULATOR_URL and, optionally, CHROMIUM_PATH.
 * Delay NumPy on the first check and suspend the renderer during the second.
 * Pass --ordinary to measure two flights without either injected delay.
 */
const assert = require('node:assert/strict');
const { setTimeout: sleep } = require('node:timers/promises');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

const url = new URL(process.env.SIMULATOR_URL || 'http://127.0.0.1:3016/');
const stress = !process.argv.includes('--ordinary');
const slowMs = 25_000;
const pauseMs = 22_000;
const seconds = ms => (ms / 1000).toFixed(1);

async function main() {
    assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname), 'Use a local test server');
    const browser = await chromium.launch({
        ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' }),
        args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader']
    });
    const errors = [];
    let releaseWheel;
    const firstCheck = new Promise(resolve => { releaseWheel = resolve; });
    let numpyRequests = 0;
    let pillowRequests = 0;
    let paused = false;
    let numpyStatus;
    let page;
    try {
        const context = await browser.newContext({ viewport: { width: 1200, height: 800 }, serviceWorkers: 'block' });
        await context.routeWebSocket('**/*', socket => socket.close());
        await context.route('**/*', async route => {
            const request = route.request(), resource = new URL(request.url());
            if (resource.origin !== url.origin || !['GET', 'HEAD'].includes(request.method())) return route.abort();
            if (resource.pathname === '/__test_suspend_tab') {
                // This intercepted synchronous GET suspends the renderer
                // without burning CPU or sending anything to the server.
                paused = true;
                console.log(`Pausing the renderer for ${seconds(pauseMs)} s`);
                await sleep(pauseMs);
                return route.fulfill({ status: 204 });
            }
            if (/\/pillow-[^/]+\.whl$/i.test(resource.pathname)) pillowRequests++;
            if (/\/numpy-[^/]+\.whl$/.test(resource.pathname) && ++numpyRequests === 1 && stress) {
                // A prefetch may start when the lesson opens. Keep even that request
                // pending until 25 s after the learner actually starts the check.
                await firstCheck;
                console.log(`Delaying ${resource.pathname} for ${seconds(slowMs)} s`);
                await sleep(slowMs, undefined, { ref: false });
                if (page.isClosed()) return;
                numpyStatus = await page.locator('[data-quest-check]').textContent();
                console.log(numpyStatus);
            }
            return route.continue();
        });
        page = await context.newPage();
        page.setDefaultTimeout(30_000);
        page.on('pageerror', error => errors.push(error.message));
        await page.addInitScript(() => {
            localStorage.setItem('geoskan_onboarding_tour_v3', 'skipped');
            localStorage.setItem('geoskan_sidebar_active_panel_v1', 'editor-panel');
            localStorage.setItem('pioneer.graphicsQuality', 'low');
            // Unlock the lesson through its predecessor. The target itself
            // has never been attempted, so the prediction and check still run.
            localStorage.setItem('pioneer:learning:progress:v1:python', JSON.stringify({
                currentId: 'academy-151', completed: ['academy-124']
            }));
        });
        assert.equal((await page.goto(url.href, { waitUntil: 'domcontentloaded' })).status(), 200);
        await page.locator('#app-splash').waitFor({ state: 'hidden' });
        await page.locator('#sidebar-guide-btn').click();
        await page.locator('[data-choice="basic-sdk1"]').click();
        await page.locator('[data-nudge="skip"]').click();
        const hud = page.locator('#quest-hud');
        await hud.getByText('Красная маска', { exact: true }).waitFor();
        const next = hud.locator('[data-quest-next]');
        for (let i = 0; i < 12 && await next.isVisible(); i++) {
            const previous = await hud.locator('.quest-card__label').textContent();
            await next.click();
            await page.waitForFunction(prev => document.querySelector('#quest-hud .quest-card__label')?.textContent !== prev, previous);
        }
        await hud.locator('[data-quest-predict="1"]').click();

        // Complete the actual starter as a learner would; the single
        // substitution yields the reference program supplied by the lesson.
        const editor = page.locator('#editor-panel.active .monaco-editor .view-lines').first();
        await editor.click({ position: { x: 32, y: 18 } });
        await page.keyboard.press('Control+Home');
        await page.keyboard.press('Control+f');
        await page.keyboard.insertText('___');
        await page.keyboard.press('Enter');
        await page.keyboard.press('Escape');
        await page.keyboard.insertText('inRange');
        await page.waitForFunction(() => document.querySelector('#editor-panel .view-lines')
            ?.textContent.includes('cv2.inRange('), undefined, { timeout: 6000 });
        const check = hud.locator('[data-quest-check]');
        const terminal = page.locator('#terminal-console-stream');
        for (const attempt of ['cold', 'warm']) {
            const before = await terminal.getByText(/^Красных пикселей:/).count();
            if (stress && attempt === 'warm') {
                // Keep the real SDK, camera, physics and solution. Suspend
                // the tab once, during its 1.5 s hover before the camera read.
                await page.evaluate(() => {
                    const reached = window.pioneer_point_reached;
                    window.pioneer_point_reached = function (...args) {
                        const result = reached.apply(this, args);
                        if (result) {
                            window.pioneer_point_reached = reached;
                            setTimeout(() => {
                                const request = new XMLHttpRequest();
                                request.open('GET', '/__test_suspend_tab', false);
                                request.send();
                            }, 400);
                        }
                        return result;
                    };
                });
            }
            console.log(`Checking ${attempt} academy-151`);
            const start = performance.now();
            await check.click();
            releaseWheel();
            const verdict = page.locator('#quest-success-title, .quest-hud__feedback--error');
            const flying = check.filter({ hasText: 'Проверяем полёт' });
            await flying.or(verdict).first().waitFor({ timeout: 210_000 });
            const preparation = performance.now() - start;
            await verdict.first().waitFor({ timeout: 210_000 });
            const elapsed = performance.now() - start;
            const title = await verdict.first().innerText();
            assert.equal(title.trim(), 'Красная маска', `${attempt} at ${seconds(elapsed)} s: ${title}`);
            assert.equal(numpyRequests, 1, 'NumPy should be loaded once and reused');
            if (stress) assert.ok(elapsed >= (attempt === 'cold' ? slowMs : pauseMs));
            const counts = terminal.getByText(/^Красных пикселей:/);
            assert.equal(await counts.count(), before + 1, 'Camera output should be fresh each time');
            const pixels = Number((await counts.last().textContent()).match(/\d+/)?.[0]);
            assert.ok(pixels >= 300 && pixels <= 640 * 480 * .4, `Unexpected mask: ${pixels} pixels`);
            assert.equal(await terminal.getByText('Опыт завершён', { exact: true }).count(), before + 1);
            console.log(`${attempt}: ${seconds(elapsed)} s (preparation ${seconds(preparation)} s), ${pixels} red pixels, lesson passed`);
            await page.locator('[data-success-close]').click();
        }
        if (stress) {
            assert.ok(paused, 'The warm flight did not exercise a renderer pause');
            assert.match(numpyStatus, /Готовим Python и библиотеки/);
        }
        assert.equal(pillowRequests, 0, 'The HSV lesson does not need the Pillow image codec');
        assert.deepEqual(errors, []);
    } catch (error) {
        if (page) console.error(await page.evaluate(() => ['#quest-hud', '#terminal-console-stream',
            '#editor-panel .view-lines'].map(selector => document.querySelector(selector)?.textContent?.slice(-1400))));
        console.error(errors);
        throw error;
    } finally {
        releaseWheel();
        await browser.close();
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
