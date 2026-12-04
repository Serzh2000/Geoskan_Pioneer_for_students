/**
 * Run against Vite with SIMULATOR_URL and, if needed, CHROMIUM_PATH.
 * CABINET_SCREENSHOTS saves every role, width and theme to a directory.
 * Pass --organizations to verify and capture the directory at 320, 390 and 1280 px.
 * Account operations use synthetic responses within the browser context.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright-core');

const origin = new URL(process.env.SIMULATOR_URL || 'http://127.0.0.1:5187').origin;
const organizationsOnly = process.argv.includes('--organizations');
const learner = { id: 'pupil', role: 'student', fullName: 'Александра Кузнецова', login: 'alexandra' };
const teacher = { id: 'teacher', role: 'teacher', fullName: 'Мария Петрова', login: 'teacher' };
const admin = { id: 'admin', role: 'admin', fullName: 'Ирина Орлова', login: 'admin' };
const orgs = [
    { id: 'main', name: 'Основная', isMain: true, blocked: false, ownerName: 'Ирина Орлова', teachers: 3, students: 18, createdAt: 0, lastActiveAt: null },
    { id: 'club', name: 'Кружок робототехники', isMain: false, blocked: false, ownerName: 'Сергей Волков', teachers: 2, students: 12, createdAt: 0, lastActiveAt: null }
];
const tracks = ['blocks', 'lua', 'python', 'sdk2', 'bricks'];
const byTrack = make => Object.fromEntries(tracks.map(key => [key, make(key)]));
const day = 24 * 60 * 60 * 1000;
const now = Date.now();
const dateKey = daysAgo => new Date(now - daysAgo * day).toLocaleDateString('sv-SE');
const classes = [{ id: 'a', name: '8А' }, { id: 'b', name: '8Б' }, { id: 'c', name: 'Кружок' }];
const firstMission = 'bk-takeoff-land';
const secondMission = 'bk-altitude';
const teacherNote = 'Взлёт и посадка выполнены. В следующей миссии проверь высоту зависания.';
const progress = byTrack(() => ({}));
progress.blocks[firstMission] = { at: now, by: 'teacher', note: teacherNote };
const cabinet = {
    user: learner, progress, classGroup: classes[0],
    activity: {
        days: Object.fromEntries([[0, 2], [1, 1], [2, 3], [5, 2], [8, 1], [12, 4], [17, 2]].map(([offset, checks]) => [dateKey(offset), checks])),
        today: dateKey(0), current: 3, best: 3
    },
    stats: { attempts: 2, solvedChecks: 1, firstTrySolved: 0, lastAttemptAt: now },
    recent: [{ at: now, track: 'blocks', questId: firstMission, solved: true, titles: [], help: 'none', origin: 'own' }]
};

function studentRow(user, classId, done, attempts, lastSeen, stuck = null) {
    const completed = { ...byTrack(() => []), ...done };
    return {
        ...user, role: 'student', classId, createdAt: now - 30 * day, note: '', done: completed,
        counts: byTrack(key => completed[key].length), attemptsTotal: attempts,
        attempts7d: lastSeen > now - 7 * day ? attempts : 0, lastActiveAt: lastSeen,
        lastAttemptAt: attempts ? lastSeen : null, stuck
    };
}

const row = studentRow(learner, 'a', { blocks: [firstMission] }, 2, now);
const students = [
    row,
    studentRow({ id: 'ivan', fullName: 'Иван Крылов', login: 'ivan.krylov' }, 'a', { blocks: [firstMission] }, 7, now,
        { track: 'blocks', questId: secondMission, fails: 4, lastAt: now }),
    studentRow({ id: 'darya', fullName: 'Дарья Мельникова', login: 'darya.melnikova' }, 'b', { blocks: [firstMission, secondMission] }, 5, now - 2 * day),
    studentRow({ id: 'maksim', fullName: 'Максим Соколов', login: 'maksim.sokolov' }, 'b', { blocks: [firstMission] }, 3, now - 11 * day),
    studentRow({ id: 'veronika', fullName: 'Вероника Белова', login: 'veronika.belova' }, 'c', { sdk2: ['sdk2-takeoff-land'] }, 4, now),
    studentRow({ id: 'nikita', fullName: 'Никита Волков', login: 'nikita.volkov' }, null, {}, 0, null)
];

async function check(page, width, theme) {
    let user = learner;
    let adminScope;
    let adminOrganizations = orgs;
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.routeWebSocket('**/*', socket => socket.close());
    const capture = async (role, surface = page) => {
        const directory = process.env.CABINET_SCREENSHOTS;
        if (!directory || !(organizationsOnly || [390, 1280].includes(width))) return;
        await fs.mkdir(directory, { recursive: true });
        await surface.screenshot({
            animations: 'disabled',
            path: path.join(directory, `${role}-${width}-${theme}.png`)
        });
    };
    const api = {
        '/api/me/cabinet': cabinet,
        '/api/teacher/overview': { classes, students, activity: {}, today: cabinet.activity.today },
        '/api/teacher/students/pupil': { student: { ...row, progress } },
        '/api/teacher/students/pupil/activity': cabinet
    };
    await page.route('**/*', route => {
        const { origin: requestedOrigin, pathname } = new URL(route.request().url());
        if (requestedOrigin !== origin) return route.abort();
        if (pathname === '/__cabinet__') return route.fulfill({ contentType: 'text/html', body:
            `<!doctype html><html lang="ru" data-theme="${theme}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body></body></html>` });
        if (pathname === '/api/auth/profile' && route.request().method() === 'PATCH') {
            user = { ...user, fullName: route.request().postDataJSON().fullName };
            return route.fulfill({ json: { user } });
        }
        if (pathname === '/api/teacher/overview') adminScope = route.request().headers()['x-pioneer-org'];
        if (pathname === '/api/admin/orgs') return route.fulfill({ json: { orgs: adminOrganizations } });
        if (pathname.startsWith('/api/')) return route.fulfill({ json: pathname === '/api/auth/me' ? { user } : api[pathname] || {} });
        return ['GET', 'HEAD'].includes(route.request().method()) ? route.continue() : route.abort();
    });
    await page.goto(origin + '/__cabinet__');
    const openStudent = () => page.evaluate(async () => {
        const { restoreSession } = await import('/modules/learning/account.ts');
        await restoreSession();
        const { openStudentCabinet } = await import('/modules/learning/student-cabinet.ts');
        await openStudentCabinet({ openQuest(track, id) { window.openedCabinetQuest = [track, id]; } });
    });
    const fits = async selector => {
        const element = page.locator(selector).first();
        await element.waitFor({ state: 'visible' });
        const box = await element.boundingBox();
        assert.ok(box && box.x >= -1 && box.x + box.width <= width + 1, selector + ' overflows at ' + width + 'px');
    };
    const checkTheme = async () => {
        const colors = await page.locator('.cab-overlay').evaluate(overlay => {
            const style = getComputedStyle(overlay);
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 1;
            const ctx = canvas.getContext('2d');
            const luminance = color => {
                ctx.clearRect(0, 0, 1, 1);
                ctx.fillStyle = color;
                ctx.fillRect(0, 0, 1, 1);
                const channels = Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3), channel => {
                    const value = channel / 255;
                    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
                });
                return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
            };
            const background = luminance(style.backgroundColor);
            const foreground = luminance(style.color);
            const contrast = (Math.max(background, foreground) + 0.05) / (Math.min(background, foreground) + 0.05);
            return { background, contrast };
        });
        assert.ok(colors.contrast >= 4.5, `Body text contrast in ${theme}: ${colors.contrast}`);
        assert.equal(colors.background < 0.2, theme === 'dark', `Expected a ${theme} cabinet background`);
    };
    const section = async (id, selector) => {
        if (width <= 800) {
            const select = page.locator('[data-cab-section]');
            await fits('[data-cab-section]');
            assert.equal(await page.locator(selector).first().isVisible(), false);
            await select.selectOption(id);
            assert.equal(await select.inputValue(), id);
        } else {
            const tab = page.locator(selector).first();
            assert.equal(await page.locator('[data-cab-section]').isVisible(), false);
            await tab.press('Enter');
            assert.equal(await tab.getAttribute('aria-selected'), 'true');
            await page.locator(`${selector}:focus`).waitFor({ state: 'visible', timeout: 3000 });
        }
    };
    const checkAdmin = async () => {
        user = admin;
        await page.evaluate(async () => {
            const { restoreSession } = await import('/modules/learning/account.ts');
            await restoreSession();
            const { openTeacherPanel } = await import('/modules/learning/teacher-panel.ts');
            await openTeacherPanel();
        });
        await section('admin', '[role="tab"][data-view="admin"]');
        await fits('[data-act="admin-open"][data-id="main"]');
        await fits('[data-act="admin-open"][data-id="club"]');
        await page.locator(width <= 800 ? '[data-cab-section]:focus' : '[data-cab-target="admin"]:focus')
            .waitFor({ state: 'visible', timeout: 3000 });
        await checkTheme();
        if (organizationsOnly) {
            const list = page.locator('.cabo-org-list');
            await fits('.cabo-org-list');
            assert.equal(await list.locator('.cabo-org-row').count(), 2);
            await list.getByText('Основная', { exact: true }).first().waitFor();
            await list.getByText('Кружок робототехники', { exact: true }).waitFor();
            if (width <= 800) {
                for (const selector of ['[data-act="admin-scope"]', '[data-cab-section]']) {
                    const styles = await page.locator(selector).evaluate(element => {
                        const styles = getComputedStyle(element);
                        const canvas = document.createElement('canvas');
                        const text = canvas.getContext('2d');
                        text.font = `${styles.fontWeight} ${styles.fontSize} ${styles.fontFamily}`;
                        const selected = text.measureText(element.selectedOptions[0].textContent).width;
                        const inset = parseFloat(styles.paddingRight);
                        const available = element.clientWidth - parseFloat(styles.paddingLeft) - inset;
                        return { appearance: styles.appearance, image: styles.backgroundImage, position: styles.backgroundPositionX, inset, selected, available };
                    });
                    assert.equal(styles.appearance, 'none', selector);
                    assert.notEqual(styles.image, 'none', selector);
                    assert.match(styles.position, /14px/, selector);
                    assert.ok(styles.inset >= 28, `${selector} text padding: ${styles.inset}px`);
                    assert.ok(styles.available >= styles.selected, `${selector} at ${width}px: selected label needs ${styles.selected}px, has ${styles.available}px`);
                }
                if (width === 390 && theme === 'light') await capture('admin-selects', page.locator('.cab-frame-side'));
            }
            await capture('organizations-after');
            if (width === 390 && theme === 'light') await capture('organizations-after-list', list);
            const menu = list.locator('.cabo-org-menu > summary');
            await menu.press('Enter');
            await fits('[data-act="admin-block"][data-id="club"]');
            await fits('[data-act="admin-delete"][data-id="club"]');
            await page.locator('#cabt-content').evaluate(content => { content.scrollTop = 0; });
            await capture('organizations-after-menu');
            await capture('organizations-after-detail', list);
            await page.keyboard.press('Escape');
            assert.equal(await list.locator('[data-act="admin-delete"]').isVisible(), false);
            assert.equal(await menu.evaluate(summary => summary === document.activeElement), true);
            const name = 'Лаборатория авиационных и робототехнических систем «Пионер»';
            adminOrganizations = [
                orgs[0],
                { ...orgs[1], name, ownerName: 'Александра Константиновна Воронцова-Дашкова' }
            ];
            await section('class', '[role="tab"][data-view="class"]');
            await section('admin', '[role="tab"][data-view="admin"]');
            const longName = list.getByRole('heading', { name, exact: true });
            await longName.waitFor();
            assert.ok(await longName.evaluate(heading => heading.scrollWidth <= heading.clientWidth + 1));
            await fits('[data-act="admin-open"][data-id="club"]');
        } else {
            await capture('admin');
        }
        await page.locator('[data-act="admin-open"][data-id="club"]').press('Enter');
        await page.locator('[data-act="open-student"]').first().waitFor();
        assert.equal(adminScope, 'club');
        assert.deepEqual(errors, []);
    };
    if (organizationsOnly) {
        await checkAdmin();
        return;
    }
    await openStudent();
    await capture('student');
    await page.getByText(teacherNote, { exact: true }).waitFor();
    await page.getByRole('heading', { name: 'Последние проверки' }).waitFor();
    if (width === 1280 && process.env.CABINET_SCREENSHOTS) {
        await page.locator('#cab-main').evaluate(main => { main.scrollTop = main.scrollHeight; });
        await capture('student-history');
        await page.locator('#cab-main').evaluate(main => { main.scrollTop = 0; });
    }
    await checkTheme();
    if (width > 800) {
        await page.locator('[data-cab-target="overview"]').press('ArrowDown');
        const missionTab = page.locator('[data-cab-target="missions"]');
        assert.equal(await missionTab.getAttribute('aria-selected'), 'true');
        assert.ok(await missionTab.evaluate(button => button.matches(':focus-visible')));
        await missionTab.press('Home');
        assert.equal(await page.locator('[data-cab-target="overview"]').getAttribute('aria-selected'), 'true');
    }
    for (const tab of ['overview', 'missions', 'awards', 'profile']) {
        await section(tab, '[role="tab"][data-cab-tab="' + tab + '"]');
        await fits('#cab-main');
        await fits('[data-inbox-open]');
        if (tab === 'profile') {
            await fits('[data-cab-name] input');
            const name = page.locator('[data-cab-name] input');
            await name.fill('Александра Смирнова');
            await name.press('Enter');
            await page.getByText('Имя сохранено.', { exact: true }).waitFor();
            assert.equal(await name.inputValue(), 'Александра Смирнова');
        }
        if (tab === 'missions') {
            await page.locator('[data-cab-group]').first().press('Enter');
            await page.locator('[data-cab-group-back]').press('Enter');
            await page.locator('[data-cab-group]').first().waitFor();
        }
    }
    await page.keyboard.press('Escape');
    await page.locator('#cab-main').waitFor({ state: 'hidden' });
    await openStudent();
    await page.locator('[data-cab-track]').selectOption('python');
    const start = page.locator('[data-cab-open]').first();
    const lesson = await start.getAttribute('data-cab-open');
    assert.match(lesson, /^python:.+/);
    await start.press('Enter');
    await page.locator('#cab-main').waitFor({ state: 'hidden' });
    assert.equal((await page.evaluate(() => window.openedCabinetQuest)).join(':'), lesson);
    user = teacher;
    await page.evaluate(async () => {
        const { restoreSession } = await import('/modules/learning/account.ts');
        await restoreSession();
        const { openTeacherPanel } = await import('/modules/learning/teacher-panel.ts');
        await openTeacherPanel();
    });
    await fits('[data-act="open-student"]');
    await fits('[data-inbox-open]');
    await capture('teacher');
    await checkTheme();
    const rosterNames = page.locator('.cabt-name');
    assert.equal(await rosterNames.count(), students.length);
    await page.locator('[data-filter="classId"]').selectOption('a');
    assert.deepEqual(await rosterNames.evaluateAll(nodes => nodes.map(node => node.dataset.id).sort()), ['ivan', 'pupil']);
    await page.locator('[data-filter="status"]').selectOption('stuck');
    assert.deepEqual(await rosterNames.evaluateAll(nodes => nodes.map(node => node.dataset.id)), ['ivan']);
    await page.locator('[data-act="reset-filters"]').click();
    assert.equal(await rosterNames.count(), students.length);
    await page.locator('[data-filter="search"]').fill('имя отсутствует');
    assert.equal(await page.locator('[data-act="open-student"]').count(), 0);
    await page.locator('[data-filter="search"]').clear();
    await page.locator('[data-act="open-student"]').first().waitFor();
    await section('matrix', '[role="tab"][data-view="matrix"]');
    await fits('#cabt-content');
    await page.locator('[data-act="matrix-track"][data-track="blocks"]').press('Enter');
    assert.equal(await page.locator('[data-act="matrix-track"][data-track="blocks"]').getAttribute('aria-selected'), 'true');
    await capture('teacher-missions');
    await section('class', '[role="tab"][data-view="class"]');
    if (width <= 800) {
        await page.locator('[data-cab-section]').selectOption('@classes-open');
    } else {
        await page.locator('.cab-frame-tools [data-act="classes-open"]').press('Enter');
    }
    await fits('[data-form="class-add"]');
    await page.keyboard.press('Escape');
    await page.locator('[data-form="class-add"]').waitFor({ state: 'hidden' });
    await fits('#cabt-content');
    const reportOpener = width <= 800 ? '[data-cab-section]' : '.cab-frame-tools [data-act="report-open"]';
    if (width <= 800) await page.locator(reportOpener).selectOption('@report-open');
    else await page.locator(reportOpener).press('Enter');
    const downloadButton = page.locator('[data-act="csv-summary"]:focus');
    await downloadButton.waitFor({ state: 'visible' });
    await capture('teacher-csv');
    const [download] = await Promise.all([page.waitForEvent('download'), downloadButton.press('Enter')]);
    assert.equal(download.suggestedFilename(), 'itogi-klassa.csv');
    assert.match(await fs.readFile(await download.path(), 'utf8'), /Александра Кузнецова/);
    await page.keyboard.press('Escape');
    await page.locator(`${reportOpener}:focus`).waitFor({ state: 'visible', timeout: 3000 });
    await page.locator('.cabt-name[data-id="pupil"]').click();
    await page.locator('.cabt-student__who').waitFor();
    await fits('.cabt-student__who');
    await fits('[data-form="account"]');
    await capture('teacher-student');
    if (width === 390 && process.env.CABINET_SCREENSHOT) await page.screenshot({ path: process.env.CABINET_SCREENSHOT });
    await page.keyboard.press('Escape');
    await page.locator('#cabt-content').waitFor({ state: 'hidden' });
    await checkAdmin();
}

(async () => {
    const browser = await chromium.launch(process.env.CHROMIUM_PATH
        ? { executablePath: process.env.CHROMIUM_PATH }
        : { channel: 'chrome' });
    try {
        for (const theme of ['light', 'dark']) {
            for (const width of organizationsOnly ? [320, 390, 1280] : [390, 800, 801, 1280]) {
                const page = await browser.newPage({ viewport: { width, height: 844 } });
                await check(page, width, theme);
                await page.close();
                console.log(`Cabinet layout and navigation passed at ${width}px in ${theme}`);
            }
        }
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
