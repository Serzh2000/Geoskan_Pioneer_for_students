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
const miniKey = 'ICM40609_gyroRange';
const storageKey = 'geoskan_autopilot_parameters_v1';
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

const heading = () => find('[data-view-heading]').textContent;

/** Печать в поле: input проверяет значение и показывает подсказку, change (уход из поля) его сохраняет. */
function typeInto(selector: string, value: string, commit = true) {
    const field = find<HTMLInputElement>(selector);
    field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    if (commit) field.dispatchEvent(new Event('change', { bubbles: true }));
    return field;
}
const changeField = (value: string) => typeInto(fieldSelector, value);

async function searchFor(value: string) {
    const search = find<HTMLInputElement>('#autopilot-search-input');
    search.value = value;
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await settle(180);
}

function selectCatalog(value: string) {
    const select = find<HTMLSelectElement>('#autopilot-param-catalog');
    select.focus();
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(document.activeElement).toBe(find('#autopilot-param-catalog'));
}

async function openSettings() {
    click('#open-autopilot-params-btn');
    expect(find('#autopilot-params-overlay').style.display).toBe('flex');
    await settle();
}

const openEditor = () => action('open-editor');
const openDrone = () => click('#autopilot-tab-drone');
const backToSimulator = () => click('#autopilot-tab-sim');

async function selectFile(name: string, text: string) {
    action('trigger-import');
    const file = find<HTMLInputElement>('#autopilot-params-file-input');
    Object.defineProperty(file, 'files', { value: [{ name, text: async () => text }] });
    file.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
}

/** Значение параметра: кнопкой варианта, если она есть на карточке, иначе полем. */
function setParameter(name: string, value: string) {
    const choice = document.querySelector<HTMLButtonElement>(`[data-set-param="${name}"][data-set-value="${value}"]`);
    if (choice) choice.click();
    else typeInto(`#autopilot-param-${name}`, value);
}

