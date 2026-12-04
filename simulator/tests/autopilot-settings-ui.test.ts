import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { readFileSync } from 'node:fs';
// @ts-expect-error The project's DOM tests use jsdom without @types/jsdom.
import { JSDOM } from 'jsdom';
import { setupLuaSim } from './helpers/lua-sim-harness.js';

jest.setTimeout(30_000);

await setupLuaSim();
const { initAutopilotParamsUI } = await import('../public/modules/ui/settings/autopilot-params-ui.js');
const { initSimulationNotice } = await import('../public/modules/ui/panels/simulation-notice.js');
const { getAutopilotSettingsState, importAutopilotProperties, loadAutopilotTemplateFromText } =
    await import('../public/modules/ui/settings/autopilot-params-model.js');
const { DEFAULT_TEMPLATE_PROPERTIES } =
    await import('../public/modules/ui/settings/autopilot-params-model/default-template.js');
const { droneLink } = await import('../public/modules/hardware/drone-link.js');
const { getDroneAutopilotParameter } = await import('../public/modules/autopilot/params-runtime.js');
const { createDroneState, removeDroneState, setCurrentDrone } = await import('../public/modules/core/state.js');
const { runLuaScript, stopLuaScript } = await import('../public/modules/lua/runtime.js');

const settings = readFileSync(new URL('../public/fragments/panels/settings.html', import.meta.url), 'utf8');
const globals = ['window', 'document', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement',
    'CustomEvent', 'Event', 'localStorage', 'requestAnimationFrame'];
const key = 'Copter_pos_vUp';
const droneId = 'autopilot-settings-ui';
let originals: Map<string, PropertyDescriptor | undefined>;
let closeDom: () => void;
let request: jest.SpiedFunction<typeof fetch>;
let downloads: { name: string; blob: Blob }[];

const settle = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));
const fieldSelector = `#autopilot-param-${key}`;

function find<T extends HTMLElement = HTMLElement>(selector: string) {
    const element = document.querySelector<T>(selector);
    if (!element) throw new Error(`Missing element ${selector}`);
    return element;
}

function click(selector: string) {
    const element = find<HTMLButtonElement>(selector);
    expect(element.disabled).not.toBe(true);
    element.click();
}

function action(name: string) {
    click(`[data-action="${name}"]`);
}

function changeField(value: string) {
    const field = find<HTMLInputElement>(fieldSelector);
    field.value = value;
    field.dispatchEvent(new Event('change', { bubbles: true }));
}

function commitDraft() {
    action('wizard-preview');
    action('preview-apply-sim');
    expect(find('[data-view-heading]').textContent).toBe('Профиль сохранён');
    action('wizard-editor');
}

async function searchFor(value: string) {
    const search = find<HTMLInputElement>('#autopilot-search-input');
    search.value = value;
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await settle(180);
}

async function openSettings() {
    click('#open-autopilot-params-btn');
    expect(find('#autopilot-params-overlay').style.display).toBe('flex');
    await settle();
}

test('каталог Мини 2 добавляет только выбранный новый параметр после подтверждения', async () => {
    const miniKey = 'ICM40609_gyroRange';
    const before = getAutopilotSettingsState().values;
    expect(Object.keys(before)).toHaveLength(193);
    expect(Object.hasOwn(before, miniKey)).toBe(false);
    await openSettings();
    const selectCatalog = (value: string) => {
        const select = find<HTMLSelectElement>('#autopilot-param-catalog');
        select.focus();
        select.value = value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        expect(document.activeElement).toBe(find('#autopilot-param-catalog'));
    };
    expect(find<HTMLSelectElement>('#autopilot-param-catalog').value).toBe('current');
    selectCatalog('all');
    expect(document.querySelectorAll('.autopilot-param')).toHaveLength(291);
    selectCatalog('mini2');
    await searchFor(miniKey);
    const card = find('.autopilot-param');
    expect(card.textContent).toContain('Нет в сохранённом профиле');
    expect(card.textContent).toContain('Значение модели симулятора: 0');
    expect(getAutopilotSettingsState().values).toEqual(before);
    const choice = card.querySelector<HTMLButtonElement>(`[data-set-param="${miniKey}"][data-set-value="3"]`);
    if (choice) choice.click();
    else {
        const field = find<HTMLInputElement>(`#autopilot-param-${miniKey}`);
        field.value = '3';
        field.dispatchEvent(new Event('input', { bubbles: true }));
    }
    action('wizard-preview');
    const rows = document.querySelectorAll('.autopilot-preview__table tbody tr');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain(miniKey);
    expect(rows[0].textContent).toContain('новый');
    expect(getAutopilotSettingsState().values).toEqual(before);
    action('preview-apply-sim');
    expect(getAutopilotSettingsState().values).toEqual({ ...before, [miniKey]: 3 });
});

