/** Варианты значения параметра автопилота из текста подсказки («0 - выключить; 1 - включить.»). */
import { parseOptions, renderParam } from '../public/modules/ui/settings/autopilot-params-ui/param-markup.js';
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
    expect(render('Flight_com_takeoffAlt')).toContain('Из панели в симуляторе <strong>20</strong> · диапазон 0.1–20');
    expect(render('SensorMux_gnss')).toContain('Только профиль');
    expect(exportAutopilotPropertiesText()).toContain('Flight_com_takeoffAlt=40');
});