function mockBoard(value: number) {
    const connect = jest.spyOn(droneLink, 'connect').mockResolvedValue(undefined);
    const read = jest.spyOn(droneLink, 'readParameters').mockResolvedValue([{ index: 0, name: key, value }]);
    const write = jest.spyOn(droneLink, 'writeParameters').mockResolvedValue({ written: [key], failed: null });
    return { connect, read, write };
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

test.each([200, 502])('a delayed background profile response (HTTP %d) preserves the wizard result', async (status) => {
    let finishSourceRequest: (response: Response) => void = () => {};
    request.mockImplementationOnce(() => new Promise(resolve => { finishSourceRequest = resolve; }));
    await openSettings();
    action('open-wizard');
    for (let step = 0; step < 4; step++) action('wizard-skip');
    const result = /Все шаги пропущены/;
    expect(find('.autopilot-flash').textContent).toMatch(result);

    finishSourceRequest(new Response(JSON.stringify({
        content: DEFAULT_TEMPLATE_PROPERTIES, fileName: 'server.properties', writable: false
    }), { status }));
    await settle();
    expect(find('.autopilot-flash').textContent).toMatch(result);
});

test('окно открывается с выбора цели: настройки симулятора отделены от работы с настоящим дроном', async () => {
    await openSettings();
    expect(heading()).toBe('Настройки симулятора');
    expect(find('#autopilot-tab-sim').getAttribute('aria-pressed')).toBe('true');
    for (const name of ['open-wizard', 'open-editor', 'preset:radio', 'trigger-import', 'export', 'reset']) {
        expect(document.querySelector(`[data-action="${name}"]`)).not.toBeNull();
    }
    expect(document.querySelector('[data-action="drone-read"]')).toBeNull();
    expect(document.querySelector('#autopilot-wizard-review')).toBeNull();

    openDrone();
    expect(heading()).toBe('Настоящий дрон');
    expect(find('#autopilot-tab-drone').getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('[data-action="pick"]')).not.toBeNull();
    expect(document.querySelector('[data-action="drone-read"]')).not.toBeNull();
    expect(document.querySelector('[data-action="open-editor"]')).toBeNull();
    expect(document.querySelector('[data-action="trigger-import"]')).toBeNull();
    expect(find('#autopilot-params-back').hidden).toBe(true);

    backToSimulator();
    openEditor();
    expect(find('#autopilot-tab-sim').getAttribute('aria-pressed')).toBe('true');
    expect(find('#autopilot-params-back').textContent).toContain('К настройкам симулятора');
    expect(request.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
});

test('каталог другой модели добавляет в профиль только тот параметр, который изменили', async () => {
    const before = getAutopilotSettingsState().values;
    expect(Object.keys(before)).toHaveLength(193);
    expect(Object.hasOwn(before, miniKey)).toBe(false);
    await openSettings();
    openEditor();
    expect(find<HTMLSelectElement>('#autopilot-param-catalog').value).toBe('current');
    selectCatalog('all');
    expect(document.querySelectorAll('.autopilot-param')).toHaveLength(291);
    selectCatalog('mini2');
    await searchFor(miniKey);
    const card = find('.autopilot-param');
    expect(card.textContent).toContain('Нет в сохранённом профиле');
    expect(card.textContent).toContain('Значение модели симулятора: 0');
    expect(getAutopilotSettingsState().values).toEqual(before);

    setParameter(miniKey, '3');
    expect(getAutopilotSettingsState().values).toEqual({ ...before, [miniKey]: 3 });
    await settle();
    expect(find('.autopilot-param').textContent).not.toContain('Нет в сохранённом профиле');
    expect(find<HTMLSelectElement>('#autopilot-param-catalog').value).toBe('mini2');
    expect(find('[data-filter="changed"]').textContent).toMatch(/1/);
    // «Вернуть» снимает правку: остаётся исходное значение каталога.
    click(`.autopilot-param [data-set-param="${miniKey}"][data-set-value="0"]`);
    expect(getAutopilotSettingsState().values[miniKey]).toBe(0);
    expect(find('[data-filter="changed"]').textContent).toMatch(/0$/);
});

test('список параметров: поиск, группы и живой фильтр изменённых', async () => {
    await openSettings();
    openEditor();
    expect(heading()).toContain('Все параметры');
    expect(find('[data-nav=""]').getAttribute('aria-current')).toBe('true');
    await searchFor('скорость взлета');
    expect(find('#autopilot-param-Copter_pos_vTakeoff')).toBeTruthy();
    click('[data-nav="@flight"]');
    expect(find('[data-nav="@flight"]').getAttribute('aria-current')).toBe('true');
    expect(document.querySelector('#autopilot-param-BoardPioneer_baudrate')).toBeNull();
    expect(find('[data-filter="changed"]').textContent).toMatch(/0$/);
    expect(find('#autopilot-nav-select').querySelectorAll('option').length).toBeGreaterThan(2);
    const group = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-nav]')).find(button => (
        Boolean(button.dataset.nav) && button.getAttribute('aria-current') !== 'true' && button.dataset.nav !== '@flight'
    ));
    expect(group).toBeDefined();
    group!.click();
    expect(find(`[data-nav="${group!.dataset.nav}"]`).getAttribute('aria-current')).toBe('true');

    await searchFor(key);
    expect(find<HTMLInputElement>(fieldSelector).value).toBe('0.5');
    // Пока печатают, профиль не меняется: изменённых всё ещё нет.
    typeInto(fieldSelector, '0.8', false);
    expect(getAutopilotSettingsState().values[key]).toBe(0.5);
    expect(find<HTMLInputElement>(fieldSelector).value).toBe('0.8');
    expect(find('[data-filter="changed"]').textContent).toMatch(/0$/);
    // Уход из поля сохраняет значение, и счётчик изменённых обновляется на месте.
    typeInto(fieldSelector, '0.8');
    expect(getAutopilotSettingsState().values[key]).toBe(0.8);
    expect(find('[data-filter="changed"]').textContent).toMatch(/1$/);
    expect(request.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
    action('clear-search');
    click('[data-filter="changed"]');
    expect(find<HTMLInputElement>(fieldSelector).value).toBe('0.8');
    expect(document.querySelector('#autopilot-param-Copter_pos_vMax')).toBeNull();
    click('#autopilot-params-close');
    expect(find('#autopilot-params-overlay').style.display).toBe('none');
    expect(document.activeElement?.id).toBe('open-autopilot-params-btn');
});