function openActions() {
    click('#autopilot-tab-profile');
    expect(find('[data-action="pick:to-sim"]')).toBeTruthy();
}

async function selectFile(name: string, text: string) {
    action('trigger-import');
    const file = find<HTMLInputElement>('#autopilot-params-file-input');
    Object.defineProperty(file, 'files', { value: [{ name, text: async () => text }] });
    file.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
}

beforeEach(() => {
    originals = new Map(globals.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    const dom = new JSDOM(`<!doctype html><body>${settings}</body>`, { url: 'http://localhost/', pretendToBeVisual: true });
    for (const name of globals) {
        const value = name === 'requestAnimationFrame' ? dom.window.requestAnimationFrame.bind(dom.window) : dom.window[name];
        Object.defineProperty(globalThis, name, { configurable: true, value });
    }
    closeDom = () => dom.window.close();
    Object.defineProperty(HTMLElement.prototype, 'scrollTo', { value: jest.fn() });
    request = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => new Response(JSON.stringify({
        content: init?.method === 'PUT' ? JSON.parse(String(init.body)).content : DEFAULT_TEMPLATE_PROPERTIES,
        fileName: 'server.properties',
        writable: true
    })));
    downloads = [];
    const blobs = new Map<string, Blob>();
    jest.spyOn(URL, 'createObjectURL').mockImplementation(blob => {
        const url = `blob:test-${blobs.size}`;
        blobs.set(url, blob as Blob);
        return url;
    });
    jest.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    jest.spyOn(dom.window.HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
        downloads.push({ name: this.download, blob: blobs.get(this.href)! });
    });
    loadAutopilotTemplateFromText(DEFAULT_TEMPLATE_PROPERTIES, 'Встроенный учебный профиль');
    initSimulationNotice();
    initAutopilotParamsUI();
});

afterEach(() => {
    stopLuaScript(droneId);
    removeDroneState(droneId);
    jest.restoreAllMocks();
    closeDom();
    for (const [name, value] of originals) {
        if (value) Object.defineProperty(globalThis, name, value);
        else Reflect.deleteProperty(globalThis, name);
    }
});

test('wizard opens with all groups, search and a live changed filter', async () => {
    await openSettings();
    expect(find('#autopilot-search-input')).toBeTruthy();
    expect(find('[data-nav=""]').getAttribute('aria-current')).toBe('true');
    expect(find('[data-view-heading]').textContent).toContain('Мастер настройки автопилота');
    await searchFor('скорость взлета');
    expect(find('#autopilot-param-Copter_pos_vTakeoff')).toBeTruthy();
    click('[data-nav="@flight"]');
    expect(find('[data-nav="@flight"]').getAttribute('aria-current')).toBe('true');
    expect(find('[data-filter="simulated"]')).toBeTruthy();
    expect(find('[data-filter="changed"]').textContent).toMatch(/0/);
    expect(find('#autopilot-nav-select').querySelectorAll('option').length).toBeGreaterThan(2);
    const group = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-nav]')).find(button => (
        Boolean(button.dataset.nav) && button.getAttribute('aria-current') !== 'true'
    ));
    expect(group).toBeDefined();
    group!.click();
    expect(find(`[data-nav="${group!.dataset.nav}"]`).getAttribute('aria-current')).toBe('true');
    await searchFor(key);
    expect(find<HTMLInputElement>(fieldSelector).value).toBe('0.5');
    changeField('0.8');
    expect(getAutopilotSettingsState().values[key]).toBe(0.5);
    expect(find('#autopilot-wizard-status').textContent).toContain('1');
    expect(find('[data-filter="changed"]').textContent).toMatch(/1/);
    action('clear-search');
    click('[data-filter="changed"]');
    expect(find<HTMLInputElement>(fieldSelector).value).toBe('0.8');
    expect(document.querySelector('#autopilot-param-Copter_pos_vMax')).toBeNull();
    expect(request.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
    click('#autopilot-params-close');
    expect(find('#autopilot-params-overlay').style.display).toBe('none');
    expect(document.activeElement?.id).toBe('open-autopilot-params-btn');
});

