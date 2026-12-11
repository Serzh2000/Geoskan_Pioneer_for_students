/**
 * After npm run build, run node tools/check-sdk2-people.cjs.
 * Exercise all three people missions in chapter 21 as guests on a loopback
 * copy of the built client. No accounts, progress or analytics are persisted.
 */
const assert = require('node:assert/strict');
const { once } = require('node:events');
const path = require('node:path');
const express = require('express');
const { chromium } = require('playwright-core');

const missions = [
    { id: 'people', previous: 'models', title: 'Сколько людей впереди', answer: '0', output: /Людей впереди:\s*3\b/ },
    { id: 'hands', previous: 'people', title: 'Кто поднял руки', answer: '<', output: /Руки подняты:\s*1\b/ },
    { id: 'search', previous: 'ocr', title: 'Поиск по сторонам', answer: 'yaw', output: /Больше всего людей:\s*0\b/ }
];

async function checkMission(browser, origin, mission) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 840 }, serviceWorkers: 'block' });
    const errors = [];
    const page = await context.newPage();
    page.setDefaultTimeout(60_000);
    page.on('pageerror', error => errors.push(error.message));
    const hud = page.locator('#quest-hud');
    const terminal = page.locator('#terminal-console-stream');
    try {
        await context.routeWebSocket('**/*', socket => socket.close());
        await context.route('**/*', route => {
            const request = route.request();
            return new URL(request.url()).origin === origin && ['GET', 'HEAD'].includes(request.method())
                ? route.continue() : route.abort();
        });
        await page.addInitScript(({ id, previous }) => {
            localStorage.setItem('geoskan_onboarding_tour_v3', 'skipped');
            localStorage.setItem('geoskan_sidebar_active_panel_v1', 'editor-panel');
            localStorage.setItem('pioneer.graphicsQuality', 'low');
            // Unlock the lesson, leaving it unattempted with its actual starter.
            localStorage.setItem('pioneer:learning:progress:v1:sdk2', JSON.stringify({
                currentId: 'sdk2-ai-' + id, completed: ['sdk2-ai-' + previous]
            }));
        }, { id: mission.id, previous: mission.previous });
        await page.goto(origin + '/', { waitUntil: 'domcontentloaded' });
        await page.locator('#app-splash').waitFor({ state: 'hidden' });
        await page.locator('#sidebar-guide-btn').click();
        await page.locator('[data-choice="mini2-python"]').click();
        const skip = page.locator('[data-nudge="skip"]');
        await skip.or(hud).first().waitFor();
        if (await skip.isVisible()) await skip.click();
        await hud.getByText(mission.title, { exact: true }).waitFor();
        const next = hud.locator('[data-quest-next]');
        for (let i = 0; i < 14 && await next.isVisible(); i++) {
            const previous = await hud.innerText();
            await next.click();
            await page.waitForFunction(text => document.querySelector('#quest-hud').innerText !== text, previous);
        }

        // Fill just the missing token, leaving flight control and grading intact.
        const editor = page.locator('#editor-panel.active .monaco-editor .view-lines').first();
        await editor.click({ position: { x: 30, y: 18 } });
        await page.keyboard.press('Control+Home');
        await page.keyboard.press('Control+f');
        await page.keyboard.insertText('___');
        await page.keyboard.press('Enter');
        await page.keyboard.press('Escape');
        await page.keyboard.insertText(mission.answer);
        await hud.locator('[data-quest-check]').click();
        // The former procedural people also passed the counts. Inspect the
        // meshes on the live training field, not just the downloaded models.
        const cast = await page.waitForFunction(() => {
            const scene = window.transformControl?.getHelper().parent;
            const ids = [];
            let oldParts = 0;
            scene?.traverseVisible(root => {
                if (!root.userData.person || !root.parent?.userData.academyLesson) return;
                let skinned = false;
                root.traverseVisible(node => {
                    if (!node.isMesh || node.material?.visible === false) return;
                    if (node.isSkinnedMesh) skinned = true;
                    if (node.userData.personSegment) oldParts++;
                });
                if (skinned) ids.push(root.userData.cityPedestrianId);
            });
            return ids.length === 3 && { ids, oldParts };
        });
        const { ids, oldParts } = await cast.jsonValue();
        await cast.dispose();
        assert.equal(oldParts, 0);
        assert.equal(new Set(ids).size, 3);
        for (const id of ids) assert.match(id, /^C\d{3}$/);
        const verdict = page.locator('#quest-success-title, .quest-hud__feedback--error').first();
        await verdict.waitFor({ timeout: 260_000 });
        assert.equal((await verdict.innerText()).trim(), mission.title);
        const text = await terminal.innerText();
        assert.match(text, mission.output);
        if (mission.id === 'search') {
            // The UI grader checks consistency with detector events. Also require
            // the known scene counts, so a detector that always returns 0 fails.
            const counts = Array.from(text.matchAll(/Курс\s+(\d+)\s*:\s*(\d+)/g), m => [+m[1], +m[2]]);
            assert.deepEqual(counts, [[0, 3], [90, 0], [180, 0], [270, 0]]);
        }
        assert.deepEqual(errors, []);
        console.log(mission.title, ids.join(', '), text);
    } catch (error) {
        console.error(mission.title, error.message, await hud.textContent({ timeout: 2000 }).catch(() => ''),
            await terminal.textContent({ timeout: 2000 }).catch(() => ''), errors);
        throw error;
    } finally {
        await context.close();
    }
}

async function main() {
    const app = express();
    app.get('/api/auth/me', (_req, res) => res.json({ user: null }));
    app.use(express.static(process.env.SIMULATOR_DIST || path.resolve(__dirname, '../dist/public')));
    const server = app.listen(0, '127.0.0.1');
    let browser;
    try {
        await once(server, 'listening');
        browser = await chromium.launch({
            ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' }),
            args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
        });
        const origin = 'http://127.0.0.1:' + server.address().port;
        for (const mission of missions) await checkMission(browser, origin, mission);
    } finally {
        server.close();
        await browser?.close();
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