test('a saved value updates the next profile without changing a running Lua program', async () => {
    const drone = createDroneState(droneId, 'Test', 0, 0, 1);
    setCurrentDrone(droneId);
    drone.fsmState = 'FLYING_HOVER';
    runLuaScript(droneId, 'function callback(event) end; ap.goToLocalPoint(0, 10, 3)');
    const vm = drone.luaState;
    await openSettings();
    openEditor();
    await searchFor(key);
    changeField('0.8');
    expect(getAutopilotSettingsState().values[key]).toBe(0.8);
    expect(getDroneAutopilotParameter(droneId, key)).toBe(0.5);
    expect(drone.luaState).toBe(vm);
    expect(drone.running).toBe(true);
    stopLuaScript(droneId);
    runLuaScript(droneId, 'function callback(event) end');
    expect(getDroneAutopilotParameter(droneId, key)).toBe(0.8);
});

test('значение с ошибкой не сохраняется, а после исправления список ошибок обновляется', async () => {
    await openSettings();
    openEditor();
    click('[data-filter="simulated"]');
    expect(document.querySelector('#autopilot-param-BoardPioneer_baudrate')).toBeNull();
    expect(find<HTMLInputElement>(fieldSelector).value).toBe('0.5');
    await searchFor(key);
    expect(find('[data-filter="invalid"]').hidden).toBe(true);
    changeField('');
    expect(find(fieldSelector).getAttribute('aria-invalid')).toBe('true');
    expect(getAutopilotSettingsState().values[key]).toBe(0.5);
    expect(find(`#ap-error-${key}`).textContent).toContain('Введите числовое значение');
    expect(find('[data-filter="invalid"]').hidden).toBe(false);
    expect(find('[data-filter="invalid"]').textContent).toMatch(/1$/);
    click('[data-filter="invalid"]');
    expect(heading()).toContain('Исправьте значения');
    expect(find(fieldSelector)).toBeTruthy();
    expect(request.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);

    changeField('0.6');
    expect(getAutopilotSettingsState().values[key]).toBe(0.6);
    expect(find(fieldSelector).getAttribute('aria-invalid')).toBe('false');
    await settle();
    expect(document.querySelector(fieldSelector)).toBeNull();
    expect(find('[data-filter="invalid"]').textContent).toMatch(/0$/);
});

test('ошибки видны из любого каталога и исправляются без потери других правок', async () => {
    const customKey = 'QA_imported_gain';
    importAutopilotProperties(`${customKey}=2`, 'custom.properties', 'QA');
    await openSettings();
    openEditor();
    await searchFor(key);
    changeField('0.8');
    await searchFor(customKey);
    typeInto(`#autopilot-param-${customKey}`, '');
    selectCatalog('mini2');
    await searchFor(miniKey);
    typeInto(`#autopilot-param-${miniKey}`, '');
    selectCatalog('current');
    expect(document.querySelector(`#autopilot-param-${miniKey}`)).toBeNull();

    click('[data-filter="invalid"]');
    expect(heading()).toContain('Исправьте значения');
    expect(find(`#autopilot-param-${miniKey}`).getAttribute('aria-invalid')).toBe('true');
    expect(find(`#autopilot-param-${customKey}`).getAttribute('aria-invalid')).toBe('true');
    typeInto(`#autopilot-param-${miniKey}`, '3');
    typeInto(`#autopilot-param-${customKey}`, '2');
    expect(getAutopilotSettingsState().values).toMatchObject({ [key]: 0.8, [miniKey]: 3, [customKey]: 2 });
    await settle();
    // В режиме ошибок список пуст: исправленные карточки уходят из него.
    expect(document.querySelector('.autopilot-param')).toBeNull();
    expect(find('[data-filter="invalid"]').textContent).toMatch(/0$/);
});

test('верное значение сохраняется, даже если окно закрыли или сменили раздел, не выйдя из поля', async () => {
    await openSettings();
    openEditor();
    typeInto(fieldSelector, '0.9', false);
    expect(getAutopilotSettingsState().values[key]).toBe(0.5);
    openDrone();
    expect(getAutopilotSettingsState().values[key]).toBe(0.9);
    backToSimulator();
    openEditor();
    typeInto(fieldSelector, '1.1', false);
    expect(getAutopilotSettingsState().values[key]).toBe(0.9);
    click('#autopilot-params-close');
    expect(getAutopilotSettingsState().values[key]).toBe(1.1);
    await openSettings();
    openEditor();
    expect(find<HTMLInputElement>(fieldSelector).value).toBe('1.1');
});