test('confirming a draft updates the next profile without changing a running Lua program', async () => {
    const drone = createDroneState(droneId, 'Test', 0, 0, 1);
    setCurrentDrone(droneId);
    drone.fsmState = 'FLYING_HOVER';
    const code = 'function callback(event) end; ap.goToLocalPoint(0, 10, 3)';
    runLuaScript(droneId, code);
    const vm = drone.luaState;
    await openSettings();
    await searchFor(key);
    changeField('0.8');
    expect(getAutopilotSettingsState().values[key]).toBe(0.5);
    action('wizard-preview');
    expect(find('.autopilot-preview__hint').textContent).toMatch(/следующ[а-яё]+ запуск/iu);
    action('preview-apply-sim');
    expect(getAutopilotSettingsState().values[key]).toBe(0.8);
    expect(getDroneAutopilotParameter(droneId, key)).toBe(0.5);
    expect(drone.luaState).toBe(vm);
    expect(drone.running).toBe(true);
    expect(find('.autopilot-home__lead').textContent).toContain('Перезапустите программу');
    stopLuaScript(droneId);
    runLuaScript(droneId, 'function callback(event) end');
    expect(getDroneAutopilotParameter(droneId, key)).toBe(0.8);
});

test('keyboard navigation preserves a draft while going back and discards it on close', async () => {
    const keydown = (key: string, options: KeyboardEventInit = {}) =>
        (document.activeElement ?? document).dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, ...options }));
    find('#open-autopilot-params-btn').focus();
    await openSettings();
    keydown('f', { ctrlKey: true });
    expect(document.activeElement?.id).toBe('autopilot-search-input');
    action('open-wizard');
    expect(document.activeElement).toBe(find('[data-view-heading]'));
    keydown('Escape');
    expect(find('#autopilot-search-input')).toBeTruthy();
    changeField('0.8');
    action('wizard-preview');
    expect(document.activeElement).toBe(find('[data-view-heading]'));
    keydown('Escape');
    expect(find<HTMLInputElement>(fieldSelector).value).toBe('0.8');
    expect(getAutopilotSettingsState().values[key]).toBe(0.5);
    keydown('Escape');
    expect(document.activeElement?.id).toBe('open-autopilot-params-btn');
    expect(find('#autopilot-params-overlay').style.display).toBe('none');
    await openSettings();
    expect(find<HTMLInputElement>(fieldSelector).value).toBe('0.5');
});

