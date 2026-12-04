/** Run after npm run build. Starts a loopback-only server backed by disposable accounts and files. */
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { existsSync } = require('node:fs');
const { mkdtemp, readFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright-core');

const question = 'Посмотрите, пожалуйста, мой учебный файл.';
const reply = 'Файл открылся. Продолжайте упражнение.';
const staffNote = 'Вопрос для коллег из учительской.';
const filename = 'практика.txt';
const content = 'Пример для совместного разбора\n';
const program = 'print("INBOX_PROGRAM_SAMPLE")';
const waitMs = 60_000;

async function useNativeFocus(page) {
    // Playwright normally makes every headless page report that it has focus.
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setFocusEmulationEnabled', { enabled: false });
}

async function leaveForSiblingTab(page) {
    // Each isolated account has its own Chromium window. A sibling tab takes
    // focus away inside that window, even if the two windows are both visible.
    const sibling = await page.context().newPage();
    await useNativeFocus(sibling);
    await sibling.bringToFront();
    await page.waitForFunction(() => !document.hasFocus(), undefined, { polling: 100 });
}

async function signIn(browser, origin, login, password) {
    console.log('[messaging-ui] Restoring session for ' + login);
    const ctx = await browser.newContext({ viewport: { width: 1024, height: 720 }, acceptDownloads: true });
    ctx.setDefaultTimeout(waitMs);
    const auth = await ctx.request.post(origin + '/api/auth/login', { data: { login, password } });
    assert.equal(auth.status(), 200, 'Sign-in for ' + login);
    const { user } = await auth.json();
    await ctx.addInitScript(() => {
        localStorage.setItem('geoskan_onboarding_tour_v3', 'skipped');
        // Two desktop editors share the software renderer on CI.
        localStorage.setItem('pioneer.graphicsQuality', 'low');
    });
    const sessionGate = Promise.withResolvers();
    const authUrl = origin + '/api/auth/me';
    await ctx.route(url => /^https?:$/.test(url.protocol) && url.origin !== origin, route => route.abort());
    await ctx.route(authUrl, async route => {
        await sessionGate.promise;
        return route.continue();
    }, { times: 1 });
    const page = await ctx.newPage();
    page.on('pageerror', error => console.error('[messaging-ui] ' + login + ' page error: ' + error.message));
    await useNativeFocus(page);
    try {
        const [, navigation] = await Promise.all([
            page.waitForRequest(authUrl, { timeout: 90_000 }),
            page.goto(origin, { waitUntil: 'commit' })
        ]);
        assert.equal(navigation.status(), 200);
        assert.equal(await page.locator('#message-inbox').count(), 1, 'Inbox should initialize before session restoration');
        assert.equal(await page.locator('#inbox-button').getAttribute('hidden'), '', 'Inbox should await identity');
        console.log('[messaging-ui] ' + login + ' editor initialized; restoring identity and unread count');
        const responses = Promise.all([page.waitForResponse(authUrl), page.waitForResponse(origin + '/api/messages/unread')]);
        sessionGate.resolve();
        const [restored, initialCount] = await responses;
        assert.ok(restored.ok());
        assert.equal((await restored.json()).user.id, user.id);
        assert.deepEqual(await initialCount.json(), { unread: 0 });
    } finally {
        sessionGate.resolve();
    }
    await page.locator('#inbox-button:not([hidden])').waitFor({ state: 'attached' });
    return page;
}

async function revealRail(page) {
    await page.bringToFront();
    const rail = page.locator('#rail-toggle-btn');
    if (await rail.isVisible() && await rail.getAttribute('aria-expanded') === 'false') await rail.click();
}

async function openInbox(page) {
    await revealRail(page);
    await page.locator('#inbox-button').click();
    const inbox = page.locator('#message-inbox[open]');
    await inbox.locator('h3').waitFor();
    return inbox;
}

async function writeProgram(page) {
    await revealRail(page);
    await page.getByRole('button', { name: 'Код', exact: true }).click();
    const editor = page.locator('#editor-panel.active');
    await editor.locator('[data-editor-drone-model="pioneer-basic"]').click();
    await editor.getByLabel('Язык скрипта').selectOption('lua');
    const code = editor.locator('.monaco-editor .view-lines');
    await code.click({ position: { x: 8, y: 8 } });
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.insertText(program);
    await code.getByText('INBOX_PROGRAM_SAMPLE', { exact: false }).first().waitFor();
}

async function selectPerson(inbox, kind, name) {
    await inbox.getByRole('button', { name: kind, exact: true }).first().click();
    await inbox.getByRole('searchbox').fill(name.split(' ')[1]);
    await inbox.locator('.inbox-person').filter({ hasText: name }).click();
    assert.ok((await inbox.locator('.inbox-recipient').textContent()).includes(name));
}

async function send(page, inbox, text, create, setup) {
    await page.bringToFront();
    if (setup) await setup(inbox.locator('form'));
    await inbox.getByRole('textbox', { name: create ? 'Сообщение' : 'Ответ' }).fill(text);
    const response = page.waitForResponse(res => res.request().method() === 'POST'
        && /\/api\/messages\/threads(?:\/[^/]+\/reply)?$/.test(res.url()));
    await inbox.getByRole('button', { name: 'Отправить' }).click();
    const sent = await response;
    assert.ok(sent.ok(), 'Failed to send message: ' + (await sent.text()));
    await inbox.locator('.inbox-history').getByText(text, { exact: true }).waitFor();
    return (await sent.json()).threadId;
}

async function openUnread(page, text) {
    console.log('[messaging-ui] Returning to ' + (text === question ? 'teacher' : 'student') + ' tab and waiting for its unread request');
    await page.evaluate(() => {
        window.addEventListener('focus', event => {
            if (event.isTrusted) performance.mark('messaging-test-tab-return');
        }, { once: true });
    });
    const unreadUrl = new URL('/api/messages/unread', page.url()).href;
    const [unreadResponse] = await Promise.all([page.waitForResponse(unreadUrl), page.bringToFront()]);
    assert.ok(await page.evaluate(() => document.hasFocus() && performance.getEntriesByName('messaging-test-tab-return').length > 0),
        'Unread request must follow a native return to the participant tab');
    const launch = page.locator('#inbox-button');
    assert.ok(unreadResponse.ok());
    assert.deepEqual(await unreadResponse.json(), { unread: 1 });
    await page.locator('#inbox-button[aria-label="Сообщения, непрочитанных 1"]').waitFor({ state: 'attached' });
    const rail = page.locator('#rail-toggle-btn');
    if (await rail.getAttribute('aria-expanded') === 'false') {
        await rail.locator('#inbox-rail-count', { hasText: /^1$/ }).waitFor();
        await rail.focus();
        assert.ok((await rail.getAttribute('aria-describedby')).split(/\s+/).includes('inbox-rail-description'));
        assert.equal(await page.locator('#inbox-rail-description').textContent(), 'Непрочитанных сообщений: 1');
    }
    const read = page.waitForResponse(res => res.request().method() === 'POST' && /\/api\/messages\/threads\/[^/]+\/read$/.test(res.url()));
    const inbox = await openInbox(page);
    await rail.locator('#inbox-rail-count').waitFor({ state: 'hidden' });
    assert.ok((await read).ok());
    await inbox.locator('.inbox-history').getByText(text, { exact: true }).waitFor();
    await launch.locator('.inbox-badge').waitFor({ state: 'hidden' });
    return inbox;
}

async function run() {
    const dir = await mkdtemp(path.join(tmpdir(), 'pioneer-messaging-ui-'));
    let server, browser;
    try {
        const password = randomUUID();
        Object.assign(process.env, {
            ACCOUNTS_FILE: path.join(dir, 'accounts.json'), MESSAGES_FILE: path.join(dir, 'messages.json'),
            MESSAGES_ATTACHMENTS_DIR: path.join(dir, 'attachments'), METRICS_FILE: path.join(dir, 'metrics.jsonl'),
            ATTEMPTS_FILE: path.join(dir, 'attempts.jsonl'), LOCAL_BRIDGES_ENABLED: '0',
            TEACHER_LOGIN: 'ui-admin', TEACHER_PASSWORD: password
        });
        const { AccountStore, ensureTeacher } = await import('../dist/server/accounts.js');
        const { startServer } = await import('../dist/server.js');
        const accounts = new AccountStore(process.env.ACCOUNTS_FILE);
        await ensureTeacher(accounts);
        const { org } = await accounts.createTeacherWithOrg('Марина Лаврова', 'ui-teacher', password, 'Кружок «Орбита»', true);
        await accounts.createUser('student', 'Дарья Морозова', 'ui-student', password, { orgId: org.id, consented: true });
        await accounts.createUser('student', 'Глеб Егоров', 'ui-other', password, { orgId: org.id, consented: true });
        server = await startServer({ port: 0, host: '127.0.0.1', serveStaticUi: true, packaged: false });
        const { url } = server;
        browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH,
            args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
            channel: !process.env.CHROMIUM_PATH && !existsSync(chromium.executablePath()) ? 'chrome' : undefined });
        const teacher = await signIn(browser, url, 'ui-teacher', password);
        const initial = await openInbox(teacher);
        await selectPerson(initial, 'Написать ученику', 'Глеб Егоров');
        await send(teacher, initial, 'Глеб, пришли, пожалуйста, программу к следующему занятию.', true);
        if (process.env.MESSAGING_SCREENSHOT) await initial.screenshot({ path: process.env.MESSAGING_SCREENSHOT });
        await initial.getByRole('button', { name: 'Закрыть', exact: true }).click();
        await leaveForSiblingTab(teacher);
        const student = await signIn(browser, url, 'ui-student', password);

        console.log('[messaging-ui] Sending the program and file from the student editor');
        await writeProgram(student);
        const studentDialog = await openInbox(student);
        await selectPerson(studentDialog, 'Написать учителю', 'Марина Лаврова');
        await send(student, studentDialog, question, true, async form => {
            await form.locator('input[type=file]').setInputFiles({ name: filename, mimeType: 'text/plain', buffer: Buffer.from(content) });
            await form.getByRole('button', { name: 'Моя программа' }).click();
            await form.getByRole('button', { name: 'program.lua ×' }).waitFor();
        });
        await studentDialog.getByRole('button', { name: 'Закрыть', exact: true }).click();
        await leaveForSiblingTab(student);
        const teachersInbox = await openUnread(teacher, question);
        console.log('[messaging-ui] Downloading the file and opening the program as the teacher');
        const downloaded = teacher.waitForEvent('download');
        await teachersInbox.getByRole('button', { name: filename, exact: true }).click();
        const file = await downloaded;
        assert.equal(file.suggestedFilename(), filename);
        assert.equal(await readFile(await file.path(), 'utf8'), content);
        const confirmation = teacher.waitForEvent('dialog');
        const opening = teachersInbox.getByRole('button', { name: 'Открыть в редакторе' }).click();
        const dialog = await confirmation;
        assert.match(dialog.message(), /Заменить содержимое текущего редактора/);
        await dialog.accept();
        await opening;
        await teachersInbox.waitFor({ state: 'hidden' });
        const teacherCode = teacher.locator('#editor-panel.active .monaco-editor .view-lines');
        await teacherCode.getByText('INBOX_PROGRAM_SAMPLE', { exact: false }).first().waitFor();
        assert.equal((await teacherCode.innerText()).trim(), program);
        assert.equal(await teacher.locator('#stop-btn').isDisabled(), true, 'Opening an attachment started the program');
        assert.doesNotMatch(await teacher.locator('#editor-terminal-stream').textContent(), /INBOX_PROGRAM_SAMPLE/);
        await openInbox(teacher);
        await teachersInbox.locator('.inbox-row').filter({ hasText: question }).click();
        await send(teacher, teachersInbox, reply, false);
        const studentsInbox = await openUnread(student, reply);
        await studentsInbox.getByRole('button', { name: 'Закрыть', exact: true }).click();
        await teacher.bringToFront();
        await teachersInbox.locator('.inbox-other summary').click();
        await teachersInbox.getByRole('button', { name: 'Написать коллегам' }).click();
        const staffId = await send(teacher, teachersInbox, staffNote, true);

        await openInbox(student);
        await studentsInbox.locator('.inbox-row').filter({ hasText: reply }).waitFor();
        assert.equal(await studentsInbox.locator('.inbox-row').count(), 1, 'A staff conversation leaked into the student list');
        const denied = await student.request.get(url + '/api/messages/threads/' + staffId);
        assert.ok([403, 404].includes(denied.status()), 'Staff thread protection: ' + denied.status());
        console.log('Messaging passed: student question, attachment download, program opened in editor without running, teacher reply, unread receipts, staff visibility.');
    } finally {
        try { await browser?.close(); } finally {
            try { await server?.close(); } finally { await rm(dir, { recursive: true, force: true }); }
        }
    }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
