import type { SectionKey, SectionMeta } from './types.js';

export const SECTION_ORDER: SectionKey[] = ['flight', 'sensors', 'hardware', 'system'];

export const GROUP_LABELS: Record<string, string> = {
    Copter: 'Управление полётом', Flight: 'Навигация и миссия', Imu: 'Ориентация',
    ICM20689: 'Инерциальный датчик Базового', ICM40609: 'Инерциальный датчик Мини 2',
    Offsets: 'Калибровка', PMW3901: 'Оптический поток',
    Power: 'Питание', Battery: 'Аккумулятор', SensorMux: 'Источники сигналов', Sensors: 'Датчики',
    BoardPioneer: 'Плата Пионера', BoardPioneerMiniV2: 'Плата Мини 2', Board: 'Сведения о плате', Modules: 'Модули',
    RC11xx: 'Радиосвязь', Serial: 'Последовательные порты', Logger: 'Журнал',
    Lua: 'Бортовой Lua', State: 'Состояние', Telemetry: 'Телеметрия'
};

export const SECTION_META: Record<SectionKey, SectionMeta> = {
    flight: {
        title: 'Полёт',
        description: 'Ручное управление, автоматические режимы, RTL и связанные ограничения.',
        groups: ['Copter', 'Flight']
    },
    sensors: {
        title: 'Датчики и IMU',
        description: 'Сенсорные контуры, IMU, фильтрация и маршрутизация показаний.',
        groups: ['ICM20689', 'ICM40609', 'Imu', 'Offsets', 'PMW3901', 'Power', 'Battery', 'SensorMux', 'Sensors']
    },
    hardware: {
        title: 'Плата и модули',
        description: 'Версия платы, радиомодуль, аппаратная конфигурация и модули.',
        groups: ['BoardPioneer', 'BoardPioneerMiniV2', 'Board', 'Modules', 'RC11xx', 'Serial']
    },
    system: {
        title: 'Система и телеметрия',
        description: 'Логирование, служебные состояния и телеметрические потоки.',
        groups: ['Logger', 'Lua', 'State', 'Telemetry']
    }
};

/** Группы, не описанные в SECTION_META (профиль новее интерфейса), показываются в этом разделе. */
export const FALLBACK_SECTION = 'system' as const;

export function getKnownGroups() {
    return new Set(SECTION_ORDER.flatMap((key) => SECTION_META[key].groups));
}
