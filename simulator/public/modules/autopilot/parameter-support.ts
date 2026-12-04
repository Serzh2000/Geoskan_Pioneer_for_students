import { normalizeParameter, parameterRules, type AutopilotRuntimeConfig } from './parameter-schema.js';

const effects: Record<keyof AutopilotRuntimeConfig, [label: string, detail: string]> = {
    mission: ['Полёт', 'Учитывается при выполнении команд автоматического полёта.'],
    altitude: ['Высота', 'Учитывается регулятором вертикального движения.'],
    tuning: ['Регулятор', 'Меняет отклик виртуального дрона при выполнении команд.'],
    landing: ['Посадка', 'Учитывается при снижении и определении посадки.'],
    throttleLimit: ['Тяга', 'Учитывается при ограничении доступной тяги.'],
    motors: ['Моторы', 'Учитывается моделью двигателей или предстартовой проверкой.'],
    manual: ['Пульт', 'Применяется при управлении виртуальным дроном с пульта.'],
    failsafe: ['Защита', 'Учитывается при проверке условий полёта и реакции на отказ.'],
    safety: ['Защита', 'Учитывается при обработке удара или опрокидывания.'],
    power: ['Питание', 'Меняет измерения виртуальной системы питания.'],
    sensors: ['Датчики', 'Учитывается при формировании данных виртуальных датчиков и навигации.'],
    imu: ['Инерциальные датчики', 'Учитывается в показаниях датчика или оценке ориентации.'],
    barometer: ['Барометр', 'Учитывается при вычислении барометрических показаний.'],
    lua: ['Среда Lua', 'Учитывается при запуске бортовой программы или подключении библиотек Lua.']
};

const deviceEffects: Readonly<Record<string, [label: string, detail: string]>> = {
    ICM20689_accelRange: ['Акселерометр · Базовый Пионер', 'Задаёт предел измеряемого ускорения датчика ICM20689. У Мини 2 диапазон задаёт ICM40609_accelRange.'],
    ICM20689_bandwidth: ['Акселерометр · Базовый Пионер', 'Задаёт полосу фильтра акселерометра ICM20689. От неё зависит скорость отклика на изменение ускорения.'],
    ICM20689_gyroRange: ['Гироскоп · Базовый Пионер', 'Задаёт предел измеряемой угловой скорости датчика ICM20689. У Мини 2 диапазон задаёт ICM40609_gyroRange.'],
    ICM20689_sampleRate: ['Инерциальные датчики · Базовый Пионер', 'Ограничивает частоту новых отсчётов акселерометра и гироскопа ICM20689. Частоты выдачи задаются отдельно для каждого датчика.'],
    ICM40609_accelRange: ['Акселерометр · Мини 2', 'Задаёт предел измеряемого ускорения датчика ICM40609. У Базового Пионера диапазон задаёт ICM20689_accelRange.'],
    ICM40609_gyroRange: ['Гироскоп · Мини 2', 'Задаёт предел измеряемой угловой скорости датчика ICM40609. У Базового Пионера диапазон задаёт ICM20689_gyroRange.'],
    BoardPioneer_modules_gnss: ['GNSS · Базовый Пионер', 'Разрешает подключить виртуальный приёмник платы расширения Базового Пионера. Для спутникового решения также нужны геопривязанная карта и положительная частота обновления.']
};

const profileOnlyDetails: ReadonlyArray<readonly [RegExp, string]> = [
    [/^ICM40609_(sampleRate|bandwidth)$/, 'В профиле Мини 2 хранится код настройки. Соответствие кода частоте датчика или полосе фильтра для этой прошивки пока не подтверждено.'],
    [/^Offsets_mag2_/, 'Калибровка второго магнитометра. В модели есть один магнитометр с тремя осями.'],
    [/^Sensors_airspeed_/, 'Настройка датчика воздушной скорости. В симуляторе нет модели трубки Пито.'],
    [/^Copter_man_flip/, 'Настройка манёвра «флип». В симуляторе нет контроллера этого манёвра.'],
    [/^Flight_mission_(cmds|indices|points)$/, 'Ограничение размера файла полётного задания платы. Учебные программы отправляют команды виртуальному дрону через API.'],
    [/^(Logger_|Telemetry_)/, 'Сохраняется для настройки журналов или потоков телеметрии платы. Частота и состав данных симулятора задаются отдельно.'],
    [/^(Board_(number|serial|type|version)|Serial_|RC11xx_|BoardPioneer(?:MiniV2)?_motor_(addrs|poles|dirs))/, 'Настройка оборудования сохраняется в профиле платы. Симулятор не воспроизводит соответствующий аппаратный интерфейс.'],
    [/^State_/, 'Служебное состояние из файла платы. Состояние виртуального дрона обновляется во время симуляции.']
];

/** Describes what editing this key in the panel does in this simulator. */
export function describeParameterSupport(key: string): { modeled: boolean; label: string; detail: string } {
    const rule = parameterRules.get(key);
    if (rule) {
        const [label, detail] = deviceEffects[key] ?? effects[rule.group];
        return { modeled: true, label, detail };
    }
    const detail = profileOnlyDetails.find(([pattern]) => pattern.test(key))?.[1]
        ?? 'Значение сохраняется при импорте и экспорте. Модель симулятора его пока не использует.';
    return { modeled: false, label: 'Только профиль', detail };
}

/** Reports a runtime adjustment without altering the value stored in the profile. */
export function describeParameterAdjustment(key: string, raw: number) {
    const rule = parameterRules.get(key);
    if (!rule) return null;
    const effective = normalizeParameter(rule, raw);
    return effective === raw ? null : { effective, min: rule.min, max: rule.max, integer: rule.integer };
}
