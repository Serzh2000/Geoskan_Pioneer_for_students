import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { readFileSync } from 'node:fs';
// @ts-expect-error The project's DOM tests use jsdom without @types/jsdom.
import { JSDOM } from 'jsdom';
import { setupLuaSim } from './helpers/lua-sim-harness.js';

await setupLuaSim();
const { wireMissionNotices } = await import('../public/modules/app/script-execution-notice.js');
const { getDroneAutopilotParameter } = await import('../public/modules/autopilot/params-runtime.js');
const { emitAltitudeSourceNotice } = await import('../public/modules/core/mission-notices.js');
const { createDroneState, removeDroneState, setCurrentDrone } = await import('../public/modules/core/state.js');
const { runLuaScript, stopLuaScript } = await import('../public/modules/lua/runtime.js');
const { initEditorDocs } = await import('../public/modules/ui/panels/editor-docs.js');
const { initSimulationNotice } = await import('../public/modules/ui/panels/simulation-notice.js');
const { initAutopilotParamsUI } = await import('../public/modules/ui/settings/autopilot-params-ui.js');
const { getAutopilotSettingsState, importAutopilotProperties, updateAutopilotParameter } =
    await import('../public/modules/ui/settings/autopilot-params-model.js');

const fragment = (name: string) => readFileSync(new URL(`../public/fragments/panels/${name}.html`, import.meta.url), 'utf8');
const globals = ['window', 'document', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement',
    'CustomEvent', 'Event', 'localStorage', 'requestAnimationFrame'];
let originals: Map<string, PropertyDescriptor | undefined>;
let page: Document;
let closeDom: () => void;
const droneId = 'flight-notice-test';

function clickAction(scope: string, label: string) {
    const buttons = Array.from(page.querySelectorAll<HTMLButtonElement>(`${scope} button`));
    const button = buttons.find(item => item.textContent?.trim() === label);
    expect(button).toBeDefined();
    button!.click();
}

beforeEach(() => {
    originals = new Map(globals.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    const dom = new JSDOM(`<!doctype html><body>${fragment('editor')}${fragment('docs')}${fragment('settings')}</body>`,
        { url: 'http://localhost/', pretendToBeVisual: true });
    for (const name of globals) {
        const value = name === 'requestAnimationFrame' ? dom.window.requestAnimationFrame.bind(dom.window) : dom.window[name];
        Object.defineProperty(globalThis, name, { configurable: true, value });
    }
    page = dom.window.document;
    closeDom = () => dom.window.close();
    // Reset the module's notification history using the real center control.
    initEditorDocs();
    initSimulationNotice();
    page.getElementById('editor-notifications-clear-btn')!.click();
    initAutopilotParamsUI();
    wireMissionNotices();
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

const examples = [
    ['pioneer-basic', 'Пример с барометром', 'Sensors.altitude', 'Sensors.altitude()'],
    ['pioneer-basic', 'Пример с ГНСС', 'ap.goToPoint', 'ap.goToPoint('],
    ['pioneer-mini2', 'Пример с ГНСС', 'Pioneer.go_to_global_point_relative', 'pioneer.go_to_global_point_relative('],
    ['pioneer-mini2', 'Пример с барометром', 'Pioneer.get_altitude', 'pioneer.get_altitude()']
] as const;
test.each(examples.flatMap(example => (['toast', 'center'] as const).map(surface => [surface, ...example] as const)))(
    '%s / %s / %s opens the expanded reference example', (surface, model, label, reference, example) => {
        const scroll = jest.fn();
        Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { value: scroll });
        const editor = page.getElementById('editor-panel')!;
        if (surface === 'toast') editor.classList.remove('active');
        Object.assign(window, {
            openPanel: () => editor.classList.add('active')
        });
        emitAltitudeSourceNotice('Учебный дрон', model);
        if (surface === 'center') {
            expect(page.querySelector('#simulation-toast-stack .simulation-toast')).toBeNull();
            expect(page.getElementById('editor-notice-preview')!.hidden).toBe(false);
            page.getElementById('editor-notice-details-btn')!.click();
        }
        clickAction(surface === 'center' ? '#editor-notifications-center' : '#simulation-toast-stack', label);

        expect(page.getElementById('editor-docs')!.hidden).toBe(false);
        expect(page.getElementById('editor-notifications-center')!.hidden).toBe(true);
        const expanded = page.querySelectorAll('#editor-docs details.api-entry[open]');
        expect(expanded).toHaveLength(1);
        expect(expanded[0].querySelector('summary')?.textContent).toContain(reference);
        const copy = expanded[0].querySelector('button[aria-label="Копировать пример"]');
        expect(copy?.closest('.api-code')?.querySelector('code')?.textContent).toContain(example);
        expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
    }
);

test('one live Lua route exposes both actions and opening them preserves the active program and profile', () => {
    const fetch = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network disabled for this test'));
    const key = 'Copter_pos_vUp';
    const script = 'function callback(event) end\nap.goToLocalPoint(0, 0, 100)';
    expect(importAutopilotProperties(`${key}=0.45`, 'flight.properties', 'QA').ok).toBe(true);
    const drone = createDroneState(droneId, 'Учебный дрон', 0, 0, 1);
    setCurrentDrone(droneId);
    drone.fsmState = 'FLYING_HOVER';
    drone.script = script;
    runLuaScript(drone.id, script);
    const vm = drone.luaState;
    expect(vm).toBeTruthy();
    expect(drone.running).toBe(true);
    expect(drone.target_pos.z).toBe(100);
    expect(updateAutopilotParameter(key, '0.8', 'QA').ok).toBe(true);
    expect(getDroneAutopilotParameter(droneId, key)).toBe(0.45);
    const stored = JSON.stringify(localStorage);

    const center = '#editor-notifications-center';
    const bell = page.getElementById('editor-notifications-toggle-btn')!;
    bell.click();
    expect(Array.from(page.querySelectorAll(`${center} .editor-notifications__item-title`), item => item.textContent))
        .toEqual(expect.arrayContaining(['Долгий перелёт', 'Как измерить высоту выше 4 м']));
    clickAction(center, 'Пример с барометром');
    expect(page.querySelector('#editor-docs details.api-entry[open] summary')?.textContent).toContain('Sensors.altitude');
    bell.click();
    clickAction(center, 'Открыть параметры АП');
    const overlay = page.getElementById('autopilot-params-overlay')!;
    const field = overlay.querySelector<HTMLInputElement>(`#autopilot-param-${key}`);
    expect(overlay.style.display).toBe('flex');
    expect(field?.value).toBe('0.8');
    expect(page.activeElement).toBe(field);
    expect(getAutopilotSettingsState().values[key]).toBe(0.8);
    expect(getDroneAutopilotParameter(droneId, key)).toBe(0.45);
    expect(JSON.stringify(localStorage)).toBe(stored);
    expect(drone.luaState).toBe(vm);
    expect(drone.script).toBe(script);
    expect(drone.running).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
    field!.value = '1.2';
    field!.dispatchEvent(new Event('input', { bubbles: true }));
    expect(getAutopilotSettingsState().values[key]).toBe(0.8);
    // Значение сохраняется, когда поле покидают: проверять и подтверждать его отдельными шагами не нужно.
    field!.dispatchEvent(new Event('change', { bubbles: true }));
    expect(getAutopilotSettingsState().values[key]).toBe(1.2);
    expect(getDroneAutopilotParameter(droneId, key)).toBe(0.45);
    expect(drone.luaState).toBe(vm);
});
