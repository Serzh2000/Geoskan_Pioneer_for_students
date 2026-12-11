/** Browser regression for the code editor. Optional SIMULATOR_URL, CHROMIUM_PATH, EDITOR_SCREENSHOTS. */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright-core');

async function layout(page, label) {
    const bounds = await page.locator('#editor-panel').evaluate(panel => {
        const header = panel.querySelector('.panel-header--editor');
        const footer = panel.querySelector('.editor-footer');
        const select = panel.querySelector('#script-language-select');
        const css = getComputedStyle(select);
        const target = panel.querySelector('.editor-target').getBoundingClientRect();
        const actions = panel.querySelector('.editor-header-actions').getBoundingClientRect();
        const controlsOverlap = target.right > actions.left && target.left < actions.right
            && target.bottom > actions.top && target.top < actions.bottom;
        const measure = document.createElement('canvas').getContext('2d');
        measure.font = css.fontWeight + ' ' + css.fontSize + ' ' + css.fontFamily;
        const text = measure.measureText('Python · SDK2').width;
        return { panel: panel.clientWidth, controlsOverlap, overflow: [header, footer].some(row => row.scrollWidth > row.clientWidth + 1),
            fits: css.appearance === 'none' && select.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight) >= text + 4,
            height: panel.querySelector('#editor').clientHeight };
    });
    assert.equal(bounds.overflow, false, label + ': toolbar scrolls horizontally');
    assert.equal(bounds.controlsOverlap, false, label + ': runtime controls overlap the reference or view controls');
    assert.equal(bounds.fits, true, label + ': SDK label is clipped');
    assert.ok(bounds.height > 160, label + ': code viewport is collapsed');
    if (process.env.EDITOR_SCREENSHOTS) {
        const directory = process.env.EDITOR_SCREENSHOTS;
        await fs.mkdir(directory, { recursive: true });
        await page.screenshot({ path: path.join(directory, 'editor-' + label + '.png'), animations: 'disabled' });
    }
    return bounds.panel;
}

