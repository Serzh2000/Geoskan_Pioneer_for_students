/** Run after npm run build. Only loopback requests and disposable fixtures are used. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { access, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { chromium } from 'playwright-core';
import { AccountStore, registerAccountRoutes } from '../dist/server/accounts.js';
import { GuestSessions, guestLessonPaths } from '../dist/server/guest-sessions.js';
import { staticHeaders } from '../dist/server/static-compressed.js';

const build = process.env.SIMULATOR_UI_BUILD || fileURLToPath(new URL('../dist/public/', import.meta.url));
const capture = process.env.CABINET_SCREENSHOTS;
await access(path.join(build, 'guest-lessons.js'));
const accounts = new AccountStore(null, {}, { promoteLegacyTeacher: false });
const pass = 'Pioneer-demo-2026';
for (const [role, name, login] of [['admin', 'Демо-администратор', 'demo.admin'], ['admin', 'Автор', 'teacher'],
    ['teacher', 'Демо-наставник', 'demo.teacher'], ['student', 'Учебный пилот', 'demo.student02']]) {
    await accounts.createUser(role, name, login, pass, { consented: true });
}
const publishedLessons = guestLessonPaths(path.join(build, 'sitemap-lessons.xml'));
const visits = new GuestSessions(null, undefined, publishedLessons);
for (let i = 0; i < 26; i++) {
    visits.record({ sid: randomUUID(), sourceHost: i % 2 ? 'school.example' : 'club.example', entryPath: '/',
        events: [{ seq: 1, name: i === 0 ? 'error' : 'session_start', detail: 'script' }] }, '192.0.2.' + (i + 1));
}
const app = express();
app.use(express.json());
registerAccountRoutes(app, accounts, undefined, undefined, undefined, 'demo', visits);
app.use(express.static(build, { setHeaders: (res, file) => staticHeaders(res, file, build) }));
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
const endpoint = origin + '/api/admin/guest-sessions';
let browser;
try {
    browser = await chromium.launch({ ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' }),
        args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
    if (capture) await mkdir(capture, { recursive: true });
    async function context(login) {
        const ctx = await browser.newContext({ viewport: { width: 1380, height: 920 } });
        await ctx.addInitScript(() => {
            localStorage.setItem('geoskan_onboarding_tour_v3', 'skipped');
            localStorage.setItem('pioneer.graphicsQuality', 'low');
        });
        if (login) assert.equal((await ctx.request.post(origin + '/api/auth/login', { data: { login, password: pass } })).status(), 200);
        return ctx;
    }
    async function shot(page, name) {
        if (capture) await page.screenshot({ path: path.join(capture, name + '.png'), animations: 'disabled' });
    }
    const admin = await context('demo.admin');
    const anonymous = await context();
    const pupil = await context('demo.student02');
    const staff = await context('demo.teacher');
    for (const outsider of [anonymous, pupil, staff]) {
        for (const url of [endpoint, endpoint + '/' + visits.list()[0].id]) {
            assert.ok([401, 403].includes((await outsider.request.get(url)).status()));
        }
    }
    const page = await anonymous.newPage();
    let visitId;
    async function opening(kind, navigate) {
        const [response] = await Promise.all([page.waitForResponse(res => res.url() === origin + '/api/guest-sessions' &&
            res.request().postDataJSON()?.events.some(e => e.name === 'page_open' && e.detail === kind)), navigate()]);
        assert.ok(response.ok());
        const batch = response.request().postDataJSON();
        if (visitId) assert.equal(batch.sid, visitId, 'one visit across internal links');
        visitId = batch.sid;
    }
    await opening('course', () => page.goto(origin + '/uroki/lua/?private=query', { referer: 'https://learning.example/search?q=private' }));
    const heavy = await page.evaluate(() => performance.getEntriesByType('resource').map(entry => entry.name)
        .filter(name => /vendor-(three|monaco|blockly)|assets\/simulator-/.test(name)));
    assert.deepEqual(heavy, [], 'reading a lesson loads no simulator engine');
    await opening('lesson', () => page.locator('main li a[href^="/uroki/lua/"]').first().click());
    const lesson = visits.get(visitId);
    assert.equal(lesson.entryPath, '/uroki/lua/');
    assert.equal(lesson.sourceHost, 'learning.example');
    assert.equal(lesson.events.filter(e => e.name === 'session_start').length, 1);
    assert.ok(lesson.events.find(e => e.name === 'page_open' && e.track === 'lua' && e.questId), JSON.stringify(lesson.events));
    await opening('simulator', () => page.locator('header .cta').click());
    assert.equal(await page.evaluate(() => sessionStorage.getItem('pioneer.guestNavigation')), null);
    assert.doesNotMatch(JSON.stringify(visits.get(visitId)), /private|\?q=/);
    await anonymous.close();
    console.log('Guest source, lesson timeline, retained entry and cross-role access passed');

    // A reader who never opened the simulator still appears in the report.
    const reader = await context();
    const article = await reader.newPage();
    await article.bringToFront();
    const start = article.waitForResponse(res => res.url() === origin + '/api/guest-sessions');
    const onlyLesson = [...publishedLessons].find(page => /^\/uroki\/lua\/[^/]+\/$/.test(page));
    assert.ok(onlyLesson);
    await article.goto(origin + onlyLesson);
    const sid = (await start).request().postDataJSON().sid;
    assert.notEqual(sid, visitId);
    assert.equal(visits.get(sid).entryPath, onlyLesson);
    const clock = await article.evaluate(() => ({ focused: document.hasFocus(), visibility: document.visibilityState }));
    const onExit = [];
    article.on('request', req => { if (req.url() === origin + '/api/guest-sessions') onExit.push(req.postDataJSON()); });
    await article.waitForTimeout(1100);
    await article.goto('about:blank');
    // Browsers need not surface a keepalive response to the unloaded document.
    const deadline = Date.now() + 6000;
    while (Date.now() < deadline && visits.get(sid).activeSeconds < 1) await new Promise(resolve => setTimeout(resolve, 50));
    assert.ok(visits.get(sid).activeSeconds >= 1, JSON.stringify({ clock, onExit, stored: visits.get(sid) }));
    await reader.close();
    const report = await admin.newPage();
    await report.goto(origin + '/?demo=admin', { waitUntil: 'domcontentloaded' });
    await report.locator('[role=tab][data-view=sessions]').click();
    const rows = report.locator('[data-act=guest-detail]');
    await rows.first().waitFor();
    assert.equal(await rows.count(), 25);
    await shot(report, 'guest-sessions');
    await report.locator('[data-act=guest-next]').click();
    assert.ok(await rows.count() > 0 && await rows.count() < 25);
    await report.locator('[data-act=guest-prev]').click();
    await report.locator('[data-act=guest-errors]').check();
    assert.equal(await rows.count(), 1);
    await report.locator('[data-act=guest-errors]').uncheck();
    await report.locator(`[data-act=guest-detail][data-id="${visitId}"]`).click();
    await report.locator('[data-guest-heading]').waitFor();
    assert.match(await report.locator('.guest-report ol').innerText(), /Страница курса[\s\S]+Страница урока[\s\S]+Симулятор/);
    assert.match(await report.locator('.guest-report dl').innerText(), /learning\.example/);
    await shot(report, 'guest-session-detail');
    await report.locator('[data-act=guest-back]').click();
    assert.equal(await rows.count(), 25);
    await admin.close();
    console.log('Admin sessions, pagination, error filter and visit details passed');

    const inbox = await pupil.newPage();
    await inbox.goto(origin + '/?demo=student', { waitUntil: 'domcontentloaded' });
    await inbox.locator('.cab-frame [data-inbox-open]').click();
    const direct = inbox.getByRole('button', { name: /Написать администратору.*Корягин Сергей Андреевич/ });
    await direct.click();
    await inbox.locator('.inbox-conversation-head img').waitFor();
    assert.ok(await inbox.locator('.inbox-conversation-head img').evaluate(async photo => { await photo.decode(); return photo.naturalWidth > 0; }));
    await shot(inbox, 'administrator-contact');
    console.log('Direct administrator contact and bundled portrait loaded');
} finally { await browser?.close(); server.close(); }
