/**
 * Run against a running local demo: node tools/check-autopilot-wizard.cjs
 * Use --exchange (as CI does) to only check both sections of the window on desktop and mobile.
 * Optional: SIMULATOR_URL, CHROMIUM_PATH, AUTOPILOT_SCREENSHOTS.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright-core');

const url = process.env.SIMULATOR_URL || 'http://127.0.0.1:3014/';
const screenshots = process.env.AUTOPILOT_SCREENSHOTS;
const sectionsOnly = process.argv.includes('--exchange');
const desktop = sectionsOnly ? { width: 1579, height: 1013 } : { width: 1280, height: 800 };
const viewports = [desktop, { width: 390, height: 844 }];
const parameter = 'Flight_com_takeoffAlt';
const linkParameter = 'BoardPioneer_auxUMux';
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
        && bounds.y + bounds.height <= viewportHeight + 1, 'The window exceeds the viewport');
}

const savedValues = page => page.evaluate(() =>
    JSON.parse(localStorage.getItem('geoskan_autopilot_parameters_v1') || '{}').values || {});

async function checkSections(page, mobile) {
    const home = page.locator('#autopilot-params-body');
    const action = id => home.locator(`[data-action="${id}"]`);
    const heading = () => home.locator('[data-view-heading]').innerText();
    assert.equal(await heading(), 'Настройки симулятора');
    for (const id of ['open-wizard', 'open-editor', 'preset:radio', 'trigger-import', 'export']) {
        assert.ok(await action(id).isVisible(), `${id} is not on the simulator section`);
    }
    assert.equal(await action('drone-read').count(), 0, 'USB actions leaked into the simulator section');
    assert.ok(await home.locator('.autopilot-home__status').innerText());
    await checkLayout(page);
    const contentFits = await home.evaluate(el => [el, ...el.querySelectorAll('section, .autopilot-card')].every(section =>
        section.scrollWidth <= section.clientWidth + 1));
    assert.ok(contentFits, 'Simulator section overflows its own width');
    assert.equal(await page.locator('html').getAttribute('data-theme'), mobile ? 'light' : 'dark');
    const width = page.viewportSize().width;
    if (screenshots) {
        await page.screenshot({ path: path.join(screenshots, `section-simulator-${width}.png`), animations: 'disabled' });
    }

    await page.locator('#autopilot-tab-drone').click();
    assert.equal(await heading(), 'Настоящий дрон');
    assert.equal(await page.locator('#autopilot-tab-drone').getAttribute('aria-pressed'), 'true');
    for (const id of ['pick', 'drone-read']) assert.ok(await action(id).isVisible(), `${id} is not on the drone section`);
    assert.equal(await action('open-editor').count(), 0, 'Simulator actions leaked into the drone section');
    if (screenshots) {
        await page.screenshot({ path: path.join(screenshots, `section-drone-${width}.png`), animations: 'disabled' });
    }
    await action('pick').click();
    assert.equal(await heading(), 'Что записать на дрон?');
    assert.ok(await action('drone-write').isVisible());
    await page.locator('#autopilot-params-back').click();
    assert.equal(await heading(), 'Настоящий дрон');

    // Browsing and downloading must not touch the profile; a file is only previewed until confirmed.
    await page.locator('#autopilot-tab-sim').click();
    const before = await savedValues(page);
    const [download] = await Promise.all([page.waitForEvent('download'), action('export').click()]);
    assert.match(download.suggestedFilename(), /\.properties$/);
    const exported = await fs.readFile(await download.path(), 'utf8');
    assert.match(exported, /^Copter_pos_vTakeoff\s*=/m);
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), action('trigger-import').click()]);
    await chooser.setFiles({ name: 'layout-check.properties', mimeType: 'text/plain', buffer: Buffer.from('Copter_pos_vTakeoff=1.12') });
    await home.getByRole('heading', { name: 'layout-check.properties' }).waitFor();
    assert.match(await home.innerText(), /Copter_pos_vTakeoff/);
    await checkLayout(page);
    await page.keyboard.press('Escape');
    assert.equal(await heading(), 'Настройки симулятора');
    assert.deepEqual(await savedValues(page), before, 'Browsing the sections or previewing a file changed the profile');
    console.log(JSON.stringify({ viewport: page.viewportSize(), theme: mobile ? 'light' : 'dark', downloaded: download.suggestedFilename() }));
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
    const home = page.locator('#autopilot-params-body');
    const action = id => home.locator(`[data-action="${id}"]`);
    const screen = name => home.getByRole('heading', { name, exact: true });
    const field = page.locator(`#autopilot-param-${parameter}`);
    const next = action('wizard-next');
    const saved = (key = parameter) => page.evaluate(key =>
        JSON.parse(localStorage.getItem('geoskan_autopilot_parameters_v1') || '{}').values?.[key], key);

    const openWindow = async () => {
        await page.locator('#app-splash').waitFor({ state: 'hidden' });
        if (!(await wizard.isVisible())) {
            if (await rail.isVisible() && await rail.getAttribute('aria-expanded') !== 'true') await rail.click();
            await settings.press('Enter');
        }
        await wizard.click();
        await screen('Настройки симулятора').waitFor();
    };

    const response = await page.goto(url, { waitUntil: 'domcontentloaded' });
    assert.equal(response?.status(), 200);
    await openWindow();
    await checkLayout(page);
    if (sectionsOnly) {
        await checkSections(page, mobile);
        assert.deepEqual(writes, []);
        return;
    }
    const catalogModel = page.locator('#autopilot-param-catalog');
    await action('open-editor').click();
    await catalogModel.waitFor();
    if (mobile) assert.ok(await page.locator('#autopilot-nav-select').isVisible());
    else assert.ok(await page.locator('[data-nav=""]').isVisible());
    const mini2Card = page.locator(`.autopilot-param:has([data-param-details="${mini2Parameter}"])`);
    assert.equal(await saved(mini2Parameter), undefined);
    for (const model of ['mini2', 'all']) {
        await catalogModel.selectOption(model);
        await page.locator('#autopilot-search-input').fill(mini2Parameter);
        await mini2Card.waitFor();
        assert.match(await mini2Card.innerText(), /Нет в сохранённом профиле/);
        assert.equal(await saved(mini2Parameter), undefined, 'Browsing the catalog modified the profile');
        if (model === 'mini2') await capture(page, 'mini2', mobile);
    }
    await catalogModel.selectOption('current');
    await page.locator('#autopilot-search-input').fill('');
    await field.waitFor();
    assert.equal(await mini2Card.count(), 0);

    // A parameter is saved when its field is left: there is no separate review step any more.
    await page.keyboard.press('Control+f');
    assert.ok(await page.locator('#autopilot-search-input').evaluate(element => document.activeElement === element));
    const initial = Number(await field.inputValue());
    const initialSaved = await saved();
    const accepted = initial === 40 ? 41 : 40;
    await field.fill(String(accepted));
    assert.equal(await saved(), initialSaved, 'Typing alone saved the value');
    await field.press('Tab');
    assert.equal(await saved(), accepted, 'Leaving the field did not save the value');
    assert.equal(await saved(mini2Parameter), undefined, 'The edit added an unrelated parameter');
    assert.equal(await action('preview-apply-sim').count(), 0, 'A single edit still asks for a review');
    await checkLayout(page);

    // Quick setup: real steps, one question at a time; Esc goes one step back and keeps the choice.
    await page.locator('#autopilot-tab-sim').click();
    const linkBefore = await saved(linkParameter);
    await action('open-wizard').click();
    await screen('Тип связи').waitFor();
    assert.ok(await next.isDisabled(), 'Next is enabled before a choice is made');
    const wifi = page.locator('[data-wizard-option="wifi"]');
    await wifi.press('Space');
    assert.equal(await wifi.getAttribute('aria-pressed'), 'true');
    assert.ok(await wifi.evaluate(element => document.activeElement === element));
    await checkLayout(page);
    await capture(page, 'step', mobile);
    await next.press('Enter');
    await screen('Система навигации').waitFor();
    await page.keyboard.press('Escape');
    await screen('Тип связи').waitFor();
    assert.equal(await wifi.getAttribute('aria-pressed'), 'true', 'Going back a step lost the choice');
    await next.press('Enter');
    await action('wizard-skip').click();
    await page.locator('[data-wizard-option="middle"]').click();
    await next.click();
    await screen('Режим газа').waitFor();
    await action('wizard-skip').click();
    await screen('Проверьте изменения').waitFor();
    assert.equal(await saved(linkParameter), linkBefore, 'The steps applied before the review');
    assert.equal(await page.locator('[data-action="preview-apply-drone"]').count(), 0);
    await checkLayout(page);
    await capture(page, 'preview', mobile);

    const confirm = page.getByRole('button', { name: 'Применить в симуляторе' });
    await confirm.focus();
    await page.keyboard.press('Tab');
    assert.ok(await page.locator('#autopilot-tab-sim').evaluate(element => document.activeElement === element),
        'Focus left the window after its last button');
    await confirm.press('Enter');
    await screen('Профиль симулятора обновлён').waitFor();
    assert.equal(await saved(linkParameter), 3);
    await page.getByRole('button', { name: 'К настройкам симулятора', exact: true }).press('Enter');
    await screen('Настройки симулятора').waitFor();

    // The same choice again changes nothing, and the window says so instead of opening an empty review.
    await action('open-wizard').click();
    await page.locator('[data-wizard-option="wifi"]').click();
    await next.click();
    for (let step = 0; step < 3; step += 1) await action('wizard-skip').click();
    await screen('Настройки симулятора').waitFor();
    assert.match(await home.locator('.autopilot-flash').innerText(), /уже соответствует выбору/);

    await page.keyboard.press('Escape');
    await page.locator('#autopilot-params-overlay').waitFor({ state: 'hidden' });
    assert.ok(await wizard.evaluate(element => document.activeElement === element));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await openWindow();
    await action('open-editor').click();
    await field.waitFor();
    assert.equal(Number(await field.inputValue()), accepted, 'The saved edit did not survive a reload');
    assert.equal(await saved(), accepted);
    assert.equal(await saved(linkParameter), 3);
    assert.deepEqual(writes, []);
    console.log(JSON.stringify({ viewport: page.viewportSize(), initial, accepted, afterReload: await saved() }));
}

(async () => {
    if (screenshots) await fs.mkdir(screenshots, { recursive: true });
    const browser = await chromium.launch({
        ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' }),
        args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
    });
    try {
        for (const viewport of viewports) {
            const colorScheme = sectionsOnly && viewport === desktop ? 'dark' : 'light';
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