(async () => {
    const browser = await chromium.launch({
        ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' }),
        args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
    });
    try {
        const page = await browser.newPage({ viewport: { width: 1579, height: 1013 } });
        page.setDefaultTimeout(60000);
        await page.addInitScript(() => {
            localStorage.setItem('geoskan_onboarding_tour_v3', 'skipped');
            localStorage.setItem('geoskan_app_theme_v1', 'dark');
            localStorage.setItem('geoskan_sidebar_active_panel_v1', 'editor-panel');
        });
        await page.goto(process.env.SIMULATOR_URL || 'http://127.0.0.1:3014/', { waitUntil: 'domcontentloaded' });
        await page.locator('#editor-cursor-position:not([hidden])').waitFor();
        const panel = page.locator('#editor-panel');
        const file = panel.locator('summary').first();
        assert.equal(await file.innerText(), 'Файл');
        assert.equal(await panel.locator('button,select,summary').first().evaluate(e => e.tagName), 'SUMMARY');
        await file.press('Enter');
        assert.ok(await panel.getByRole('button', { name: 'Открыть файл с компьютера' }).isVisible());
        await file.press('Escape');
        const basic = panel.getByRole('radio', { name: 'Базовый', exact: true });
        const mini = panel.getByRole('radio', { name: 'Мини 2', exact: true });
        await basic.press('ArrowRight');
        await page.waitForFunction(() => document.querySelector('[data-editor-drone-model="pioneer-mini2"]').getAttribute('aria-checked') === 'true');
        assert.equal(await mini.evaluate(button => document.activeElement === button && button.tabIndex === 0), true);
        const language = panel.locator('#script-language-select');
        assert.equal(await language.inputValue(), 'python-sdk2');
        assert.ok(await layout(page, 'full-dark') > 1200);
        const split = panel.locator('#editor-split-toggle');
        await split.click();
        await page.waitForFunction(() => document.querySelector('#editor-panel').clientWidth < 1000);
        assert.ok(await layout(page, 'split-dark') < 1000);
        await page.locator('#theme-toggle').click();
        assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
        await layout(page, 'split-light');
        const fileInput = panel.locator('#file-input');
        await fileInput.setInputFiles({ name: 'unsupported.lua', mimeType: 'text/plain', buffer: Buffer.from('print("lua")') });
        await page.waitForFunction(() => Boolean(document.getElementById('editor-file-error').textContent));
        assert.equal(await language.inputValue(), 'python-sdk2');
        assert.notEqual(await panel.locator('#editor-document-name').innerText(), 'unsupported.lua');
        await mini.press('Home');
        await page.waitForFunction(() => document.querySelector('[data-editor-drone-model="pioneer-basic"]').getAttribute('aria-checked') === 'true');
        assert.equal(await panel.locator('#editor-file-error').textContent(), '', 'The previous model file error stayed visible');
        await language.selectOption('blockly');
        await panel.locator('.blocklyToolbox').waitFor();
        await file.click();
        const menuButtons = panel.locator('.editor-file-menu__actions button:visible');
        assert.ok(await menuButtons.evaluateAll(buttons => buttons.every(button => {
            const bounds = button.getBoundingClientRect();
            return button.contains(document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2));
        })), 'Blockly covers actions in the file menu');
        await layout(page, 'split-blockly-file-menu');
        const openFile = panel.getByRole('button', { name: 'Открыть файл с компьютера' });
        const fileChooser = page.waitForEvent('filechooser');
        await openFile.click({ timeout: 5000 });
        await fileChooser;
        await file.press('Escape');
        assert.ok(await openFile.isHidden(), 'The file menu stayed open after Escape');
        await language.selectOption('lua');
        await fileInput.setInputFiles({ name: 'sensor.py', mimeType: 'text/plain', buffer: Buffer.from('from pioneer_sdk2 import Pioneer') });
        await page.waitForFunction(() => document.getElementById('editor-document-name').textContent === 'sensor.py');
        assert.equal(await language.inputValue(), 'python-sdk2');
        await fileInput.setInputFiles({ name: 'review.lua', mimeType: 'text/plain', buffer: Buffer.from('print("editor smoke 47")') });
        await page.waitForFunction(() => document.getElementById('editor-document-name').textContent === 'review.lua');
        assert.equal(await language.inputValue(), 'lua', 'A .lua file opened in Python');
        assert.equal(await panel.locator('#editor-file-error').textContent(), '');
        await panel.locator('#editor-terminal-toggle-btn').click();
        await panel.locator('#editor-terminal').waitFor();
        await panel.locator('.monaco-editor .view-lines').first().click();
        await page.keyboard.press('Control+Enter');
        await page.waitForFunction(() => document.getElementById('editor-terminal').innerText.includes('editor smoke 47'));
        await panel.locator('#editor-terminal-close-btn').click();
        await panel.locator('#open-example-wizard').click();
        await page.locator('#example-wizard[open]').waitFor();
        await page.keyboard.press('Escape');
        await page.setViewportSize({ width: 390, height: 844 });
        await page.waitForFunction(() => document.getElementById('editor-split-toggle').hidden);
        await layout(page, 'mobile-light');
        const editorSize = () => panel.locator('#editor').evaluate(element => [element.clientWidth, element.clientHeight]);
        const beforeNotice = await editorSize();
        await page.evaluate(() => window.showSimulationNotice({
            title: 'Сообщение с длинным заголовком для проверки узкой панели редактора',
            message: 'Редактор сохраняет высоту при появлении сообщения.',
            level: 'warn'
        }));
        await panel.locator('#editor-notice-preview').waitFor();
        assert.deepEqual(await editorSize(), beforeNotice, 'A notice moves the mobile code viewport');
        await page.locator('#theme-toggle').click();
        await layout(page, 'mobile-dark');
        console.log('Editor passed at 1579×1013, split width and 390×844, both themes.');
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
