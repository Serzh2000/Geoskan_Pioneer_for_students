/**
 * Run against a running local demo: node tools/check-cabinet-wide.cjs
 * Optional: SIMULATOR_URL, CHROMIUM_PATH, CABINET_SCREENSHOTS.
 * This exercises real demo accounts and saves no changes to class data.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright-core');

const origin = new URL(process.env.SIMULATOR_URL || 'http://localhost:3014').origin;
const screenshots = process.env.CABINET_SCREENSHOTS;
const viewports = [
    { width: 390, height: 844 },
    { width: 2560, height: 1440 },
    { width: 3840, height: 2160 }
];
const staffMain = '#cabt-content';
const activeCard = '.cabt-student';

async function metrics(page, selector, mainSelector) {
    await page.locator(selector).waitFor();
    return page.locator(selector).evaluate((target, mainSelector) => {
        const main = document.querySelector(mainSelector);
        const style = getComputedStyle(main);
        const bounds = target.getBoundingClientRect();
        return {
            viewport: innerWidth,
            root: document.documentElement.scrollWidth,
            mainWidth: main.clientWidth,
            mainScrollWidth: main.scrollWidth,
            workWidth: main.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
            left: bounds.left, right: bounds.right, width: bounds.width
        };
    }, mainSelector);
}

async function verifySurface(page, selector, mainSelector, wide = false) {
    const layout = await metrics(page, selector, mainSelector);
    const diagnostic = selector + ' ' + JSON.stringify(layout);
    assert.ok(layout.root <= layout.viewport + 1, 'Document overflow: ' + diagnostic);
    assert.ok(layout.mainScrollWidth <= layout.mainWidth + 1, 'Cabinet overflow: ' + diagnostic);
    assert.ok(layout.left >= -1 && layout.right <= layout.viewport + 1, 'Target off screen: ' + diagnostic);
    assert.ok(layout.width >= 0.98 * layout.workWidth, 'Unused work area: ' + diagnostic);
    if (wide) assert.ok(layout.workWidth >= 0.80 * layout.viewport, 'Wide view capped: ' + diagnostic);
    return layout;
}

async function capture(page, name) {
    if (!screenshots) return;
    await page.screenshot({
        path: path.join(screenshots, `${name}-${page.viewportSize().width}.png`),
        animations: 'disabled', timeout: 30_000
    });
}

async function verifyCardOrder(page) {
    const card = page.locator(activeCard);
    const rows = await card.evaluate(element => ['.cabt-student__head', '.cabt-student-nav', '#cabt-student-study']
        .map(selector => element.querySelector(selector).getBoundingClientRect().top));
    assert.ok(rows[0] < rows[1] && rows[1] < rows[2], 'Student title and navigation must precede missions: ' + rows);
}

async function section(page, id) {
    const picker = page.locator('.cab-frame [data-cab-section]');
    if (await picker.isVisible()) await picker.selectOption(id);
    else await page.locator(`[role="tab"][data-view="${id}"]`).click();
    await page.locator(`${staffMain}[data-cab-current="${id}"]`).waitFor();
}

async function verifyRole(page, role, url) {
    const response = await page.goto(origin + url, { waitUntil: 'domcontentloaded' });
    assert.equal(response.status(), 200, url);
    const main = role === 'student' ? '#cab-main' : staffMain;
    await page.locator(main).waitFor();
    await page.locator('#app-splash').waitFor({ state: 'hidden' });
    const state = await page.evaluate(async () => ({
        path: location.pathname,
        hasDemo: new URL(location.href).searchParams.has('demo'),
        ...(await (await fetch('/api/auth/me', { credentials: 'same-origin' })).json())
    }));
    assert.equal(state.path, '/');
    assert.equal(state.hasDemo, false);
    assert.equal(state.user?.role, role);
    assert.equal(state.user?.login, role === 'student' ? 'demo.student02' : 'demo.teacher');
}

async function check(page) {
    const width = page.viewportSize().width;
    const desktop = width > 1000;
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await verifyRole(page, 'student', '/demo=student');
    await verifyRole(page, 'student', '/?demo=student');
    await capture(page, 'student');

    await verifyRole(page, 'teacher', '/?demo=teacher');
    await page.locator('.cabt-register .cabt-name').first().waitFor();
    const register = await verifySurface(page, '.cabt-register', staffMain);
    await capture(page, 'teacher-register');
    await section(page, 'org');
    const workspace = await verifySurface(page, '.cabo-workspace', staffMain, desktop);
    for (const selector of ['#cabo-students-h', '#cabo-team-h']) await page.locator(selector).waitFor();
    const classSelect = page.locator('[data-org-class]');
    const classId = await classSelect.evaluate(select => [...select.options].find(option => option.value).value);
    await classSelect.selectOption(classId);
    await capture(page, 'teacher-team');
    await page.locator('[data-act="org-class"][data-destination="matrix"]').click();
    await page.locator('.cabt-gm tbody tr').first().waitFor();
    assert.equal(await page.locator(`${staffMain} [data-filter="classId"]`).inputValue(), classId);
    const matrix = await verifySurface(page, '.cabt-journal-layout', staffMain, desktop);
    const table = await page.locator('.cabt-matrixwrap').evaluate(region => ({
        width: region.querySelector('table').getBoundingClientRect().width,
        regionWidth: region.clientWidth, regionScrollWidth: region.scrollWidth,
        sheetWidth: region.closest('.cabt-journal-sheet').clientWidth
    }));
    assert.ok(table.regionWidth >= table.sheetWidth - 2, 'Matrix region does not fill its column');
    assert.ok(table.width >= table.regionWidth - 2, 'Matrix table leaves unused space: ' + JSON.stringify(table));
    if (desktop) assert.ok(table.regionScrollWidth <= table.regionWidth + 1, 'Matrix scrolls at desktop width');
    else assert.ok(table.regionScrollWidth > table.regionWidth, 'Narrow matrix cannot scroll through all chapters');
    await capture(page, 'teacher-matrix');

    await section(page, 'class');
    await page.locator(`${staffMain} [data-filter="classId"]`).selectOption('');
    const studentRow = login => page.locator('.cabt-name').filter({ hasText: login });
    await studentRow('demo.student05').click();
    const empty = await verifySurface(page, activeCard, staffMain, desktop);
    await verifyCardOrder(page);
    assert.match(await page.locator('.cabt-study-empty').innerText(), /ещё не отправлял/);
    assert.match(await page.locator('.cabt-study-next').innerText(), /Первая миссия/);
    await capture(page, 'teacher-empty');
    await page.locator('[data-act="student-back"]').click();
    await studentRow('demo.student02').click();
    const active = await verifySurface(page, activeCard, staffMain, desktop);
    await verifyCardOrder(page);
    assert.match(await page.locator('.cabt-study-focus').innerText(), /Нужна помощь|Последняя проверка/);
    await capture(page, 'teacher-active');
    await page.locator('.cabt-study-focus button').click();
    await page.locator('.cabt-attempt').first().waitFor();
    await verifySurface(page, '.cabt-review', staffMain, desktop);
    await capture(page, 'teacher-attempt');
    await page.locator('[data-act="student-section"][data-section="history"]').click();
    await page.locator('.cabt-student-recent button').first().waitFor();
    await verifySurface(page, '#cabt-student-history', staffMain, desktop);
    await page.locator('[data-act="student-section"][data-section="account"]').click();
    await page.locator('[data-form="account"]').waitFor();
    assert.equal(await page.locator('[data-act="delete-student"]').isVisible(), false);
    assert.deepEqual(pageErrors, [], 'Uncaught browser errors');
    console.log(JSON.stringify({
        viewport: page.viewportSize(), register: register.width, organization: workspace.width,
        matrix: { workspace: matrix.width, region: table.regionWidth, table: table.width }, empty: empty.width, active: active.width
    }));
}

(async () => {
    if (screenshots) await fs.mkdir(screenshots, { recursive: true });
    const browser = await chromium.launch(process.env.CHROMIUM_PATH
        ? { executablePath: process.env.CHROMIUM_PATH }
        : { channel: 'chrome' });
    try {
        for (const viewport of viewports) {
            const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
            page.setDefaultTimeout(20_000);
            try {
                await check(page);
            } finally {
                await page.close();
            }
        }
    } finally {
        await browser.close();
    }
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
