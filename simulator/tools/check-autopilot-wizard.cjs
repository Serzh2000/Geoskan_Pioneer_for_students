/**
 * Run against a running local demo: node tools/check-autopilot-wizard.cjs
 * Use --exchange for the Files and board tab on desktop and mobile.
 * Optional: SIMULATOR_URL, CHROMIUM_PATH, AUTOPILOT_SCREENSHOTS.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright-core');

const url = process.env.SIMULATOR_URL || 'http://127.0.0.1:3014/';
const screenshots = process.env.AUTOPILOT_SCREENSHOTS;
const exchangeOnly = process.argv.includes('--exchange');
const desktop = exchangeOnly ? { width: 1579, height: 1013 } : { width: 1280, height: 800 };
const viewports = [desktop, { width: 390, height: 844 }];
const parameter = 'Flight_com_takeoffAlt';
const mini2Parameter = 'ICM40609_gyroRange';

async function capture(page, screen, mobile) {
    if (!screenshots) return;
    const file = `autopilot-live-${screen}${mobile ? '-mobile' : ''}.png`;
    await page.screenshot({ path: path.join(screenshots, file), animations: 'disabled' });
}

async function checkLayout(page) {
    const dialog = page.locator('.autopilot-params-modal');
    const { scrollWidth, viewportWidth, viewportHeight } = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth, viewportWidth: innerWidth, viewportHeight: innerHeight
    }));
    const bounds = await dialog.boundingBox();
    assert.ok(scrollWidth <= viewportWidth + 1, 'Document overflows horizontally');
    assert.ok(bounds && bounds.x >= -1 && bounds.y >= -1
        && bounds.x + bounds.width <= viewportWidth + 1
        && bounds.y + bounds.height <= viewportHeight + 1, 'Wizard exceeds the viewport');
}

async function checkExchange(page, mobile) {
    const openTab = () => page.locator('#autopilot-tab-profile').click();
    const action = id => page.locator(`#autopilot-params-body [data-action="${id}"]`);
    const file = page.getByRole('region', { name: 'Файл профиля', exact: true });
    const usb = page.getByRole('region', { name: 'Плата по USB', exact: true });
    await openTab();
    await file.waitFor();
    await usb.waitFor();
    await page.getByRole('heading', { name: /Отличия от шаблона/ }).waitFor();
    const home = page.locator('#autopilot-params-body');
    assert.equal(await home.locator('#autopilot-author-input').count(), 0);
    assert.doesNotMatch(await home.innerText(), /Локальный пользователь|Кто вносит изменения/);
    for (const [name, region] of [['pick:to-sim', file], ['export', file], ['drone-read', usb], ['pick:to-drone', usb]]) {
        const button = region.locator(`[data-action="${name}"]`);
        assert.ok(await button.isVisible() && await button.isEnabled(), name);
    }
    assert.ok(await action('reset').isVisible());
    await checkLayout(page);
    const contentFits = await home.evaluate(el => [el, ...el.querySelectorAll('section, [role="region"]')].every(section =>
        section.scrollWidth <= section.clientWidth + 1));
    assert.ok(contentFits, 'Exchange section overflows its own width');
    const panelWidth = (await home.boundingBox()).width;
    const rects = await Promise.all([file, usb, action('edit-profile-param').first()].map(el => el.boundingBox()));
    assert.ok(rects.every(rect => rect && rect.x >= 0 && rect.x + rect.width <= page.viewportSize().width + 1),
        'Profile controls overflow horizontally');
    const contentWidth = Math.max(...rects.map(r => r.x + r.width)) - Math.min(...rects.map(r => r.x));
    if (!mobile) assert.ok(contentWidth > panelWidth * 0.85, 'Profile workspace still occupies only a narrow central column');
    assert.equal(await page.locator('html').getAttribute('data-theme'), mobile ? 'light' : 'dark');
    const width = page.viewportSize().width;
    if (screenshots) {
        await page.screenshot({ path: path.join(screenshots, `files-board-${width}.png`), animations: 'disabled' });
        if (mobile && (await action('reset').boundingBox()).y > page.viewportSize().height) {
            await action('reset').scrollIntoViewIfNeeded();
            await page.screenshot({ path: path.join(screenshots, `files-board-${width}-actions.png`), animations: 'disabled' });
        }
    }

    const savedValues = () => page.evaluate(() =>
        JSON.parse(localStorage.getItem('geoskan_autopilot_parameters_v1') || '{}').values);
    const before = await savedValues();
    const [download] = await Promise.all([page.waitForEvent('download'), action('export').click()]);
    assert.match(download.suggestedFilename(), /\.properties$/);
    const exported = await fs.readFile(await download.path(), 'utf8');
    assert.match(exported, /^Copter_pos_vTakeoff\s*=/m);
    await action('pick:to-sim').click();
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), action('trigger-import').click()]);
    await chooser.setFiles({ name: 'layout-check.properties', mimeType: 'text/plain', buffer: Buffer.from('Copter_pos_vTakeoff=1.12') });
    await page.getByRole('heading', { name: 'layout-check.properties' }).waitFor();
    assert.match(await home.innerText(), /Copter_pos_vTakeoff/);
    await openTab();
    await action('pick:to-drone').click();
    await action('drone-write').waitFor();
    await openTab();
    await action('edit-profile-param').first().click();
    await page.locator('#autopilot-param-catalog').waitFor();
    assert.deepEqual(await savedValues(), before, 'Browsing files, board and differences changed the profile');
    console.log(JSON.stringify({ viewport: page.viewportSize(), panelWidth, contentWidth, theme: mobile ? 'light' : 'dark',
        downloaded: download.suggestedFilename() }));
}

async function check(page, mobile) {
    const writes = [];
    await page.route('**/api/autopilot-parameters', async route => {
        if (route.request().method() === 'PUT') {
            writes.push(route.request().url());
            await route.abort();
            return;
        }
        await route.continue();
    });
    // Skip the unrelated first-run tour only in this temporary browser context.
    await page.addInitScript(() => localStorage.setItem('geoskan_onboarding_tour_v3', 'skipped'));
    const rail = page.locator('#rail-toggle-btn');
    const settings = page.getByRole('button', { name: 'Настройки', exact: true });
    const wizard = page.locator('#open-autopilot-params-btn');
    const catalog = page.getByRole('heading', { name: /Мастер настройки автопилота/ });
    const field = page.locator(`#autopilot-param-${parameter}`);
    const review = page.getByRole('button', { name: 'Проверить изменения' });
    const confirm = page.getByRole('button', { name: 'Подтвердить и сохранить профиль' });
    const search = page.locator('#autopilot-search-input');
    const saved = (key = parameter) => page.evaluate(key =>
        JSON.parse(localStorage.getItem('geoskan_autopilot_parameters_v1') || '{}').values?.[key], key);

    const openWizard = async () => {
        await page.locator('#app-splash').waitFor({ state: 'hidden' });
        if (!(await wizard.isVisible())) {
            if (await rail.isVisible() && await rail.getAttribute('aria-expanded') !== 'true') await rail.click();
            await settings.press('Enter');
        }
        await wizard.click();
        await catalog.waitFor();
    };

    const response = await page.goto(url, { waitUntil: 'domcontentloaded' });
    assert.equal(response?.status(), 200);
    await openWizard();
    await checkLayout(page);
    if (exchangeOnly) {
        await checkExchange(page, mobile);
        assert.deepEqual(writes, []);
        return;
    }
    if (mobile) assert.ok(await page.locator('#autopilot-nav-select').isVisible());
    else assert.ok(await page.locator('[data-nav=""]').isVisible());
    await capture(page, 'catalog', mobile);

    const catalogModel = page.locator('#autopilot-param-catalog');
    const mini2Card = page.locator(`.autopilot-param:has([data-param-details="${mini2Parameter}"])`);
    assert.equal(await saved(mini2Parameter), undefined);
    for (const model of ['mini2', 'all']) {
        await catalogModel.selectOption(model);
        await search.fill(mini2Parameter);
        await mini2Card.waitFor();
        assert.match(await mini2Card.innerText(), /Нет в сохранённом профиле/);
        assert.equal(await saved(mini2Parameter), undefined, 'Browsing the catalog modified the profile');
        if (model === 'mini2') await capture(page, 'mini2', mobile);
    }
    await catalogModel.selectOption('current');
    await search.fill('');
    await field.waitFor();
    assert.equal(await mini2Card.count(), 0);

    await page.getByRole('button', { name: 'Выбрать основу' }).press('Enter');
    const basis = page.locator('[data-wizard-option="low"]');
    await basis.press('Space');
    assert.equal(await basis.getAttribute('aria-pressed'), 'true');
    assert.ok(await basis.evaluate(element => document.activeElement === element));
    await capture(page, 'basis', mobile);
    await basis.press('Space');
    await page.keyboard.press('Escape');
    await catalog.waitFor();

    await page.keyboard.press('Control+f');
    assert.ok(await search.evaluate(element => document.activeElement === element));
    const initial = Number(await field.inputValue());
    const initialSaved = await saved();
    const accepted = initial === 40 ? 41 : 40;
    await field.fill(String(accepted));
    await review.press('Enter');
    assert.equal(await saved(), initialSaved, 'Draft escaped into the saved profile');
    const adjustment = page.locator('.autopilot-preview__adjustment');
    assert.match(await adjustment.innerText(), new RegExp(`20.*${accepted}`));
    assert.equal(await page.locator('[data-action="preview-apply-drone"]').count(), 0);
    await checkLayout(page);
    await capture(page, 'preview', mobile);

    await confirm.focus();
    await page.keyboard.press('Tab');
    assert.ok(await page.locator('#autopilot-tab-editor').evaluate(element => document.activeElement === element),
        'Focus left the wizard after its last button');
    await confirm.press('Enter');
    await page.getByRole('heading', { name: 'Профиль сохранён' }).waitFor();
    assert.equal(await saved(), accepted);
    assert.equal(await saved(mini2Parameter), undefined, 'Saving the draft added an unrelated parameter');
    await page.getByRole('button', { name: 'К параметрам', exact: true }).press('Enter');

    const cancelled = accepted + 5;
    await field.fill(String(cancelled));
    await review.press('Enter');
    assert.match(await adjustment.innerText(), new RegExp(`20.*${cancelled}`));
    await page.keyboard.press('Escape');
    await catalog.waitFor();
    assert.equal(Number(await field.inputValue()), cancelled, 'Going back lost the draft');
    await page.keyboard.press('Escape');
    await page.locator('#autopilot-params-overlay').waitFor({ state: 'hidden' });
    assert.ok(await wizard.evaluate(element => document.activeElement === element));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await openWizard();
    assert.equal(Number(await field.inputValue()), accepted, 'Cancelled edit survived closing and reloading');
    assert.equal(await saved(), accepted);
    assert.deepEqual(writes, []);
    console.log(JSON.stringify({ viewport: page.viewportSize(), initial, accepted, cancelled, afterReload: await saved() }));
}

(async () => {
    if (screenshots) await fs.mkdir(screenshots, { recursive: true });
    const browser = await chromium.launch({
        ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' }),
        args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
    });
    try {
        for (const viewport of viewports) {
            const colorScheme = exchangeOnly && viewport === desktop ? 'dark' : 'light';
            const page = await browser.newPage({ viewport, colorScheme, deviceScaleFactor: 1, locale: 'ru-RU' });
            page.setDefaultTimeout(45_000);
            try {
                await check(page, viewport.width < 600);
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
