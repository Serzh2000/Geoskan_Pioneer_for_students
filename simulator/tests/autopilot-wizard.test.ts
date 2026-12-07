/**
 * «Мастер настройки» (пресеты Pioneer Station 2.0): значения проверяются по настоящим профилям с борта, которые учитель выгрузил
 * из Станции: радио, Python (Wi-Fi) и вариант для бортового компьютера. Если значения мастера разойдутся с профилями, тест упадёт.
 */
import { AUTOPILOT_PRESETS } from '../public/modules/ui/settings/autopilot-params-ui/presets.js';
import { WIZARD_GROUPS, buildWizardProfile } from '../public/modules/ui/settings/autopilot-params-ui/station2-presets.js';
import { jest } from '@jest/globals';
// @ts-expect-error jsdom is used by the project's DOM tests without @types/jsdom.
import { JSDOM } from 'jsdom';
import { initAutopilotParamsUI } from '../public/modules/ui/settings/autopilot-params-ui.js';
import { getAutopilotSettingsState } from '../public/modules/ui/settings/autopilot-params-model.js';

const profile = (id: string) => Object.fromEntries(AUTOPILOT_PRESETS.find((preset) => preset.id === id)!.text.split('\n').filter(Boolean).map((line) => {
    const [key, value] = line.split('=');
    return [key, Number(value)];
}));
const option = (group: string, id: string) => WIZARD_GROUPS.find((item) => item.id === group)!.options.find((item) => item.id === id)!;

describe('мастер настройки', () => {
    test('«Fly-Sky» и «Wi-Fi» совпадают с профилями radio и python-jump', () => {
        for (const [id, preset] of [['flysky', 'radio'], ['wifi', 'python-jump']] as const) {
            const values = option('link', id).values;
            const real = profile(preset);
            for (const [key, value] of Object.entries(values)) expect({ key, value: real[key] }).toEqual({ key, value });
        }
    });

    test('«ОПТ» и «Медленная» и «Центрированное» совпадают с тем, что стоит в профилях борта', () => {
        for (const preset of ['radio', 'python-jump', 'pi-os']) {
            const real = profile(preset);
            for (const [group, id] of [['nav', 'opt'], ['speed', 'low'], ['throttle', 'centered']] as const) {
                for (const [key, value] of Object.entries(option(group, id).values)) expect({ preset, key, value: real[key] }).toEqual({ preset, key, value });
            }
        }
    });

    test('у каждого варианта есть название, пояснение и значения; ключи не пересекаются между шагами', () => {
        const owner = new Map<string, string>();
        for (const group of WIZARD_GROUPS) {
            expect(group.options.length).toBeGreaterThanOrEqual(2);
            for (const item of group.options) {
                expect(item.title.length).toBeGreaterThan(2);
                expect(item.text.length).toBeGreaterThan(30);
                for (const key of Object.keys(item.values)) {
                    const previous = owner.get(key);
                    if (previous) expect(previous).toBe(group.id); // ключ принадлежит одному шагу
                    owner.set(key, group.id);
                }
            }
        }
    });

    test('профиль мастера собирается только из выбранного, пустой выбор даёт null', () => {
        expect(buildWizardProfile({})).toBeNull();
        const built = buildWizardProfile({ link: 'wifi', speed: 'middle' })!;
        expect(built.title).toBe('Мастер настройки: Wi-Fi · Средняя');
        const lines = built.text.split('\n').filter(Boolean);
        expect(lines).toContain('BoardPioneer_auxUMux=3');
        expect(lines).toContain('Copter_man_attScale=0.3');
        expect(lines.some((line) => line.startsWith('Flight_com_navSystem'))).toBe(false);
    });
});