test('filtering by simulation effect and rejecting an empty edit preserves the saved parameter value', async () => {
    await openSettings();
    expect(document.querySelector('#autopilot-param-BoardPioneer_baudrate')).not.toBeNull();
    click('[data-filter="simulated"]');
    expect(document.querySelector('#autopilot-param-BoardPioneer_baudrate')).toBeNull();
    expect(find<HTMLInputElement>(fieldSelector).value).toBe('0.5');
    await searchFor(key);
    expect(find('[data-filter="invalid"]').hidden).toBe(true);
    changeField('');
    expect(find(fieldSelector).getAttribute('aria-invalid')).toBe('true');
    expect(getAutopilotSettingsState().values[key]).toBe(0.5);
    expect(find(`#ap-error-${key}`).textContent).toContain('Введите числовое значение');
    expect(find<HTMLButtonElement>('#autopilot-wizard-review').disabled).toBe(true);
    expect(find('[data-filter="invalid"]').hidden).toBe(false);
    expect(find('[data-filter="invalid"]').textContent).toMatch(/1/);
    click('[data-filter="invalid"]');
    expect(find<HTMLInputElement>(fieldSelector)).toBeTruthy();
    expect(request.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
});

test('ошибки черновика видны из любого каталога и исправляются без потери других правок', async () => {
    const miniKey = 'ICM40609_gyroRange';
    const customKey = 'QA_imported_gain';
    importAutopilotProperties(`${customKey}=2`, 'custom.properties', 'QA');
    await openSettings();
    const selectCatalog = (value: string) => {
        const select = find<HTMLSelectElement>('#autopilot-param-catalog');
        select.value = value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const edit = (parameter: string, value: string) => {
        const input = find<HTMLInputElement>(`#autopilot-param-${parameter}`);
        input.value = value;
        input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    await searchFor(key);
    changeField('0.8');
    await searchFor(customKey);
    edit(customKey, '');
    selectCatalog('mini2');
    await searchFor(miniKey);
    edit(miniKey, '');
    selectCatalog('current');
    expect(document.querySelector(`#autopilot-param-${miniKey}`)).toBeNull();
    expect(find<HTMLButtonElement>('#autopilot-wizard-review').disabled).toBe(true);
    click('[data-filter="invalid"]');
    expect(find('[data-view-heading]').textContent).toContain('Исправьте значения');
    expect(find(`#autopilot-param-${miniKey}`).getAttribute('aria-invalid')).toBe('true');
    expect(find(`#autopilot-param-${customKey}`).getAttribute('aria-invalid')).toBe('true');
    edit(miniKey, '3');
    edit(customKey, '2');
    commitDraft();
    expect(getAutopilotSettingsState().values).toMatchObject({ [key]: 0.8, [miniKey]: 3, [customKey]: 2 });
    expect(find<HTMLInputElement>('#autopilot-search-input').value).toBe('');
});

test('opening the redesigned editor and profile tab preserves a saved local import', async () => {
    expect(importAutopilotProperties(`${key}=0.7`, 'saved-local.properties', 'QA').ok).toBe(true);
    await openSettings();
    expect(find<HTMLInputElement>(fieldSelector).value).toBe('0.7');
    openActions();
    expect(find('#autopilot-tab-profile').getAttribute('aria-pressed')).toBe('true');
    click('#autopilot-tab-editor');
    expect(find('#autopilot-tab-editor').getAttribute('aria-pressed')).toBe('true');
    expect(find<HTMLInputElement>(fieldSelector).value).toBe('0.7');
    expect(getAutopilotSettingsState().sourceFileName).toBe('saved-local.properties');
    expect(request.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
});

test('локальный мастер сохраняет прежнюю подпись только у соответствующей записи журнала', async () => {
    const named = importAutopilotProperties(`${key}=0.7`, 'old.properties', 'Преподаватель');
    expect(named.state.auditLog[0].author).toBe('Преподаватель');
    const oldEntry = named.state.auditLog[0];
    await openSettings();
    openActions();
    expect(document.querySelector('#autopilot-author-input')).toBeNull();
    click('#autopilot-tab-editor');
    changeField('0.9');
    commitDraft();
    expect(getAutopilotSettingsState().auditLog[0]).toMatchObject({ parameterKey: key, author: 'Не указан', nextValue: 0.9 });
    expect(getAutopilotSettingsState().auditLog).toContainEqual(oldEntry);

    // A caller can still sign an import. Reset from the panel cannot reuse that signature.
    importAutopilotProperties(`${key}=0.6`, 'teacher.properties', 'Преподаватель');
    openActions();
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    action('reset');
    const saved = JSON.parse(localStorage.getItem('geoskan_autopilot_parameters_v1')!);
    expect(saved.auditLog[0]).toMatchObject({ parameterKey: key, author: 'Не указан', source: 'reset' });
    expect(saved.auditLog).toContainEqual(oldEntry);
});

test('profile file flows preview before applying, preserve active data on cancel and export the applied value', async () => {
    await openSettings();
    openActions();
    action('pick:to-sim');
    await selectFile('imported.properties', `${key}=0.7`);
    expect(getAutopilotSettingsState().values[key]).toBe(0.5);
    expect(find('#autopilot-params-body').textContent).toContain('imported.properties');
    action('preview-cancel');
    expect(getAutopilotSettingsState().values[key]).toBe(0.5);
    await selectFile('imported.properties', `${key}=0.7`);
    action('preview-apply-sim');
    expect(getAutopilotSettingsState().values[key]).toBe(0.7);
    expect(find('#autopilot-search-input')).toBeTruthy();
    openActions();
    action('export');
    expect(downloads).toHaveLength(1);
    expect(downloads[0].name).toMatch(/\.properties$/);
    expect(await downloads[0].blob.text()).toMatch(new RegExp(`^${key}=0\\.7$`, 'm'));
});

test('presets and the wizard keep the current profile until the learner confirms the preview', async () => {
    await openSettings();
    openActions();
    action('pick:to-sim');
    action('preset:radio');
    expect(find('[data-action="preview-apply-sim"]')).toBeTruthy();
    expect(getAutopilotSettingsState().values.BoardPioneer_modules_gnss).toBe(1);
    action('preview-apply-sim');
    expect(getAutopilotSettingsState().values.BoardPioneer_modules_gnss).toBe(0);
    openActions();
    action('pick:to-sim');
    action('open-wizard');
    click('[data-wizard-group="nav"][data-wizard-option="gnss"]');
    action('wizard-editor');
    action('wizard-preview');
    expect(getAutopilotSettingsState().values.BoardPioneer_modules_gnss).toBe(0);
    action('preview-apply-sim');
    expect(getAutopilotSettingsState().values.BoardPioneer_modules_gnss).toBe(1);
    expect(getAutopilotSettingsState().values.Flight_com_navSystem).toBe(0);
    expect(find('[data-view-heading]').textContent).toBe('Профиль сохранён');
});

test('explicit source save and reload visit the server while reset is confirmed locally', async () => {
    await openSettings();
    changeField('0.8');
    commitDraft();
    openActions();
    action('save-source');
    await settle();
    const saved = request.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(saved).toBeDefined();
    expect(JSON.parse(String(saved?.[1]?.body)).content).toContain(`${key}=0.8`);

    openActions();
    action('pick:to-sim');
    action('reload-source');
    await settle();
    expect(request.mock.calls.some(([, init]) => !init?.method)).toBe(true);
    expect(getAutopilotSettingsState().values[key]).toBe(0.5);

    click('#autopilot-tab-editor');
    changeField('0.7');
    commitDraft();
    openActions();
    const confirm = jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    action('reset');
    expect(getAutopilotSettingsState().values[key]).toBe(0.7);
    action('reset');
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(getAutopilotSettingsState().values[key]).toBe(0.5);
});

test('USB actions read into the editor and write only after the hardware confirmation', async () => {
    importAutopilotProperties(`${key}=0.8`, 'labelled.properties', 'Преподаватель');
    const connect = jest.spyOn(droneLink, 'connect').mockResolvedValue(undefined);
    const read = jest.spyOn(droneLink, 'readParameters').mockResolvedValue([{ index: 0, name: key, value: 0.6 }]);
    const write = jest.spyOn(droneLink, 'writeParameters').mockResolvedValue({ written: [key], failed: null });
    await openSettings();
    openActions();
    action('drone-read');
    await settle();
    expect(connect).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(1);
    expect(getAutopilotSettingsState().auditLog[0]).toMatchObject({ parameterKey: key, author: 'Не указан', nextValue: 0.6 });
    expect(find<HTMLInputElement>(fieldSelector).value).toBe('0.6');
    changeField('0.7');
    commitDraft();

    openActions();
    action('pick:to-drone');
    action('drone-write');
    await settle();
    expect(find('[data-dialog="write"]')).toBeTruthy();
    expect(write).not.toHaveBeenCalled();
    click('[data-dialog="cancel"]');
    await settle();
    expect(write).not.toHaveBeenCalled();
    expect(downloads).toHaveLength(0);

    openActions();
    action('pick:to-drone');
    action('drone-write');
    await settle();
    click('[data-dialog="write"]');
    await settle();
    expect(write).toHaveBeenCalledWith([expect.objectContaining({ name: key, from: 0.6, to: 0.7 })], expect.any(Function));
    expect(downloads).toHaveLength(1);
    expect(downloads[0].name).toMatch(/^drone-backup-/);
    expect(await downloads[0].blob.text()).toContain(`${key}=0.6`);
});

test('writing an archive over USB uses the selected file and leaves the simulation profile intact', async () => {
    const connect = jest.spyOn(droneLink, 'connect').mockResolvedValue(undefined);
    jest.spyOn(droneLink, 'readParameters').mockResolvedValue([
        { index: 0, name: key, value: 0.6 },
        { index: 1, name: 'Copter_pos_vDown', value: 1.1 }
    ]);
    const write = jest.spyOn(droneLink, 'writeParameters').mockResolvedValue({ written: [key], failed: null });
    await openSettings();
    openActions();
    action('pick:to-drone');
    await selectFile('for-drone.properties', `${key}=0.75\n${key}=0.7`);
    const profile = getAutopilotSettingsState();
    const persisted = localStorage.getItem('geoskan_autopilot_parameters_v1');
    expect(connect).not.toHaveBeenCalled();
    expect(getAutopilotSettingsState().values[key]).toBe(0.5);
    action('preview-apply-drone');
    await settle();
    expect(connect).toHaveBeenCalledTimes(1);
    expect(find('[data-dialog="write"]')).toBeTruthy();
    expect(write).not.toHaveBeenCalled();
    expect(document.querySelectorAll('input[data-change]')).toHaveLength(1);
    click('[data-dialog="write"]');
    await settle();
    expect(write).toHaveBeenCalledWith([expect.objectContaining({ name: key, from: 0.6, to: 0.7 })], expect.any(Function));
    expect(getAutopilotSettingsState()).toEqual(profile);
    expect(localStorage.getItem('geoskan_autopilot_parameters_v1')).toBe(persisted);
});

test.each(['cancel', 'error'] as const)('USB %s leaves the simulation profile intact', async situation => {
    const connect = jest.spyOn(droneLink, 'connect');
    if (situation === 'error') connect.mockRejectedValue(new Error('Нет доступа к USB'));
    else connect.mockResolvedValue(undefined);
    jest.spyOn(droneLink, 'readParameters').mockResolvedValue([{ index: 0, name: key, value: 0.6 }]);
    const write = jest.spyOn(droneLink, 'writeParameters');
    await openSettings();
    openActions();
    action('pick:to-drone');
    await selectFile('for-drone.properties', `${key}=0.75`);
    const profile = getAutopilotSettingsState();
    const persisted = localStorage.getItem('geoskan_autopilot_parameters_v1');
    action('preview-apply-drone');
    await settle();
    if (situation === 'cancel') {
        click('[data-dialog="cancel"]');
        await settle();
    }
    expect(find('.autopilot-flash').textContent).toContain(situation === 'cancel' ? 'отменена' : 'Нет доступа к USB');
    expect(write).not.toHaveBeenCalled();
    expect(downloads).toHaveLength(0);
    expect(getAutopilotSettingsState()).toEqual(profile);
    expect(localStorage.getItem('geoskan_autopilot_parameters_v1')).toBe(persisted);
});


test('в обмене видны сохранённые отличия от исходного файла, включая новые и текстовые ключи', async () => {
    await openSettings();
    loadAutopilotTemplateFromText('Copter_pos_vUp=1\nCopter_pos_vDown=0.5', 'Исходный.properties');
    importAutopilotProperties('Copter_pos_vUp=2\nExtra_gain=17\nExtra_caption=<example>', 'Профиль.properties');
    click('#autopilot-tab-profile');
    const table = find('.autopilot-exchange table');
    expect(table.textContent).toContain('Copter_pos_vUp');
    expect(table.textContent).not.toContain('Copter_pos_vDown');
    expect(table.textContent).toContain('Нет в шаблоне');
    expect(table.textContent).toContain('<example>');
    expect(table.querySelector('example')).toBeNull();
    expect(table.querySelector('[data-key="Extra_caption"]')).toBeNull();
    click('[data-action="edit-profile-param"][data-key="Extra_gain"]');
    expect(document.activeElement?.getAttribute('data-parameter-key')).toBe('Extra_gain');
    expect(getAutopilotSettingsState().values.Extra_gain).toBe(17);
});
