import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { build } from 'vite';

const origin = 'http://pioneer.test';
const result = await build({
    configFile: false,
    publicDir: false,
    logLevel: 'warn',
    build: { write: false, minify: false, rolldownOptions: { input: 'access-history-fixture', preserveEntrySignatures: 'strict' } },
    plugins: [{ name: 'access-history-fixture',
        resolveId(id) { if (id === 'access-history-fixture') return '\0access-history-fixture'; },
        load(id) {
            if (id === '\0access-history-fixture') return `
                export { restoreSession } from '/public/modules/learning/account.ts';
                export { openTeacherPanel } from '/public/modules/learning/teacher-panel.ts';
            `;
        }
    }]
});
const chunks = new Map((Array.isArray(result) ? result[0] : result).output.filter(chunk => chunk.type === 'chunk').map(chunk => [chunk.fileName, chunk]));
const entry = [...chunks.values()].find(chunk => chunk.isEntry);
let browser;
try {
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH,
        channel: !process.env.CHROMIUM_PATH && !existsSync(chromium.executablePath()) ? 'chrome' : undefined });
    const page = await browser.newPage();
    await page.route(origin + '/test-cabinet', route => route.fulfill({ contentType: 'text/html',
        body: '<!doctype html><title>Access history UI test</title>' }));
    for (const chunk of chunks.values()) {
        await page.route(origin + '/' + chunk.fileName, route => route.fulfill({ contentType: 'text/javascript', body: chunk.code }));
    }
    const delayed = Promise.withResolvers();
    const release = Promise.withResolvers();
    const row = { at: Date.now(), kind: 'login', ip: '203.0.113.20', region: 'Учебный регион', sourceHost: 'class.example' };
    await page.route('**/api/**', async route => {
        const url = new URL(route.request().url());
        const login = url.searchParams.get('login');
        if (url.pathname === '/api/auth/me') return route.fulfill({ json: {
            user: { id: 'test-admin', role: 'admin', fullName: 'Тест', login: 'admin' }
        } });
        if (url.pathname === '/api/admin/access-history') {
            if (login === 'unknown') return route.fulfill({ status: 404, json: { error: 'Аккаунт не найден.' } });
            if (login === 'forbidden') return route.fulfill({ status: 403, json: { error: 'Доступ запрещён.' } });
            if (login === 'slow') {
                delayed.resolve();
                await release.promise;
            }
            return route.fulfill({ json: { fullName: login === 'slow' ? 'Старый ответ' : 'Иван Петров',
                entries: login === 'empty' ? [] : [row] } });
        }
        return route.fulfill({ json: url.pathname === '/api/teacher/overview' ?
            { classes: [], students: [], activity: {}, today: '2026-12-04' } : { orgs: [] } });
    });
    await page.goto(origin + '/test-cabinet');
    await page.evaluate(async entryPath => {
        const { restoreSession, openTeacherPanel } = await import(entryPath);
        await restoreSession();
        await openTeacherPanel();
    }, '/' + entry.fileName);
    const access = page.locator('[data-view="access"]');
    await access.click();
    const form = page.locator('[data-form="access-history"]');
    async function search(login) {
        await form.getByRole('searchbox').fill(login);
        await form.getByRole('button').click();
    }
    await search('pupil');
    await page.getByRole('heading', { name: 'Иван Петров' }).waitFor();
    await page.getByRole('cell', { name: row.ip }).waitFor();
    await search('unknown');
    await page.getByRole('alert').filter({ hasText: 'Аккаунт не найден.' }).waitFor();
    assert.equal(await page.getByRole('heading', { name: 'Иван Петров' }).count(), 0);
    await search('empty');
    await page.getByRole('heading', { name: 'Иван Петров' }).waitFor();
    await page.getByRole('status').filter({ hasText: 'записей о входе нет' }).waitFor();
    await search('forbidden');
    await page.getByRole('alert').filter({ hasText: 'Доступ запрещён.' }).waitFor();
    await search('slow');
    await delayed.promise;
    await page.locator('[data-view="class"]').click();
    await access.click();
    await search('pupil');
    await page.getByRole('heading', { name: 'Иван Петров' }).waitFor();
    const response = page.waitForResponse('**/api/admin/access-history?login=slow');
    release.resolve();
    await (await response).finished();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.getByRole('heading', { name: 'Старый ответ' }).count(), 0);
    assert.equal(await page.getByRole('heading', { name: 'Иван Петров' }).count(), 1);
    console.log('Admin access history search passed in Chromium.');
} finally {
    await browser?.close();
}
