/** node tools/check-roster-layout.mjs — builds the cabinet, serves synthetic accounts and measures rendered rows. */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import express from 'express';
import { chromium } from 'playwright-core';
import { build } from 'vite';

const source = fileURLToPath(new URL('../public/', import.meta.url));
const capture = process.env.CABINET_SCREENSHOTS;
const tracks = ['blocks', 'lua', 'python', 'sdk2', 'bricks'];
const now = Date.now();
const teacher = { id: 'teacher', role: 'teacher', fullName: 'Демо-преподаватель', login: 'demo.mentor' };
const students = [
    ['Вега', 'demo.vega'],
    ['Капитан Синей Планеты', 'demo.student.with.a.long.login_for_the_science_club'],
    ['Испытательница Экспериментального Лунохода', 'demolabexperimentalnavigationstudent0123456789'],
    ['Пилот Альтаир', 'demo.altair']
].map(([fullName, login], index) => {
    const done = Object.fromEntries(tracks.map(track => [track, track === 'blocks' && index !== 0 ? ['bk-takeoff-land'] : []]));
    return { id: 'fixture-' + index, role: 'student', fullName, login, classId: 'test', done,
        counts: Object.fromEntries(tracks.map(track => [track, done[track].length])), attemptsTotal: 4, attempts7d: 4,
        createdAt: now, lastActiveAt: now, lastAttemptAt: now,
        stuck: index < 3 ? { track: index === 0 ? 'lua' : 'blocks', questId: index === 0 ? 'academy-001' : 'bk-altitude', fails: 3 + index, lastAt: now } : null };
});

// Use the production module and stylesheet pipeline; the synthetic page only supplies authentication and sample rows.
const entry = '\0roster-layout-entry';
const compiled = await build({ configFile: false, root: source, publicDir: false, logLevel: 'error',
    plugins: [{ name: 'roster-test-entry', resolveId(id) { if (id === entry) return id; },
        load(id) { if (id === entry) return `import '/style.css';
            import { restoreSession } from '/modules/learning/account.ts';
            import { openTeacherPanel } from '/modules/learning/teacher-panel.ts';
            restoreSession().then(() => openTeacherPanel());`; } }],
    build: { write: false, rollupOptions: { input: entry } } });
const files = new Map(compiled.output.map(file => [ '/' + file.fileName, file ]));
const js = compiled.output.find(file => file.type === 'chunk' && file.isEntry).fileName;
const css = compiled.output.find(file => file.fileName.endsWith('.css')).fileName;
const app = express();
app.get('/', (_req, res) => res.type('html').send(`<!doctype html><html lang="ru" data-theme="dark">
    <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <link rel="stylesheet" href="/${css}"><script type="module" src="/${js}"></script><body></body></html>`));
app.get('/api/auth/me', (_req, res) => res.json({ user: teacher }));
app.get('/api/teacher/overview', (_req, res) => res.json({ students, classes: [{ id: 'test', name: 'Учебная группа' }],
    activity: {}, today: new Date(now).toISOString().slice(0, 10) }));
app.use('/api', (_req, res) => res.json({}));
app.use((req, res, next) => {
    const file = files.get(req.path);
    if (!file) return next();
    res.type(path.extname(file.fileName)).send(file.type === 'chunk' ? file.code : Buffer.from(file.source));
});
app.use(express.static(source));
app.use(express.static(fileURLToPath(new URL('../static/', import.meta.url))));
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');

async function checkBounds(rows, mode) {
    const issues = await rows.evaluateAll(elements => {
        const problems = [];
        let previousBottom = 0;
        const bounds = node => node.getBoundingClientRect();
        for (const row of elements) {
            const container = bounds(row);
            const cell = row.querySelector('.cabt-name').closest('td');
            const identity = bounds(cell);
            if (container.top + 1 < previousBottom) problems.push('rows overlap');
            previousBottom = container.bottom;
            let bottom = container.top;
            for (const node of cell.querySelectorAll('.cabt-name strong, .cabt-name small, .cabt-stuckmark')) {
                const range = document.createRange();
                range.selectNodeContents(node);
                const rect = range.getBoundingClientRect();
                if (rect.top + 1 < bottom || rect.bottom > container.bottom + 1 ||
                    rect.left < identity.left - 1 || rect.right > identity.right + 1) problems.push(node.textContent);
                bottom = rect.bottom;
            }
            const bar = row.querySelector('.cabt-strip__bar');
            if (!bar || bounds(bar).width < 12 || bounds(bar).bottom > container.bottom + 1 ||
                bounds(bar).right > container.right + 1) problems.push('progress outside row or collapsed');
        }
        return problems;
    });
    assert.deepEqual(issues, [], mode);
}

// Earlier published clients put these controls directly in a table cell. Preserve their original DOM contract.
async function legacyRows(page) {
    await page.locator('.cabt-register').evaluate(table => {
        table.className = 'cabt-table';
        for (const cell of table.querySelectorAll('.cabt-register-name')) {
            const identity = cell.firstElementChild;
            cell.className = '';
            cell.dataset.label = 'Ученик';
            identity.replaceWith(...identity.children);
            const progress = cell.parentElement.querySelector('td[data-label="Зачтённые миссии"]');
            progress.className = 'cabt-trackcell';
            progress.dataset.label = 'Blockly';
            progress.replaceChildren(progress.querySelector('.cabt-strip'));
        }
    });
    return page.locator('.cabt-table tbody tr');
}

let browser;
try {
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' });
    if (capture) await mkdir(capture, { recursive: true });
    for (const [width, height, zoom] of [[1320, 900, 1], [1320, 900, 1.5], [390, 844, 1], [320, 690, 1]]) {
        // Browser zoom at fixed physical dimensions reduces the CSS viewport and increases the pixel ratio.
        const page = await browser.newPage({ viewport: { width: Math.floor(width / zoom), height: Math.floor(height / zoom) }, deviceScaleFactor: zoom });
        try {
            await page.goto(`http://127.0.0.1:${server.address().port}/`);
            const current = page.locator('.cabt-register tbody tr');
            await current.first().waitFor();
            await page.evaluate(() => document.fonts.ready);
            assert.equal(await current.count(), students.length);
            assert.equal(await page.locator('.cabt-stuckmark').count(), 3);
            const firstSteps = current.filter({ hasText: 'demo.vega' });
            assert.equal(await firstSteps.locator('.cabt-track-summary > span').first().innerText(), 'Lua');
            assert.equal(await firstSteps.locator('.cabt-strip__num').evaluate(node => node.firstChild.textContent), '0');
            assert.ok(await page.locator('.cab-frame-title img').evaluate(img => img.complete && img.naturalWidth > 0));
            const mode = `${width}px-${zoom * 100}pct`;
            await checkBounds(current, 'current ' + mode);
            if (capture) await page.screenshot({ path: path.join(capture, 'teacher-roster-' + mode + '.png'), animations: 'disabled' });
            await checkBounds(await legacyRows(page), 'legacy ' + mode);
            console.log('Current and legacy student rows passed at ' + mode);
        } finally { await page.close(); }
    }
} finally {
    await browser?.close();
    server.close();
}