test('keyboard navigation keeps an invalid edit while going back and discards it on close', async () => {
    const keydown = (name: string, options: KeyboardEventInit = {}) =>
        (document.activeElement ?? document).dispatchEvent(new window.KeyboardEvent('keydown', { key: name, bubbles: true, ...options }));
    find('#open-autopilot-params-btn').focus();
    await openSettings();
    expect(document.activeElement).toBe(find('[data-view-heading]'));
    openEditor();
    expect(document.activeElement).toBe(find('[data-view-heading]'));
    keydown('f', { ctrlKey: true });
    expect(document.activeElement?.id).toBe('autopilot-search-input');
    changeField('');
    expect(getAutopilotSettingsState().values[key]).toBe(0.5);
    keydown('Escape');
    expect(heading()).toBe('Настройки симулятора');
    openEditor();
    expect(find<HTMLInputElement>(fieldSelector).value).toBe('');
    expect(getAutopilotSettingsState().values[key]).toBe(0.5);
    keydown('Escape');
    keydown('Escape');
    expect(document.activeElement?.id).toBe('open-autopilot-params-btn');
    expect(find('#autopilot-params-overlay').style.display).toBe('none');
    await openSettings();
    openEditor();
    expect(find<HTMLInputElement>(fieldSelector).value).toBe('0.5');
});

