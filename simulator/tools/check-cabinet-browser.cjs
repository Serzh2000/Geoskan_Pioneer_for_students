/**
 * Run against Vite with SIMULATOR_URL and, if needed, CHROMIUM_PATH.
 * CABINET_SCREENSHOTS saves every role, width and theme to a directory.
 * Pass --organizations to verify and capture the directory at 320, 390 and 1280 px.
 * Pass --deep to check the role journeys and short viewports.
 * Account operations use synthetic responses within the browser context.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright-core');

const origin = new URL(process.env.SIMULATOR_URL || 'http://127.0.0.1:5187').origin;
const organizationsOnly = process.argv.includes('--organizations');
const deep = process.argv.includes('--deep');
const longOrganization = 'Лаборатория авиационных и робототехнических систем «Пионер»';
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
const issue = 'Дрон не достиг высоты 2 м';
const failedCheck = { at: now, track: 'blocks', questId: secondMission, solved: false, titles: [issue], help: 'none', origin: 'own' };
const progress = byTrack(() => ({}));
progress.blocks[firstMission] = { at: now, by: 'teacher', note: teacherNote };
const cabinet = {
    user: learner, progress, classGroup: classes[0],
    activity: {
        days: Object.fromEntries([[0, 2], [1, 1], [2, 3], [5, 2], [8, 1], [12, 4], [17, 2]].map(([offset, checks]) => [dateKey(offset), checks])),
        today: dateKey(0), current: 3, best: 3
    },
    stats: { attempts: 2, solvedChecks: 1, firstTrySolved: 0, lastAttemptAt: now },
    recent: [failedCheck, { at: now - day, track: 'blocks', questId: firstMission, solved: true, titles: [], help: 'none', origin: 'own' }]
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

async function checkProfileLayout(page) {
    const profile = page.locator('.student-profile');
    const summary = profile.locator('summary');
    for (const expanded of [false, true]) {
        if (expanded) await summary.click();
        const { width, boxes } = await profile.evaluate(element => ({
            width: element.getBoundingClientRect().width,
            boxes: [...element.children].map(child => child.getBoundingClientRect().toJSON())
        }));
        const [identity, security, actions] = boxes;
        assert.equal(boxes.length, 3);
        const diagnostic = 'Profile overlap: ' + JSON.stringify({ width, expanded, boxes });
        if (width >= 650) {
            assert.ok(identity.right <= security.left && actions.right <= security.left, diagnostic);
            assert.ok(identity.bottom <= actions.top && identity.top === security.top, diagnostic);
        } else {
            assert.ok(identity.bottom <= security.top && security.bottom <= actions.top, diagnostic);
        }
        assert.equal(await profile.locator('details').evaluate(details => details.open), expanded);
    }
    await summary.click();
}

async function check(page, width, theme) {
    let user = learner;
    let adminScope;
    let teamScope;
    let directoryGate;
    let directoryRequests = 0;
    let adminOrganizations = orgs;
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.routeWebSocket('**/*', socket => socket.close());
    const capture = async (role, surface = page) => {
        const directory = process.env.CABINET_SCREENSHOTS;
        if (!directory || !(organizationsOnly || [390, 1280].includes(width))) return;
        if (deep && !['student-profile', 'teacher-missions', 'teacher-chapter', 'admin-long-organization', 'admin-team', 'admin-scope'].includes(role)) return;
        await fs.mkdir(directory, { recursive: true });
        const suffix = page.viewportSize().height < 700 ? '-short' : '';
        await surface.screenshot({
            animations: 'disabled',
            path: path.join(directory, `${deep ? 'browser-' : ''}${role}-${width}-${theme}${suffix}.png`)
        });
    };
    const api = {
        '/api/me/cabinet': cabinet,
        '/api/me/attempts': { attempts: [{ ...failedCheck, code: 'sample-failed-program' }] },
        '/api/teacher/overview': { classes, students, activity: {}, today: cabinet.activity.today },
        '/api/teacher/students/pupil': { student: { ...row, progress } },
        '/api/teacher/students/pupil/activity': cabinet
    };
    await page.route('**/*', async route => {
        const { origin: requestedOrigin, pathname } = new URL(route.request().url());
        if (requestedOrigin !== origin) return route.abort();
        if (pathname === '/__cabinet__') return route.fulfill({ contentType: 'text/html', body:
            `<!doctype html><html lang="ru" data-theme="${theme}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body></body></html>` });
        if (pathname === '/api/auth/profile' && route.request().method() === 'PATCH') {
            user = { ...user, fullName: route.request().postDataJSON().fullName };
            return route.fulfill({ json: { user } });
        }
        if (pathname === '/api/teacher/overview') {
            adminScope = route.request().headers()['x-pioneer-org'];
            if (deep && adminScope && adminScope !== '*') {
                const roster = adminScope === 'club' ? [students[2]] : students.filter(person => person.id !== 'darya');
                return route.fulfill({ json: { ...api[pathname], students: roster } });
            }
        }
        if (pathname === '/api/org') {
            teamScope = route.request().headers()['x-pioneer-org'];
            const org = adminOrganizations.find(org => org.id === teamScope) ?? adminOrganizations[0];
            return route.fulfill({ json: {
                org: { ...org, ownerId: 'synthetic-owner', canManageTeam: true },
                teachers: [{ id: 'synthetic-owner', fullName: 'Наталья Беляева', login: 'natalia', role: 'teacher', isOwner: true, lastActiveAt: now }],
                invites: [],
                counts: { students: org.students, teachers: org.teachers }
            } });
        }
        if (pathname === '/api/admin/orgs') {
            directoryRequests++;
            if (directoryGate) await directoryGate;
            return route.fulfill({ json: { orgs: adminOrganizations } });
        }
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
        // The directory refresh can replace a visible button. Resolve the current node and its bounds in the same frame.
        const measure = ({ selector, diagnose }) => {
            const node = document.querySelector(selector);
            if (!node) return diagnose ? 'element absent' : false;
            const rect = node.getBoundingClientRect();
            const main = node.closest('.cab-frame-main')?.getBoundingClientRect();
            const left = Math.max(0, main?.left ?? 0);
            const right = Math.min(innerWidth, main?.right ?? innerWidth);
            const busy = !!node.closest('[aria-busy="true"]');
            if (diagnose) return { x: rect.x, right: rect.right, width: rect.width, height: rect.height, leftLimit: left, rightLimit: right, busy };
            return !busy && rect.width > 0 && rect.height > 0 && rect.left >= left - 1 && rect.right <= right + 1;
        };
        try {
            await page.waitForFunction(measure, { selector, diagnose: false }, { polling: 'raf', timeout: 5000 });
        } catch (error) {
            const state = await page.evaluate(measure, { selector, diagnose: true });
            throw new Error(selector + ' failed layout at ' + width + 'px: ' + JSON.stringify(state), { cause: error });
        }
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
    const checkPicker = async selector => {
        const picker = page.locator(selector);
        const label = picker.locator('..').locator('[data-cab-picked]');
        assert.equal(await label.textContent(), await picker.evaluate(field => field.selectedOptions[0].textContent));
        assert.ok(await label.evaluate(value => value.scrollWidth <= value.clientWidth + 1));
        const styles = await picker.evaluate(element => {
            const style = getComputedStyle(element);
            return { appearance: style.appearance, image: style.backgroundImage, position: style.backgroundPositionX, inset: parseFloat(style.paddingRight) };
        });
        assert.equal(styles.appearance, 'none', selector);
        assert.notEqual(styles.image, 'none', selector);
        assert.match(styles.position, /20px/, selector);
        assert.ok(styles.inset >= 48, `${selector} text padding: ${styles.inset}px`);
    };
    const checkAdmin = async () => {
        user = admin;
        let completeDirectory;
        if (width === 801) directoryGate = new Promise(resolve => { completeDirectory = resolve; });
        if (deep) {
            adminOrganizations = [orgs[0], { ...orgs[1], name: longOrganization, ownerName: 'Александра Константиновна Воронцова-Дашкова' }];
        }
        await page.evaluate(async () => {
            const { restoreSession } = await import('/modules/learning/account.ts');
            await restoreSession();
            const { openTeacherPanel } = await import('/modules/learning/teacher-panel.ts');
            await openTeacherPanel();
        });
        await section('admin', '[role="tab"][data-view="admin"]');
        completeDirectory?.();
        await fits('[data-act="admin-open"][data-id="main"]');
        await fits('[data-act="admin-open"][data-id="club"]');
        if (completeDirectory) assert.equal(directoryRequests, 1, 'Opening the directory must reuse the in-flight request');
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
                    await checkPicker(selector);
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
        } else if (deep) {
            const list = page.locator('.cabo-org-list');
            const name = list.getByRole('heading', { name: longOrganization, exact: true });
            assert.ok(await name.evaluate(heading => heading.scrollWidth <= heading.clientWidth + 1));
            await page.locator('[data-filter="org-search"]').fill('Воронцова-Дашкова');
            assert.equal(await list.locator('.cabo-org-row').count(), 1);
            await page.locator('[data-filter="org-access"]').selectOption('blocked');
            await page.getByRole('heading', { name: 'Организации не найдены' }).waitFor();
            await page.locator('[data-act="reset-org-filters"]').press('Enter');
            assert.equal(await list.locator('.cabo-org-row').count(), 2);
            await page.locator('[data-filter="org-search"]:focus').waitFor();
            await capture('admin-long-organization');
            const team = page.locator('[data-act="admin-team"][data-id="club"]');
            await team.press('Enter');
            await page.getByText('Наталья Беляева', { exact: true }).waitFor();
            assert.equal(teamScope, 'club');
            await page.locator('#cabo-team-h:focus').waitFor();
            await capture('admin-team');
            for (const kind of ['student', 'teacher']) {
                await page.locator(`[data-keep="invite-create-${kind}"]`).press('Enter');
                await fits(`[data-form="invite-create"][data-kind="${kind}"] [name="maxUses"]`);
                assert.ok(await page.locator('#cabt-content').evaluate(main => main.scrollWidth <= main.clientWidth + 1),
                    `Invitation form for ${kind} overflows at ${width}px`);
            }
            await page.locator('[data-act="admin-directory-back"]').press('Enter');
            await page.locator('[data-act="admin-team"][data-id="club"]:focus').waitFor();
            const scope = page.locator('[data-act="admin-scope"]');
            await scope.focus();
            await scope.selectOption('club');
            await page.locator('.cabt-name[data-id="darya"]').waitFor();
            assert.equal(adminScope, 'club');
            await page.locator('[data-act="admin-directory-back"]').press('Enter');
            await page.locator('[data-act="admin-scope"]:focus').waitFor();
        } else {
            await capture('admin');
        }
        await page.locator('[data-act="admin-open"][data-id="club"]').press('Enter');
        await page.locator('[data-act="open-student"]').first().waitFor();
        assert.equal(adminScope, 'club');
        if (deep) {
            assert.equal(await page.locator('[data-act="admin-scope"]').inputValue(), 'club');
            assert.deepEqual(await page.locator('.cabt-name').evaluateAll(nodes => nodes.map(node => node.dataset.id)), ['darya']);
            assert.equal(await page.locator('.cabo-scope-name').textContent(), longOrganization);
            await checkPicker('[data-act="admin-scope"]');
            if (width <= 800) {
                await checkPicker('[data-cab-section]');
                await checkPicker('[data-filter="classId"]');
                await checkPicker('[data-filter="status"]');
            }
            await capture('admin-scope');
            await page.locator('[data-act="admin-scope"]').selectOption('main');
            await page.locator('.cabt-name[data-id="pupil"]').waitFor();
            assert.equal(adminScope, 'main');
            assert.equal(await page.locator('.cabt-name[data-id="darya"]').count(), 0);
            await page.locator('[data-act="admin-scope"]').selectOption('*');
            await page.locator('.cabt-name[data-id="darya"]').waitFor();
            assert.equal(adminScope, '*');
        }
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
    if (deep) {
        const failed = page.locator('[data-cab-entry="recent-0"]');
        assert.match(await failed.textContent(), new RegExp(issue));
        await failed.press('Enter');
        const record = page.locator('.student-record');
        await record.getByText(issue, { exact: true }).waitFor();
        assert.equal(await record.locator('[data-cab-history] pre').textContent(), 'sample-failed-program');
        await page.locator('[data-cab-entry-back]').press('Enter');
        await page.locator('[data-cab-entry="recent-0"]:focus').waitFor();
        await failed.press('Enter');
        await record.locator(`[data-cab-open="blocks:${secondMission}"]`).press('Enter');
        await page.locator('#cab-main').waitFor({ state: 'hidden' });
        assert.deepEqual(await page.evaluate(() => window.openedCabinetQuest), ['blocks', secondMission]);
        await openStudent();
    }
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
            await checkProfileLayout(page);
            await capture('student-profile');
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
    if (deep) {
        const classFilter = page.locator('#cabt-content [data-filter="classId"]');
        await classFilter.selectOption('a');
        const cell = page.locator('[data-act="open-student"][data-id="pupil"][data-track="blocks"][data-group="flight"]');
        await cell.press('Enter');
        const chapter = page.locator('[data-act="group-toggle"][data-group="blocks:flight"][aria-expanded="true"]');
        await chapter.waitFor();
        await page.locator('[data-act="group-toggle"][data-group="blocks:flight"]:focus').waitFor();
        await capture('teacher-chapter');
        await page.locator('[data-act="student-back"]').press('Enter');
        await page.locator('[data-act="open-student"][data-id="pupil"][data-track="blocks"][data-group="flight"]:focus').waitFor();
        assert.equal(await classFilter.inputValue(), 'a');
    }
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
    await page.locator('[data-act="student-section"][data-section="account"]').press('Enter');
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
        const viewports = (deep ? [320, 390, 800, 801, 1280] : organizationsOnly ? [320, 390, 1280] : [390, 800, 801, 1280])
            .map(width => ({ width, height: 844 }));
        if (deep) viewports.push({ width: 390, height: 620 });
        for (const theme of ['light', 'dark']) {
            for (const viewport of viewports) {
                const page = await browser.newPage({ viewport });
                await check(page, viewport.width, theme);
                await page.close();
                console.log(`Cabinet layout and navigation passed at ${viewport.width}×${viewport.height} in ${theme}`);
            }
        }
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
