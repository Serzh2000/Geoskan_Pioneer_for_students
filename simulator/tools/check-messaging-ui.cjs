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

async function signIn(browser, origin, login, password) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
    const auth = await ctx.request.post(origin + '/api/auth/login', { data: { login, password } });
    assert.equal(auth.status(), 200, 'Sign-in for ' + login);
    await ctx.addInitScript(() => localStorage.setItem('geoskan_onboarding_tour_v3', 'skipped'));
    // Do not contact analytics, map services or other external hosts during the test.
    await ctx.route(/^https?:\/\//, route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const page = await ctx.newPage();
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    await page.locator('#inbox-button').waitFor();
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

async function send(page, inbox, text, create, setup) {
    await page.bringToFront();
    if (create) {
        await inbox.getByRole('button', { name: 'Написать', exact: true }).click();
        if (setup) await setup(inbox.locator('form'));
    }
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
    await page.bringToFront();
    await page.reload({ waitUntil: 'domcontentloaded' });
    const launch = page.locator('#inbox-button');
    const unreadResponse = await page.request.get(new URL('/api/messages/unread', page.url()).href);
    assert.deepEqual(await unreadResponse.json(), { unread: 1 });
    await page.waitForFunction(() => document.getElementById('inbox-button')?.getAttribute('aria-label') === 'Сообщения, непрочитанных 1');
    const rail = page.locator('#rail-toggle-btn');
    if (await rail.getAttribute('aria-expanded') === 'false') {
        await rail.locator('#inbox-rail-count', { hasText: /^1$/ }).waitFor();
        await rail.focus();
        assert.ok((await rail.getAttribute('aria-describedby')).split(/\s+/).includes('inbox-rail-description'));
        assert.equal(await page.locator('#inbox-rail-description').textContent(), 'Непрочитанных сообщений: 1');
    }
    const inbox = await openInbox(page);
    await rail.locator('#inbox-rail-count').waitFor({ state: 'hidden' });
    const read = page.waitForResponse(res => res.request().method() === 'POST' && /\/api\/messages\/threads\/[^/]+\/read$/.test(res.url()));
    await inbox.locator('.inbox-row').filter({ hasText: text }).click();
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
        const { org } = await accounts.createTeacherWithOrg('Учебный педагог', 'ui-teacher', password, 'Тестовая организация', true);
        await accounts.createUser('student', 'Учебный ученик', 'ui-student', password, { orgId: org.id, consented: true });
        server = await startServer({ port: 0, host: '127.0.0.1', serveStaticUi: true, packaged: false });
        const { url } = server;
        browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH,
            channel: !process.env.CHROMIUM_PATH && !existsSync(chromium.executablePath()) ? 'chrome' : undefined });
        const student = await signIn(browser, url, 'ui-student', password);
        const teacher = await signIn(browser, url, 'ui-teacher', password);

        await writeProgram(student);
        await send(student, await openInbox(student), question, true, async form => {
            await form.locator('input[type=file]').setInputFiles({ name: filename, mimeType: 'text/plain', buffer: Buffer.from(content) });
            await form.getByRole('button', { name: 'Моя программа' }).click();
            await form.getByRole('button', { name: 'program.lua ×' }).waitFor();
        });
        const teachersInbox = await openUnread(teacher, question);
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
        if (process.env.MESSAGING_SCREENSHOT) await teachersInbox.screenshot({ path: process.env.MESSAGING_SCREENSHOT });
        await openUnread(student, reply);
        const staffId = await send(teacher, teachersInbox, staffNote, true, form => form.locator('select').first().selectOption('staff'));

        await student.reload({ waitUntil: 'domcontentloaded' });
        const studentsInbox = await openInbox(student);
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
