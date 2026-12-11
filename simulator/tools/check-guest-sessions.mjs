/** Run after npm run build. Only loopback requests and disposable fixtures are used. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { access, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { chromium } from 'playwright-core';
import { AccountStore, registerAccountRoutes } from '../dist/server/accounts.js';
import { AttemptLog } from '../dist/server/attempts.js';
import { GuestSessions, guestLessonPaths } from '../dist/server/guest-sessions.js';
import { staticHeaders } from '../dist/server/static-compressed.js';

const build = process.env.SIMULATOR_UI_BUILD || fileURLToPath(new URL('../dist/public/', import.meta.url));
const capture = process.env.CABINET_SCREENSHOTS;
await access(path.join(build, 'guest-lessons.js'));
const accounts = new AccountStore(null, {}, { promoteLegacyTeacher: false });
const pass = 'Pioneer-demo-2026';
await accounts.createUser('admin', 'Демо-администратор', 'demo.admin', pass, { consented: true });
await accounts.createUser('admin', 'Автор', 'teacher', pass, { consented: true });
// The administrator must leave the default organization to inspect this student's attempts.
const { org } = await accounts.createTeacherWithOrg('Демо-наставник', 'demo.teacher', pass, 'Кружок «Орбита»', true);
await accounts.createUser('student', 'Валентина Александровна Константинова', 'demo.student02', pass, { orgId: org.id, consented: true });
await accounts.createUser('student', 'Мария Ветрова', 'visit.pilot', pass, { consented: false });
const publishedLessons = guestLessonPaths(path.join(build, 'sitemap-lessons.xml'));
const visits = new GuestSessions(null, undefined, publishedLessons);
for (let i = 0; i < 26; i++) {
    visits.record({ sid: randomUUID(), sourceHost: i % 2 ? 'school.example' : 'club.example', entryPath: '/',
        events: [{ seq: 1, name: i === 0 ? 'error' : 'session_start', detail: 'script' }] }, '192.0.2.' + (i + 1));
}
const app = express();
app.use(express.json());
app.get('/api/files', (_req, res) => res.json([])); // Built-in tutorials live in the client.
const logFile = path.join(tmpdir(), `pioneer-analytics-${randomUUID()}.jsonl`);
registerAccountRoutes(app, accounts, new AttemptLog(logFile), undefined, undefined, 'demo', visits);
app.use(express.static(build, { setHeaders: (res, file) => staticHeaders(res, file, build) }));
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
const endpoint = origin + '/api/admin/guest-sessions';
const analyticsUrl = origin + '/api/admin/analytics';

async function checkAnalytics(report, pupil, shot) {
    const student = accounts.findByLogin('demo.student02');
    const sid = randomUUID(), proof = randomUUID();
    const headers = { 'X-Pioneer-User': student.id };
    const mission = { track: 'python', questId: 'academy-151' };
    const code = ['import cv2', 'from pioneer_sdk import Camera', 'frame = Camera(view="bottom").get_cv_frame()',
        'hsv = cv2.cvtColor(frame, cv2.COLOR_BGR2HSV)', 'mask = cv2.inRange(hsv, (0, 120, 70), (10, 255, 255))',
        'print("Красных пикселей:", cv2.countNonZero(mask))'].join('\n');
    const reasons = ['Есть ошибка запуска', 'Программа 20 секунд ничего не делает'];
    // The script failure of a check: an explained one and one without a dictionary entry (a masked template).
    const failures = [
        { language: 'python', kind: 'syntax', id: 'py.syntax.missingMethodName', line: 3, message: 'invalid syntax (<user-script>, line 3)', template: null },
        { language: 'python', kind: 'runtime', id: null, line: 4, message: 'ImportError: cannot import name "Frame" from "pioneer_sdk"', template: 'ImportError: cannot import * from *' }
    ];
    for (const [index, title] of [...reasons, ''].entries()) {
        const data = { ...mission, solved: !title, titles: title ? [title] : [], code, origin: index === 1 ? 'ref' : 'own', ...(title ? { failure: failures[index] } : {}) };
        assert.ok((await pupil.request.post(origin + '/api/learning/attempt', { headers, data })).ok());
    }
    const start = Date.now() - 60_000;
    assert.ok(visits.link({ sid, proof }, student.id, 'login', start, '192.0.2.99'));
    const events = [{ seq: 1, name: 'quest_open', ...mission, at: start + 500 },
        { seq: 2, name: 'app_ready', detail: '4800', at: start + 1000 },
        { seq: 3, name: 'program_run', track: 'python', at: start + 2500 },
        { seq: 4, name: 'program_ready', track: 'python', detail: '27500', at: start + 30_000 },
        { seq: 5, name: 'program_run', track: 'python', at: start + 50_000 },
        { seq: 6, name: 'program_ready', track: 'python', detail: '250', at: start + 50_250 },
        { seq: 7, name: 'script_error', ...mission, detail: 'py.runtime.nameError', at: start + 55_000 }];
    assert.ok((await pupil.request.post(origin + '/api/user-sessions', { headers, data: {
        sid, proof, entryPath: '/', activeSeconds: 60, sourceHost: 'school.example', events
    } })).ok());
    const panel = report.locator('#cabt-content');
    const form = panel.locator('[data-form=analytics]');
    const input = form.locator('[name=q]');
    const action = name => panel.locator(`[data-act=analysis-${name}]`);
    async function verifyWidth() {
        const clipped = await panel.evaluate(root => [root, ...root.querySelectorAll('article, button, input, select, table, dd')]
            .filter(el => {
                const rect = el.getBoundingClientRect();
                return rect.width && (rect.left < -1 || rect.right > window.innerWidth + 1 || el.scrollWidth > el.clientWidth + 1);
            }).map(el => el.tagName + '.' + el.className + ' ' + el.textContent.trim().slice(0, 60)));
        assert.deepEqual(clipped, [], `Analytics overflow at ${report.viewportSize().width}px`);
    }
    await report.setViewportSize({ width: 1579, height: 1013 });
    await report.locator('[data-view=analytics]').click();
    await panel.locator('.caba-overview').waitFor();
    await form.locator('[name=days]').selectOption('30');
    for (const q of [student.fullName, student.login]) {
        await input.fill(q);
        const response = report.waitForResponse(res => res.url().startsWith(analyticsUrl + '?') && new URL(res.url()).searchParams.get('q') === q);
        await form.locator('button[type=submit]').click();
        const data = await (await response).json();
        assert.deepEqual([data.days, data.visitDays], [30, 7]);
        assert.deepEqual(data.matches.map(user => user.id), [student.id]);
        assert.deepEqual(data.attempts, { total: 3, solved: 1, partial: 0, failed: 2, stalled: 1, launchErrors: 1, referenceFailed: 1 });
        assert.equal(data.problems[0].solvedLater, true);
        assert.deepEqual([data.visits.users, data.visits.guests, data.visits.activeSeconds], [1, 0, 60]);
        assert.deepEqual([data.python.count, data.python.slowCount, data.python.p95Ms, data.slowStarts[0].sid], [2, 1, 27500, sid]);
        assert.doesNotMatch(JSON.stringify(data), /from pioneer_sdk|proof|127\.0\.0\.1|192\.0\.2\.99/);
        // Script errors reach the summary as categories only; the raw message stays in the attempt history.
        const script = data.scriptErrors;
        assert.deepEqual(script.journal, [{ label: 'py.runtime.nameError', count: 1 }]);
        assert.deepEqual(script.checkLog.map(row => row.label).sort(), ['ImportError: cannot import * from *', 'py.syntax.missingMethodName']);
        assert.deepEqual(script.unexplained, [{ label: 'ImportError: cannot import * from *', journal: 0, checkLog: 1 }]);
        assert.deepEqual(data.problems[0].scriptErrors, script.checkLog);
        assert.doesNotMatch(JSON.stringify(data), /cannot import name/);
        await action('attempt').waitFor();
    }
    const overview = await panel.innerText();
    assert.ok(overview.includes(student.fullName) && overview.includes(org.name) && overview.includes('27,5'));
    assert.match(overview, /Ошибки в программах[\s\S]*Python — Имя не найдено[\s\S]*ImportError: cannot import \* from \*/);
    assert.match(overview, /Ошибка (программы|без объяснения): [^\n]* · 1/);
    // Учебные проверки, не пройдено, визиты, подготовка Python и открытие страницы.
    assert.deepEqual(await panel.locator('.caba-metrics dd > strong').allTextContents(), ['3', '2', '1', '13,9 с', '4,8 с']);
    assert.match(await panel.locator('.caba-problem').innerText(), /Красная маска[\s\S]*Позже пройдено/);
    await verifyWidth();
    await shot(report, 'admin-analytics');
    async function back() {
        await action('back').click();
        await action('attempt').waitFor();
        assert.equal(await input.inputValue(), student.login);
        assert.equal(await form.locator('[name=days]').inputValue(), '30');
        assert.equal(await panel.innerText(), overview);
    }
    await action('attempt').click();
    for (const reason of reasons) await panel.getByText(reason, { exact: false }).first().waitFor();
    assert.equal(await panel.locator('.cabt-attempt-code[open] pre').textContent(), code);
    await shot(report, 'admin-analytics-attempts');
    await back();
    await panel.locator('.caba-person--single [data-act=analysis-user]').click();
    await panel.locator(`[data-act=guest-detail][data-id="${sid}"]`).waitFor();
    assert.equal(await panel.locator('[data-act=guest-detail]').count(), 1);
    await back();
    await action('slow').click();
    assert.equal(await panel.locator('[data-guest-heading]').innerText(), student.fullName);
    assert.match(await panel.locator('.guest-report ol').innerText(), /27,5 с/);
    await shot(report, 'admin-analytics-trace');
    await back();
    await report.setViewportSize({ width: 390, height: 844 });
    await panel.evaluate(el => { el.scrollTop = 0; });
    await verifyWidth();
    await shot(report, 'admin-analytics-mobile');
    await panel.locator('.analysis h4').first().evaluate(el => el.scrollIntoView({ block: 'start' }));
    await shot(report, 'admin-analytics-diagnostics-mobile');
    await action('slow').scrollIntoViewIfNeeded();
    const scroll = await panel.evaluate(el => el.scrollTop);
    await action('slow').click();
    await panel.locator('[data-guest-heading]').waitFor();
    await action('back').click();
    await action('slow').waitFor();
    assert.ok(Math.abs(await panel.evaluate(el => el.scrollTop) - scroll) < 2);
    console.log('Admin analytics, name and login search, attempts, visits and Python slow start passed');
}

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
        for (const url of [endpoint, endpoint + '/' + visits.list()[0].id, origin + '/api/admin/user-sessions', analyticsUrl]) {
            assert.ok([401, 403].includes((await outsider.request.get(url)).status()));
        }
    }
    const staffPage = await staff.newPage();
    await staffPage.goto(origin + '/?demo=teacher', { waitUntil: 'domcontentloaded' });
    await staffPage.locator('#cabt-content').waitFor();
    assert.equal(await staffPage.locator('[data-view=analytics]').count(), 0);
    await staff.close();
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
    assert.match(await report.locator('.guest-report .session-meta').innerText(), /learning\.example/);
    await shot(report, 'guest-session-detail');
    await report.locator('[data-act=guest-back]').click();
    assert.equal(await rows.count(), 25);
    console.log('Admin sessions, pagination, error filter and visit details passed');

    // A real login with an outstanding consent must retain the visit and move it exactly once.
    const shared = await context();
    const pilot = await shared.newPage();
    pilot.setDefaultTimeout(60_000);
    await pilot.addInitScript(() => localStorage.setItem('geoskan_sidebar_active_panel_v1', 'editor-panel'));
    const first = pilot.waitForResponse(res => res.url() === origin + '/api/guest-sessions');
    await pilot.goto(origin, { referer: 'https://school.example/' });
    const pilotId = (await first).request().postDataJSON().sid;
    await pilot.locator('#open-example-wizard').click();
    const wizard = pilot.locator('#example-wizard');
    await wizard.locator('#example-language').selectOption('lua');
    await wizard.getByRole('searchbox').fill('@tutorial/barometer.lua');
    await wizard.locator('.example-card').click();
    await wizard.getByRole('button', { name: 'Открыть пример и сцену' }).click();
    await wizard.waitFor({ state: 'hidden' });
    await pilot.locator('#sidebar-account-btn').click();
    const login = pilot.locator('.account-form');
    await login.locator('[name=login]').fill('visit.pilot');
    await login.locator('[name=password]').fill(pass);
    await login.locator('button[type=submit]').click();
    const consent = pilot.locator('.consent-gate');
    await consent.waitFor();
    assert.ok(visits.get(pilotId));
    assert.equal(visits.get(pilotId, 'user'), undefined);
    await consent.locator('[name=consentPd]').check();
    await consent.locator('[name=acceptTerms]').check();
    await consent.locator('button[type=submit]').click();
    await consent.waitFor({ state: 'hidden' });
    assert.equal(visits.get(pilotId), undefined);
    assert.equal(visits.get(pilotId, 'user').authKind, 'login');
    const stopped = pilot.waitForResponse(res => res.url() === origin + '/api/user-sessions' &&
        res.request().postDataJSON()?.events.some(e => e.name === 'program_stop'));
    await pilot.locator('#run-btn').click();
    await pilot.locator('#stop-btn:enabled').click();
    assert.ok((await stopped).ok());
    const named = visits.get(pilotId, 'user');
    assert.equal(named.device.viewport, '1380 × 920');
    assert.match(named.device.browser, /Chrom/);
    assert.ok(named.events.some(e => e.name === 'program_run'));
    assert.ok(named.events.some(e => e.name === 'example_open' && e.detail === '@tutorial/barometer.lua'));
    // A broken program is explained to the student and journaled by its category alone: the visit journal and the metric.
    await pilot.evaluate(() => window.openPanel('editor-panel'));
    await pilot.locator('.monaco-editor[role="code"] .view-lines').first().click();
    await pilot.keyboard.press('Control+KeyA');
    await pilot.keyboard.type('local height = = 1');
    const journaled = pilot.waitForResponse(res => res.url() === origin + '/api/user-sessions' &&
        res.request().postDataJSON()?.events.some(e => e.name === 'script_error'));
    const measured = pilot.waitForResponse(res => res.url() === origin + '/api/metrics' &&
        res.request().postDataJSON()?.events.some(e => e.name === 'script_error'));
    await pilot.locator('#run-btn').click();
    await pilot.locator('.simulation-toast__title').filter({ hasText: 'Лишний знак =' }).waitFor();
    const broken = (await journaled).request().postDataJSON().events.find(e => e.name === 'script_error');
    assert.deepEqual([broken.track, broken.questId, broken.detail, broken.template], ['lua', undefined, 'lua.syntax.unexpectedSymbolEquals', undefined]);
    const counted = (await measured).request().postDataJSON().events.find(e => e.name === 'script_error');
    assert.deepEqual([counted.track, counted.detail, 'template' in counted], ['lua', 'lua.syntax.unexpectedSymbolEquals', false]);
    assert.ok(visits.get(pilotId, 'user').events.some(e => e.name === 'script_error' && e.detail === broken.detail));
    await shot(pilot, 'script-failure-notice');
    await shared.close();

    await report.bringToFront();
    await report.locator('[role=tab][data-view=user-sessions]').click();
    await report.locator('[data-session-role]').selectOption('student');
    await report.locator('[data-keep=session-search]').fill('ветрова');
    await rows.first().waitFor();
    assert.equal(await rows.count(), 1);
    await shot(report, 'user-sessions');
    await rows.first().click();
    await report.locator('[data-auth-event]').waitFor();
    assert.match(await report.locator('.guest-report ol').innerText(), /barometer\.lua[\s\S]+Вход в аккаунт[\s\S]+программ/i);
    assert.match(await report.locator('.guest-report .session-meta').innerText(), /1380 × 920/);
    await shot(report, 'user-session-detail');
    await report.setViewportSize({ width: 390, height: 844 });
    assert.ok(await report.locator('.guest-report').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await shot(report, 'user-session-mobile');
    await checkAnalytics(report, pupil, shot);
    await admin.close();
    console.log('Guest to student after consent, browser details, example, run/stop and a journaled script error confirmed');

    const inbox = await pupil.newPage();
    await inbox.goto(origin + '/?demo=student', { waitUntil: 'domcontentloaded' });
    await inbox.locator('.cab-frame [data-inbox-open]').click();
    const direct = inbox.getByRole('button', { name: /Написать администратору.*Корягин Сергей Андреевич/ });
    await direct.click();
    await inbox.locator('.inbox-conversation-head img').waitFor();
    assert.ok(await inbox.locator('.inbox-conversation-head img').evaluate(async photo => { await photo.decode(); return photo.naturalWidth > 0; }));
    await shot(inbox, 'administrator-contact');
    console.log('Direct administrator contact and bundled portrait loaded');
} finally { await browser?.close(); server.close(); await rm(logFile, { force: true }); }