test('opening the window preserves a saved local import and names the profile in both sections', async () => {
    expect(importAutopilotProperties(`${key}=0.7`, 'saved-local.properties', 'QA').ok).toBe(true);
    await openSettings();
    expect(find('#autopilot-params-subtitle').textContent).toBe('saved-local.properties');
    expect(find('#autopilot-params-body').textContent).toContain('saved-local.properties');
    openEditor();
    expect(find<HTMLInputElement>(fieldSelector).value).toBe('0.7');
    openDrone();
    action('pick');
    expect(find('[data-action="drone-write"]').textContent).toContain('saved-local.properties');
    backToSimulator();
    expect(getAutopilotSettingsState().sourceFileName).toBe('saved-local.properties');
    expect(request.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
});

test('локальная правка сохраняет прежнюю подпись только у соответствующей записи журнала', async () => {
    const named = importAutopilotProperties(`${key}=0.7`, 'old.properties', 'Преподаватель');
    expect(named.state.auditLog[0].author).toBe('Преподаватель');
    const oldEntry = named.state.auditLog[0];
    await openSettings();
    openEditor();
    changeField('0.9');
    expect(getAutopilotSettingsState().auditLog[0]).toMatchObject({ parameterKey: key, author: 'Не указан', nextValue: 0.9 });
    expect(getAutopilotSettingsState().auditLog).toContainEqual(oldEntry);

    // A caller can still sign an import. Reset from the panel cannot reuse that signature.
    importAutopilotProperties(`${key}=0.6`, 'teacher.properties', 'Преподаватель');
    backToSimulator();
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    action('reset');
    const saved = JSON.parse(localStorage.getItem(storageKey)!);
    expect(saved.auditLog[0]).toMatchObject({ parameterKey: key, author: 'Не указан', source: 'reset' });
    expect(saved.auditLog).toContainEqual(oldEntry);
});

test('profile file flows preview before applying, preserve active data on cancel and export the applied value', async () => {
    await openSettings();
    await selectFile('imported.properties', `${key}=0.7`);
    expect(getAutopilotSettingsState().values[key]).toBe(0.5);
    expect(heading()).toBe('imported.properties');
    expect(document.querySelector('[data-action="preview-apply-drone"]')).toBeNull();
    action('preview-cancel');
    expect(heading()).toBe('Настройки симулятора');
    expect(getAutopilotSettingsState().values[key]).toBe(0.5);
    await selectFile('imported.properties', `${key}=0.7`);
    action('preview-apply-sim');
    expect(getAutopilotSettingsState().values[key]).toBe(0.7);
    expect(heading()).toBe('Профиль симулятора обновлён');
    action('go-sim');
    action('export');
    expect(downloads).toHaveLength(1);
    expect(downloads[0].name).toMatch(/\.properties$/);
    expect(await downloads[0].blob.text()).toMatch(new RegExp(`^${key}=0\\.7$`, 'm'));
});

test('presets keep the current profile until the learner confirms the preview', async () => {
    const board = mockBoard(0.6);
    await openSettings();
    action('preset:radio');
    expect(find('[data-action="preview-apply-sim"]')).toBeTruthy();
    expect(getAutopilotSettingsState().values.BoardPioneer_modules_gnss).toBe(1);
    action('preview-apply-sim');
    expect(getAutopilotSettingsState().values.BoardPioneer_modules_gnss).toBe(0);
    expect(heading()).toBe('Профиль симулятора обновлён');
    // Настроенное в симуляторе отсюда можно сразу перенести на настоящий дрон.
    action('drone-write');
    await settle();
    expect(heading()).toBe('Настоящий дрон');
    expect(find('[data-dialog="write"]')).toBeTruthy();
    expect(board.write).not.toHaveBeenCalled();
    click('[data-dialog="cancel"]');
    await settle();
    expect(find('.autopilot-flash').textContent).toContain('отменена');
});

test('быстрая настройка ведёт по шагам и применяет выбор только после просмотра изменений', async () => {
    await openSettings();
    const before = getAutopilotSettingsState().values;
    action('open-wizard');
    expect(heading()).toBe('Тип связи');
    expect(find<HTMLButtonElement>('[data-action="wizard-next"]').disabled).toBe(true);
    expect(document.querySelector('[data-action="wizard-prev"]')).toBeNull();
    expect(find('#autopilot-params-back').hidden).toBe(false);
    click('[data-wizard-option="wifi"]');
    expect(find('[data-wizard-option="wifi"]').getAttribute('aria-pressed')).toBe('true');
    action('wizard-next');
    expect(heading()).toBe('Система навигации');
    // Без выбора дальше не уйдёшь: шаг либо выбирают, либо пропускают.
    expect(find<HTMLButtonElement>('[data-action="wizard-next"]').disabled).toBe(true);
    action('wizard-skip');
    expect(heading()).toBe('Скорость');
    expect(find('#autopilot-params-back').hidden).toBe(true);
    click('[data-wizard-option="middle"]');
    // В пройденный шаг можно вернуться: поздний выбор при этом сохраняется.
    click('[data-wizard-step="0"]');
    expect(heading()).toBe('Тип связи');
    expect(find('[data-wizard-option="wifi"]').getAttribute('aria-pressed')).toBe('true');
    action('wizard-next');
    action('wizard-skip');
    expect(find('[data-wizard-option="middle"]').getAttribute('aria-pressed')).toBe('true');
    action('wizard-next');
    expect(heading()).toBe('Режим газа');
    expect(getAutopilotSettingsState().values).toEqual(before);

    action('wizard-skip');
    expect(heading()).toBe('Проверьте изменения');
    expect(getAutopilotSettingsState().values).toEqual(before);
    expect(document.querySelector('[data-action="preview-apply-drone"]')).toBeNull();
    action('preview-apply-sim');
    expect(getAutopilotSettingsState().values).toMatchObject({ BoardPioneer_auxUMux: 3, Copter_flyWithoutRc: 1, Copter_man_velScale: 1 });
    expect(getAutopilotSettingsState().values.Flight_com_navSystem).toBe(before.Flight_com_navSystem);
    expect(getAutopilotSettingsState().values.Copter_throttleMode).toBe(before.Copter_throttleMode);
    // Профиль не заменяется, а правится: имя остаётся прежним.
    expect(getAutopilotSettingsState().sourceFileName).toBe('Встроенный учебный профиль');
    expect(heading()).toBe('Профиль симулятора обновлён');
    expect(find('.autopilot-home__lead').textContent).toContain('Перезапустите программу');
});

test('если выбор быстрой настройки совпадает с профилем или шаги пропущены, профиль не меняется', async () => {
    await openSettings();
    const before = getAutopilotSettingsState();
    action('open-wizard');
    action('wizard-skip');
    action('wizard-skip');
    click('[data-wizard-option="low"]');
    action('wizard-next');
    action('wizard-skip');
    expect(heading()).toBe('Настройки симулятора');
    expect(find('.autopilot-flash').textContent).toContain('уже соответствует выбору');

    action('open-wizard');
    for (let step = 0; step < 4; step += 1) action('wizard-skip');
    expect(heading()).toBe('Настройки симулятора');
    expect(find('.autopilot-flash').textContent).toContain('Все шаги пропущены');
    expect(getAutopilotSettingsState().values).toEqual(before.values);
});

test('explicit source save and reload visit the server while reset is confirmed locally', async () => {
    await openSettings();
    openEditor();
    changeField('0.8');
    backToSimulator();
    action('save-source');
    await settle();
    const saved = request.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(saved).toBeDefined();
    expect(JSON.parse(String(saved?.[1]?.body)).content).toContain(`${key}=0.8`);

    action('reload-source');
    await settle();
    expect(request.mock.calls.some(([, init]) => !init?.method)).toBe(true);
    expect(getAutopilotSettingsState().values[key]).toBe(0.5);
    openEditor();
    changeField('0.7');
    backToSimulator();
    const confirm = jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    action('reset');
    expect(getAutopilotSettingsState().values[key]).toBe(0.7);
    action('reset');
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(getAutopilotSettingsState().values[key]).toBe(0.5);
    expect(heading()).toBe('Настройки симулятора');
});

test('в разделе симулятора видны отличия от исходного файла, включая новые и текстовые ключи', async () => {
    await openSettings();
    loadAutopilotTemplateFromText('Copter_pos_vUp=1\nCopter_pos_vDown=0.5', 'Исходный.properties');
    importAutopilotProperties('Copter_pos_vUp=2\nExtra_gain=17\nExtra_caption=<example>', 'Профиль.properties');
    backToSimulator();
    const table = find('.autopilot-compare');
    expect(table.textContent).toContain('Copter_pos_vUp');
    expect(table.textContent).not.toContain('Copter_pos_vDown');
    expect(table.textContent).toContain('Нет в исходном');
    expect(table.textContent).toContain('<example>');
    expect(table.querySelector('example')).toBeNull();
    click('[data-action="edit-profile-param"][data-key="Extra_gain"]');
    expect(document.activeElement?.getAttribute('data-parameter-key')).toBe('Extra_gain');
    expect(getAutopilotSettingsState().values.Extra_gain).toBe(17);
});

test('чтение с дрона показывает профиль борта рядом с симулятором и применяет его только по просьбе', async () => {
    importAutopilotProperties(`${key}=0.8`, 'labelled.properties', 'Преподаватель');
    const before = getAutopilotSettingsState();
    const persisted = localStorage.getItem(storageKey);
    const board = mockBoard(0.6);
    await openSettings();
    openDrone();
    action('drone-read');
    await settle();
    await settle();
    expect(board.connect).toHaveBeenCalledTimes(1);
    expect(board.read).toHaveBeenCalledTimes(1);
    expect(heading()).toBe('Дрон неизвестного борта');
    const rows = document.querySelectorAll('.autopilot-preview__table tbody tr');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain(key);
    expect(rows[0].textContent).toContain('0.8');
    expect(rows[0].textContent).toContain('0.6');
    expect(find('.autopilot-preview__hint').textContent).toMatch(/останется прежним/);
    expect(document.querySelector('[data-action="preview-apply-drone"]')).toBeNull();
    expect(getAutopilotSettingsState()).toEqual(before);
    expect(localStorage.getItem(storageKey)).toBe(persisted);

    action('preview-apply-sim');
    expect(getAutopilotSettingsState().values[key]).toBe(0.6);
    expect(getAutopilotSettingsState().sourceFileName).toBe('Дрон неизвестного борта');
    expect(heading()).toBe('Профиль симулятора обновлён');
});

test('профиль, прочитанный с борта, скачивается файлом без изменения симулятора', async () => {
    const before = getAutopilotSettingsState();
    mockBoard(0.6);
    await openSettings();
    openDrone();
    action('drone-read');
    await settle();
    await settle();
    action('preview-download');
    expect(downloads).toHaveLength(1);
    expect(downloads[0].name).toMatch(/^drone-.*\.properties$/);
    expect(await downloads[0].blob.text()).toContain(`${key}=0.6`);
    expect(getAutopilotSettingsState()).toEqual(before);
});

test('профиль симулятора записывается на дрон только после подтверждения', async () => {
    importAutopilotProperties(`${key}=0.8`, 'labelled.properties', 'Преподаватель');
    const board = mockBoard(0.6);
    await openSettings();
    openDrone();
    action('pick');
    expect(heading()).toBe('Что записать на дрон?');
    expect(find('[data-action="drone-write"]').textContent).toContain('labelled.properties');
    action('drone-write');
    await settle();
    expect(heading()).toBe('Настоящий дрон');
    expect(find('[data-dialog="write"]')).toBeTruthy();
    expect(board.write).not.toHaveBeenCalled();
    click('[data-dialog="cancel"]');
    await settle();
    expect(board.write).not.toHaveBeenCalled();
    expect(downloads).toHaveLength(0);
    expect(find('.autopilot-flash').textContent).toContain('отменена');

    action('pick');
    action('drone-write');
    await settle();
    click('[data-dialog="write"]');
    await settle();
    expect(board.write).toHaveBeenCalledWith([expect.objectContaining({ name: key, from: 0.6, to: 0.8 })], expect.any(Function));
    expect(downloads).toHaveLength(1);
    expect(downloads[0].name).toMatch(/^drone-backup-/);
    expect(await downloads[0].blob.text()).toContain(`${key}=0.6`);
    expect(getAutopilotSettingsState().values[key]).toBe(0.8);
    expect(getAutopilotSettingsState().sourceFileName).toBe('labelled.properties');
});

test('writing an archive over USB uses the selected file and leaves the simulation profile intact', async () => {
    const board = mockBoard(0.6);
    board.read.mockResolvedValue([{ index: 0, name: key, value: 0.6 }, { index: 1, name: 'Copter_pos_vDown', value: 1.1 }]);
    await openSettings();
    openDrone();
    action('pick');
    await selectFile('for-drone.properties', `${key}=0.75\n${key}=0.7`);
    const profile = getAutopilotSettingsState();
    const persisted = localStorage.getItem(storageKey);
    expect(board.connect).not.toHaveBeenCalled();
    expect(heading()).toBe('for-drone.properties');
    expect(find('[data-action="preview-apply-drone"]').textContent).toContain('Записать на дрон');
    expect(document.querySelector('[data-action="preview-apply-sim"]')).toBeNull();
    expect(getAutopilotSettingsState().values[key]).toBe(0.5);
    action('preview-apply-drone');
    await settle();
    expect(board.connect).toHaveBeenCalledTimes(1);
    expect(find('[data-dialog="write"]')).toBeTruthy();
    expect(board.write).not.toHaveBeenCalled();
    expect(document.querySelectorAll('input[data-change]')).toHaveLength(1);
    click('[data-dialog="write"]');
    await settle();
    expect(board.write).toHaveBeenCalledWith([expect.objectContaining({ name: key, from: 0.6, to: 0.7 })], expect.any(Function));
    expect(getAutopilotSettingsState()).toEqual(profile);
    expect(localStorage.getItem(storageKey)).toBe(persisted);
});

test.each(['cancel', 'error'] as const)('USB %s leaves the simulation profile intact', async situation => {
    const board = mockBoard(0.6);
    if (situation === 'error') board.connect.mockRejectedValue(new Error('Нет доступа к USB'));
    await openSettings();
    openDrone();
    action('pick');
    await selectFile('for-drone.properties', `${key}=0.75`);
    const profile = getAutopilotSettingsState();
    const persisted = localStorage.getItem(storageKey);
    action('preview-apply-drone');
    await settle();
    if (situation === 'cancel') {
        click('[data-dialog="cancel"]');
        await settle();
    }
    expect(heading()).toBe('Настоящий дрон');
    expect(find('.autopilot-flash').textContent).toContain(situation === 'cancel' ? 'отменена' : 'Нет доступа к USB');
    expect(board.write).not.toHaveBeenCalled();
    expect(downloads).toHaveLength(0);
    expect(getAutopilotSettingsState()).toEqual(profile);
    expect(localStorage.getItem(storageKey)).toBe(persisted);
});
