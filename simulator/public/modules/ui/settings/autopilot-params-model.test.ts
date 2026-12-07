import { jest } from '@jest/globals';
import { TEACHING_MAX_ALTITUDE_M } from '../../autopilot/parameter-schema.js';
import type { AutopilotAuditSource } from './autopilot-params-model/types.js';

async function importFreshModel() {
    jest.resetModules();
    return import('./autopilot-params-model.js');
}

describe('autopilot-params-model', () => {
    test.each([
        { label: 'прежний встроенный профиль после сброса', sourceFileName: 'Встроенный шаблон', change: 'reset', altitude: 50, expected: TEACHING_MAX_ALTITUDE_M, offer: false },
        { label: 'явная ручная установка прежнего значения', sourceFileName: 'Встроенный шаблон', change: 'manual', altitude: 50, expected: 50, offer: false },
        { label: 'другое явное ограничение', sourceFileName: 'Встроенный учебный профиль', altitude: 35, expected: 35, offer: false },
        { label: 'неоднозначный встроенный профиль', sourceFileName: 'Встроенный учебный профиль', altitude: 50, expected: 50, offer: true },
        { label: 'архивный профиль', sourceFileName: 'pio-classic-newopt-stable-1.6.7178-1.properties', altitude: 50, expected: 50, offer: false },
        { label: 'явно импортированный файл Мини 2', sourceFileName: 'mini2.properties', altitude: 4, expected: 4, offer: false }
    ] as Array<{ label: string; sourceFileName: string; altitude: number; expected: number; offer: boolean; change?: AutopilotAuditSource }>)(
        'миграция учебного потолка: $label',
        async ({ sourceFileName, altitude, expected, offer, change }) => {
            const key = 'Flight_com_maxAltitude';
            const updatedAt = '2026-10-01T10:00:00.000Z';
            const storageKey = 'geoskan_autopilot_parameters_v1';
            const local = new Map([[storageKey, JSON.stringify({
                values: { [key]: altitude, Copter_pos_vMax: 1.7 },
                author: 'QA', sourceFileName, importedAt: sourceFileName.endsWith('.properties') ? updatedAt : null, updatedAt,
                auditLog: change ? [{ parameterKey: key, source: change, status: 'applied', previousValue: 25, nextValue: altitude }] : []
            })]]);
            const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
            Object.defineProperty(globalThis, 'localStorage', {
                configurable: true,
                value: { getItem: (name: string) => local.get(name), setItem: (name: string, value: string) => local.set(name, value) }
            });
            try {
                const model = await importFreshModel();
                const runtime = await import('../../autopilot/params-runtime.js');
                const state = model.loadAutopilotTemplateFromText('Flight_com_maxAltitude=50', 'archive.properties', true);
                expect(state.values).toMatchObject({ [key]: expected, Copter_pos_vMax: 1.7 });
                expect(runtime.getAutopilotRuntimeConfig().mission.maxAltitude).toBe(expected);
                // Экран раздела берёт те же данные модели, что и этот тест: модуль импортируется заново вместе с моделью.
                const { renderSimHome } = await import('./autopilot-params-ui/sim-markup.js');
                const home = renderSimHome({
                    state, summary: model.getAutopilotValidationSummary(), changedCount: 0, fileInputId: 'test',
                    flash: null, isDroneBusy: false, isLoadingSource: false, isSavingSource: false, isSourceDirty: false, sourceWritable: false
                });
                expect(home.includes(`Применить учебный потолок ${TEACHING_MAX_ALTITUDE_M} м`)).toBe(offer);
                const active = offer ? model.updateAutopilotParameter(key, String(TEACHING_MAX_ALTITUDE_M), 'QA').state : state;
                const reloaded = await importFreshModel();
                expect(reloaded.getAutopilotSettingsState().values).toMatchObject({
                    [key]: offer ? TEACHING_MAX_ALTITUDE_M : expected, Copter_pos_vMax: 1.7
                });
                expect(active.sourceFileName).toBe(sourceFileName);
            } finally {
                if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage);
                else Reflect.deleteProperty(globalThis, 'localStorage');
            }
        }
    );

    test('loads built-in template definitions', async () => {
        const model = await importFreshModel();
        const defs = model.getAutopilotParameterDefinitions();
        const summary = model.getAutopilotValidationSummary();

        expect(model.getAutopilotSettingsState().values.Flight_com_maxAltitude).toBe(TEACHING_MAX_ALTITUDE_M);
        expect(defs.length).toBeGreaterThan(150);
        expect(defs.find((item) => item.key === 'Copter_man_attScale')?.source).toBe('documentation');
        expect(summary.total).toBe(defs.length);
        expect(summary.documented).toBeGreaterThan(10);
    });

    test('подсказки Pioneer Station заменяют заглушки, свои описания из документации остаются главными', async () => {
        const model = await importFreshModel();
        const defs = model.getAutopilotParameterDefinitions();
        const baud = defs.find((item) => item.key === 'BoardPioneer_baudrate');
        expect(baud?.source).toBe('station');
        expect(baud?.description).toMatch(/Скорость последовательного порта/);
        const mux = defs.find((item) => item.key === 'BoardPioneer_auxUMux');
        expect(mux?.description.endsWith('.')).toBe(true);
        expect(mux?.details).toMatch(/1 - Plazlink/);
        // Параметр с описанием из документации не перетирается подсказкой.
        expect(defs.find((item) => item.key === 'Copter_man_attScale')?.source).toBe('documentation');
        expect(model.getAutopilotValidationSummary().documented).toBeGreaterThan(120);
    });

    test('описания берутся только из Pioneer Station 2.0 и Pioneer Station: магнитометры по общим ключам, остальное из Станции 1', async () => {
        const model = await importFreshModel();
        // Профиль с параметрами, которых нет в шаблоне: они появляются в модели после загрузки.
        const text = ['Offsets_mag1_xOffset=0', 'Offsets_mag2_b=0', 'Offsets_mag1_disp=0', 'Imu_ejectSensitivity=1.2', 'Lua_gpio=1'].join('\n');
        model.loadAutopilotTemplateFromText(text, 'probe.properties');
        const byKey = (key: string) => model.getAutopilotParameterDefinitions().find((item) => item.key === key);
        expect(byKey('Offsets_mag1_xOffset')).toMatchObject({ source: 'station' });
        expect(byKey('Offsets_mag1_xOffset')?.description).toMatch(/оси X магнитометра/);
        expect(byKey('Offsets_mag2_b')?.description).toMatch(/магнитного поля/);
        expect(byKey('Offsets_mag1_disp')?.source).toBe('station');
        expect(byKey('Imu_ejectSensitivity')?.description).toMatch(/катапульт/);
        // Своих описаний мы не сочиняем: у параметра без описания в Станциях остаётся пометка.
        expect(byKey('Lua_gpio')?.source).toBe('template');
    });

    test('imports a valid properties file and updates changed keys', async () => {
        const model = await importFreshModel();
        const text = [
            '# profile',
            'Copter_man_attScale=0.3',
            'Flight_com_navSystem=1',
            'Logger_attitude=0'
        ].join('\n');

        const result = model.importAutopilotProperties(text, 'valid.properties', 'QA');

        expect(result.ok).toBe(true);
        expect(result.changedKeys).toEqual(expect.arrayContaining(['Copter_man_attScale', 'Flight_com_navSystem', 'Logger_attitude']));
        expect(result.state.values.Copter_man_attScale).toBe(0.3);
        expect(result.state.sourceFileName).toBe('valid.properties');
        expect(result.state.auditLog[0]?.source).toBe('file-import');
    });

    test('loads parameter schema from source properties text', async () => {
        const model = await importFreshModel();
        const text = [
            '# source profile',
            'BoardPioneer_auxUMux=0',
            'Flight_com_navSystem=2',
            'Telemetry_stream=9'
        ].join('\n');

        const state = model.loadAutopilotTemplateFromText(text, 'source.properties');
        const defs = model.getAutopilotParameterDefinitions();

        expect(defs.map((item) => item.key)).toEqual([
            'BoardPioneer_auxUMux',
            'Flight_com_navSystem',
            'Telemetry_stream'
        ]);
        expect(state.values.Telemetry_stream).toBe(9);
        expect(state.sourceFileName).toBe('source.properties');
    });

    test('automatic source loading preserves the built-in and the saved active profiles', async () => {
        const model = await importFreshModel();
        const initial = model.getAutopilotSettingsState();
        const source = 'Flight_com_takeoffAlt=0.3\nFlight_com_navSystem=1';
        const autoLoad = () => model.loadAutopilotTemplateFromText(source, 'source.properties', true);

        expect(autoLoad()).toMatchObject({
            sourceFileName: initial.sourceFileName,
            values: { Flight_com_takeoffAlt: initial.values.Flight_com_takeoffAlt }
        });
        expect(model.importAutopilotProperties('Flight_com_takeoffAlt=1.6\nSerial_name=ttyS1', 'local.properties', 'QA').ok).toBe(true);
        expect(autoLoad()).toMatchObject({
            sourceFileName: 'local.properties',
            values: { Flight_com_takeoffAlt: 1.6 },
            rawExtras: { Serial_name: 'ttyS1' }
        });
        expect(model.loadAutopilotTemplateFromText(source, 'source.properties')).toMatchObject({
            sourceFileName: 'source.properties',
            values: { Flight_com_takeoffAlt: 0.3 }
        });
    });

    test('skips bad entries with warnings and still applies the good ones', async () => {
        const model = await importFreshModel();
        const text = [
            'Copter_throttleMode=4',
            'Copter_pos_vMax=abc',
            'Copter_pos_vUp=',
            'Serial_name=ttyS1',
            'Copter_pos_vDown=0.7',
            '=novalue'
        ].join('\n');

        const result = model.importAutopilotProperties(text, 'messy.properties', 'QA');

        expect(result.ok).toBe(true);
        expect(result.errors).toEqual([]);
        expect(result.state.values.Copter_pos_vDown).toBe(0.7);
        // Недопустимое значение не применено, текущее сохранено.
        expect(result.state.values.Copter_throttleMode).toBe(1);
        expect(result.state.values.Copter_pos_vMax).not.toBeNaN();
        expect(result.warnings.join(' ')).toContain('Copter_throttleMode');
        expect(result.warnings.join(' ')).toContain('Copter_pos_vMax');
        // Нечисловое значение возвращается при экспорте без потерь.
        expect(model.exportAutopilotPropertiesText()).toContain('Serial_name=ttyS1');
    });

    test('rejects only a file with no usable parameters at all', async () => {
        const model = await importFreshModel();
        const result = model.importAutopilotProperties('Copter_pos_vMax=abc\n!x\n', 'bad.properties', 'QA');
        expect(result.ok).toBe(false);
        expect(model.getAutopilotSettingsState().values.Copter_pos_vMax).toBe(0.4);
    });

    test('accepts parameters unknown to the template and extends the schema', async () => {
        const model = await importFreshModel();
        const before = model.getAutopilotParameterDefinitions().length;
        const text = [
            '# 2026-06-19 12:27',
            'Lua_gpio=1.0',
            'Offsets_gyro_zOffset=3.0E-5',
            'Power_voltageRatio=6.6',
            'Copter_man_attScale=0.25'
        ].join('\n');

        const result = model.importAutopilotProperties(text, 'new.properties', 'QA');

        expect(result.ok).toBe(true);
        expect(result.state.values.Offsets_gyro_zOffset).toBe(3e-5);
        expect(result.state.values.Power_voltageRatio).toBe(6.6);
        expect(model.getAutopilotParameterDefinitions().length).toBe(before + 3);
        expect(model.getAutopilotParameterDefinitions().find((d) => d.key === 'Lua_gpio')?.group).toBe('Lua');
        expect(model.exportAutopilotPropertiesText()).toContain('Offsets_gyro_zOffset=0.00003');
        expect(result.warnings.join(' ')).toContain('добавлено новых параметров — 3');

        // Повторный импорт того же файла: новых ключей нет, изменений нет.
        const again = model.importAutopilotProperties(text, 'new.properties', 'QA');
        expect(again.ok).toBe(true);
        expect(again.changedKeys).toEqual([]);
        expect(model.getAutopilotParameterDefinitions().length).toBe(before + 3);
    });

    test('values outside documentation range are applied with a warning, not rejected', async () => {
        const model = await importFreshModel();
        const result = model.importAutopilotProperties('Copter_man_velScale=3\nCopter_pos_vMax=0.4','range.properties', 'QA');

        expect(result.ok).toBe(true);
        expect(result.state.values.Copter_man_velScale).toBe(3);
        expect(result.warnings.join(' ')).toContain('Copter_man_velScale');
    });

    test('tolerates BOM, CRLF, "!" comments, ":" separators, spaces and Java number formats', async () => {
        const model = await importFreshModel();
        const text = [
            '﻿! comment',
            '  Copter_pos_vMax : 0.7',
            'Flight_com_navSystem 1',
            'Copter_pos_aMax=1.5d',
            'Copter_flyWithoutRc=true',
            ''
        ].join('\r\n');

        const result = model.importAutopilotProperties(text, 'java.properties', 'QA');

        expect(result.ok).toBe(true);
        expect(result.state.values.Copter_pos_vMax).toBe(0.7);
        expect(result.state.values.Flight_com_navSystem).toBe(1);
        expect(result.state.values.Copter_pos_aMax).toBe(1.5);
        expect(result.state.values.Copter_flyWithoutRc).toBe(1);
    });

    test('duplicate keys use the last value and warn', async () => {
        const model = await importFreshModel();
        const result = model.importAutopilotProperties('Copter_pos_vMax=0.5\nCopter_pos_vMax=0.6','dup.properties', 'QA');

        expect(result.ok).toBe(true);
        expect(result.state.values.Copter_pos_vMax).toBe(0.6);
        expect(result.warnings.join(' ')).toContain('Повторяются');
    });

    test('rejects a file with no parameters', async () => {
        const model = await importFreshModel();
        const result = model.importAutopilotProperties('# only comments\n\n', 'empty.properties', 'QA');
        expect(result.ok).toBe(false);
    });

    test('manual update validates and records rejected change', async () => {
        const model = await importFreshModel();

        const rejected = model.updateAutopilotParameter('Copter_man_attScale', '10', 'QA');
        expect(rejected.ok).toBe(false);
        expect(rejected.error).toContain('не должно быть больше');
        expect(rejected.state.auditLog[0]?.status).toBe('rejected');

        const accepted = model.updateAutopilotParameter('Copter_man_attScale', '0.4', 'QA');
        expect(accepted.ok).toBe(true);
        expect(accepted.state.values.Copter_man_attScale).toBe(0.4);
        expect(accepted.state.auditLog[0]?.status).toBe('applied');
    });
});
