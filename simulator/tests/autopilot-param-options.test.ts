/** Варианты значения параметра автопилота из текста подсказки («0 - выключить; 1 - включить.»). */
import { parseOptions, renderParam } from '../public/modules/ui/settings/autopilot-params-ui/param-markup.js';
import { buildPreview } from '../public/modules/ui/settings/autopilot-params-ui/preview.js';
import { renderAutopilotParamsPreview } from '../public/modules/ui/settings/autopilot-params-ui/preview-markup.js';
import { describeParameterSupport } from '../public/modules/autopilot/parameter-support.js';
import { buildDefinition } from '../public/modules/ui/settings/autopilot-params-model/template.js';
import {
    exportAutopilotPropertiesText, getAutopilotParameterDefinitions, importAutopilotProperties
} from '../public/modules/ui/settings/autopilot-params-model.js';

describe('parseOptions', () => {
    test('два варианта через точку с запятой', () => {
        expect(parseOptions('0 - выключить; 1 - включить.')).toEqual([{ value: 0, label: 'выключить' }, { value: 1, label: 'включить' }]);
    });

    test('варианты на отдельных строках, отрицательные и дробные значения', () => {
        expect(parseOptions('-1 - выключено\n0.5 - половина\n1 - полностью')).toEqual([
            { value: -1, label: 'выключено' }, { value: 0.5, label: 'половина' }, { value: 1, label: 'полностью' }
        ]);
    });

    test('обычное пояснение, один вариант и пустая строка не считаются перечислением', () => {
        expect(parseOptions('Скорость порта, бод/с.')).toEqual([]);
        expect(parseOptions('0 - выключить.')).toEqual([]);
        expect(parseOptions('')).toEqual([]);
        // одна часть не по шаблону ломает всё перечисление: иначе потеряли бы смысл
        expect(parseOptions('0 - выключить; иначе включить')).toEqual([]);
    });

    test('слишком длинный список (больше 8) показывается обычным полем', () => {
        const many = Array.from({ length: 9 }, (_, i) => `${i} - вариант ${i}`).join('; ');
        expect(parseOptions(many)).toEqual([]);
    });
});

test('cards distinguish profile-only settings and show simulator limits without changing imported values', () => {
    const { ok, state } = importAutopilotProperties('Flight_com_takeoffAlt=40\nSensorMux_gnss=2', 'archive.properties', 'QA');
    expect(ok).toBe(true);
    const definitions = getAutopilotParameterDefinitions();
    const render = (key: string) => renderParam(definitions.find((definition) => definition.key === key)!, { state, drafts: new Map() });

    expect(render('Flight_com_takeoffAlt')).toContain('Действует в симуляторе');
    expect(render('Flight_com_takeoffAlt')).toContain('value="40"');
    expect(render('Flight_com_takeoffAlt')).toContain('В симуляторе будет <strong>20</strong> · диапазон 0.1–20. В профиле — 40.');
    expect(render('SensorMux_gnss')).toContain('Только профиль');
    expect(exportAutopilotPropertiesText()).toContain('Flight_com_takeoffAlt=40');
});

test.each(['file', 'wizard'] as const)('предпросмотр %s показывает значение симулятора до подтверждения и сохраняет исходное', (kind) => {
    const text = 'Flight_com_takeoffAlt=40';
    const preview = buildPreview(text, { Flight_com_takeoffAlt: 0.4 });
    const rendered = renderAutopilotParamsPreview({
        source: { kind, title: 'Проверка', fileName: 'takeoff.properties', text },
        preview, mode: 'to-sim', flashMessage: null, isDroneBusy: false
    });
    expect(preview.rows[0]).toMatchObject({ current: 0.4, next: 40, unit: 'м' });
    expect(rendered).toContain('<small>м</small>');
    expect(rendered).toContain('В симуляторе будет <strong>20</strong>. В профиле — 40.');
    const { state } = importAutopilotProperties(text, 'takeoff.properties', 'QA');
    expect(state.values.Flight_com_takeoffAlt).toBe(40);
    expect(exportAutopilotPropertiesText()).toContain(text);
});

test.each([
    ['ICM20689_accelRange', 'Акселерометр · Базовый Пионер'],
    ['ICM20689_bandwidth', 'Акселерометр · Базовый Пионер'],
    ['ICM20689_gyroRange', 'Гироскоп · Базовый Пионер'],
    ['ICM20689_sampleRate', 'Инерциальные датчики · Базовый Пионер'],
    ['ICM40609_accelRange', 'Акселерометр · Мини 2'],
    ['ICM40609_gyroRange', 'Гироскоп · Мини 2'],
    ['BoardPioneer_modules_gnss', 'GNSS · Базовый Пионер']
])('%s показывает модель в карточке и предпросмотре файла', (key, label) => {
    expect(describeParameterSupport(key)).toMatchObject({ modeled: true, label });
    const { state } = importAutopilotProperties(`${key}=0`, 'model.properties', 'QA');
    const card = renderParam(buildDefinition(key, 1), { state, drafts: new Map() });
    expect(card).toContain(`Действует в симуляторе · ${label}`);
    const text = `${key}=0`;
    const markup = renderAutopilotParamsPreview({
        source: { kind: 'file', title: 'Проверка', fileName: 'model.properties', text },
        preview: buildPreview(text, { [key]: 1 }), mode: 'to-sim', flashMessage: null, isDroneBusy: false
    });
    expect(markup).toContain(label);
});

test('модельные подписи не распространяются на сохранённые параметры других чипов', () => {
    expect(describeParameterSupport('ICM20689_filter_t0')).toMatchObject({ modeled: false, label: 'Только профиль' });
    expect(describeParameterSupport('Offsets_mag1_xOffset')).toMatchObject({ modeled: true, label: 'Датчики' });
});