test('окно открывается с выбора цели; быстрая настройка применяется после просмотра изменений, а параметр — при уходе из поля', async () => {
    const dom = new JSDOM('<button id="open-autopilot-params-btn">Мастер</button>', { url: 'http://localhost/' });
    const globals = { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage };
    const originals = Object.entries(globals).map(([key, value]) => {
        const original = Object.getOwnPropertyDescriptor(globalThis, key);
        Object.defineProperty(globalThis, key, { configurable: true, value });
        return [key, original] as const;
    });
    const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({
        content: 'Copter_man_velScale=0.5\nBoardPioneer_rc=0', fileName: 'test.properties'
    }));
    const node = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
    const click = (selector: string) => node<HTMLButtonElement>(selector).click();
    const heading = () => node('[data-view-heading]').textContent;
    try {
        initAutopilotParamsUI();
        click('#open-autopilot-params-btn');
        expect(heading()).toContain('Настройки симулятора');
        expect(document.querySelector('[data-action=open-editor]')).not.toBeNull();
        expect(document.querySelector('[data-action=drone-read]')).toBeNull();
        await new Promise<void>((resolve) => setImmediate(resolve));
        const before = getAutopilotSettingsState().values;
        // Быстрая настройка правит профиль, а не заменяет: имя профиля остаётся прежним.
        const nameBefore = getAutopilotSettingsState().sourceFileName;
        click('[data-action=open-wizard]');
        expect(heading()).toContain('Тип связи');
        expect(node<HTMLButtonElement>('[data-action=wizard-next]').disabled).toBe(true);
        click('[data-wizard-option=wifi]');
        click('[data-action=wizard-next]');
        click('[data-action=wizard-skip]');
        click('[data-wizard-option=middle]');
        expect(getAutopilotSettingsState().values).toEqual(before);
        click('[data-action=wizard-next]');
        click('[data-action=wizard-skip]');
        expect(node('.autopilot-preview__table').textContent).toContain('Copter_man_velScale');
        expect(document.querySelector('[data-action=preview-apply-drone]')).toBeNull();
        // Назад из просмотра возвращает к шагу с сохранённым выбором.
        click('[data-action=preview-cancel]');
        expect(heading()).toContain('Режим газа');
        click('[data-action=wizard-prev]');
        expect(node('[data-wizard-option=middle]').getAttribute('aria-pressed')).toBe('true');
        click('[data-action=wizard-next]');
        click('[data-action=wizard-skip]');
        expect(getAutopilotSettingsState().values).toEqual(before);
        click('[data-action=preview-apply-sim]');
        expect(getAutopilotSettingsState().values.Copter_man_velScale).toBe(1);
        expect(getAutopilotSettingsState().sourceFileName).toBe(nameBefore);
        expect(heading()).toBe('Профиль симулятора обновлён');
        expect(node('.autopilot-home__lead').textContent).toContain('Перезапустите программу');
        const field = () => node<HTMLInputElement>('#autopilot-param-Copter_man_velScale');
        const editSpeed = (value: string, commit: boolean) => {
            field().value = value;
            field().dispatchEvent(new dom.window.Event('input', { bubbles: true }));
            if (commit) field().dispatchEvent(new dom.window.Event('change', { bubbles: true }));
        };
        click('[data-action=open-editor]');
        editSpeed('1.5', false);
        expect(getAutopilotSettingsState().values.Copter_man_velScale).toBe(1);
        click('#autopilot-params-close');
        expect(getAutopilotSettingsState().values.Copter_man_velScale).toBe(1.5);
        click('#open-autopilot-params-btn');
        click('[data-action=open-editor]');
        expect(field().value).toBe('1.5');
        editSpeed('', true);
        expect(getAutopilotSettingsState().values.Copter_man_velScale).toBe(1.5);
        expect(field().getAttribute('aria-invalid')).toBe('true');
        click('#autopilot-params-close');
        click('#open-autopilot-params-btn');
        click('[data-action=open-editor]');
        expect(field().value).toBe('1.5');
        click('#autopilot-tab-sim');
        jest.spyOn(dom.window, 'confirm').mockReturnValue(true);
        click('[data-action=reset]');
        click('[data-action=open-editor]');
        expect(field().value).toBe('0.5');
        expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
        fetch.mockRestore();
        dom.window.close();
        for (const [key, original] of originals) {
            if (original) Object.defineProperty(globalThis, key, original);
            else Reflect.deleteProperty(globalThis, key);
        }
    }
});
