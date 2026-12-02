/** Common tasks, ordered as they occur in a flight. Imported profiles can omit individual keys. */
export const FLIGHT_GROUP = '@flight';
export const flightParameters = new Map([
    ['Flight_com_takeoffAlt', 'Высота взлёта'],
    ['Copter_pos_vTakeoff', 'Скорость взлёта'],
    ['Copter_pos_vMax', 'Скорость по горизонтали'],
    ['Copter_pos_vUp', 'Скорость набора высоты'],
    ['Copter_pos_vDown', 'Скорость снижения'],
    ['Copter_pos_vLanding', 'Скорость посадки'],
    ['Flight_com_maxAltitude', 'Потолок над точкой старта'],
    ['Flight_com_navSystem', 'Система навигации'],
    ['BoardPioneer_modules_gnss', 'Плата ГНСС Базового Пионера']
]);
