/** Run against Vite with SIMULATOR_URL and, if needed, CHROMIUM_PATH. Uses synthetic accounts and no server writes. */
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');

const origin = new URL(process.env.SIMULATOR_URL || 'http://127.0.0.1:5187').origin;
const learner = { id: 'pupil', role: 'student', fullName: 'Александра Кузнецова', login: 'alexandra' };
const teacher = { id: 'teacher', role: 'teacher', fullName: 'Учитель', login: 'teacher' };
const tracks = ['blocks', 'lua', 'python', 'sdk2', 'bricks'];
const byTrack = make => Object.fromEntries(tracks.map(key => [key, make()]));
const progress = byTrack(() => ({}));
const cabinet = {
    user: learner, progress, classGroup: { id: 'a', name: '8А' },
    activity: { days: {}, today: '2026-12-03', current: 0, best: 0 },
    stats: { attempts: 0, solvedChecks: 0, firstTrySolved: 0, lastAttemptAt: null }, recent: []
};
const row = {
    ...learner, classId: 'a', createdAt: Date.UTC(2026, 11, 1), counts: byTrack(() => 0), lastActiveAt: null, note: '',
    done: byTrack(() => []), attemptsTotal: 0, attempts7d: 0, lastAttemptAt: null, stuck: null
};

async function check(page, width) {
    let user = learner;
    const api = {
        '/api/me/cabinet': cabinet,
        '/api/teacher/overview': { classes: [cabinet.classGroup], students: [row], activity: {}, today: cabinet.activity.today },
        '/api/teacher/students/pupil': { student: { ...row, progress } },
        '/api/teacher/students/pupil/activity': cabinet
    };
    await page.route('**/*', route => {
        const { origin: requestedOrigin, pathname } = new URL(route.request().url());
        if (requestedOrigin !== origin) return route.abort();
        if (pathname === '/__cabinet__') return route.fulfill({ contentType: 'text/html', body:
            '<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body></body></html>' });
        if (pathname.startsWith('/api/')) return route.fulfill({ json: pathname === '/api/auth/me' ? { user } : api[pathname] || {} });
        return route.continue();
    });
    await page.goto(origin + '/__cabinet__');
    await page.evaluate(async () => {
        const { restoreSession } = await import('/modules/learning/account.ts');
        await restoreSession();
        const { openStudentCabinet } = await import('/modules/learning/student-cabinet.ts');
        await openStudentCabinet({ openQuest() {} });
    });
    const fits = async selector => {
        const box = await page.locator(selector).first().boundingBox();
        assert.ok(box && box.x >= -1 && box.x + box.width <= width + 1, selector + ' overflows at ' + width + 'px');
    };
    for (const tab of ['overview', 'missions', 'awards', 'profile']) {
        await page.locator('[data-cab-tab="' + tab + '"]').first().click();
        await fits('#cab-main');
        await fits('[data-inbox-open]');
        if (tab === 'profile') await fits('[data-cab-name] input');
    }
    await page.locator('[data-cab-close]').click();
    user = teacher;
    await page.evaluate(async () => {
        const { restoreSession } = await import('/modules/learning/account.ts');
        await restoreSession();
        const { openTeacherPanel } = await import('/modules/learning/teacher-panel.ts');
        await openTeacherPanel();
    });
    await fits('[data-act="open-student"]');
    await fits('[data-inbox-open]');
    await page.locator('[data-act="open-student"]').first().click();
    await page.locator('.cabt-student__who').waitFor();
    await fits('.cabt-student__who');
    await fits('[data-form="account"]');
    if (width === 390 && process.env.CABINET_SCREENSHOT) await page.screenshot({ path: process.env.CABINET_SCREENSHOT });
}

(async () => {
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
    try {
        for (const width of [390, 1280]) {
            const page = await browser.newPage({ viewport: { width, height: 844 } });
            await check(page, width);
            await page.close();
            console.log('Cabinet layout and navigation passed at ' + width + 'px');
        }
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
