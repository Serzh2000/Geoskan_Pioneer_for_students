import {
    add, and, battery, change, compare, div, elapsed, every, everyStop, forEach, get, goTo, goToYaw,
    ifElse, item, join, land, ledAll, ledIndex, mul, onEvent, position, preflight, preset, print,
    repeat, set, sub, takeoff, wait
} from './dsl.mjs';

export const classicPractice = [];
const local = 'Полёт и маршруты';
const navigation = 'Навигация и высота';
const sensing = 'Датчики и измерения';
const indication = 'Световая индикация';
const logic = 'Логика и события';
const start = 'Первые шаги';
const sensors = (name, axis) => ({ type: 'pioneer_' + name, fields: axis ? { AXIS: axis } : undefined });
const gpsPoint = (latitude, longitude, z) => ({ type: 'pioneer_go_to_gnss', inputs: { LATITUDE: latitude, LONGITUDE: longitude, Z: z } });
const number = (op, value) => ({ type: 'math_single', fields: { OP: op }, inputs: { NUM: value } });
const flight = (...middle) => [preflight(), takeoff(), ...middle, land()];
const colour = (value) => ledAll(preset(value));
const exercise = (key, title, description, topic, main, observe, options = {}) => {
    const { points = [], modules = [], targets = ['lua', 'python'], lands = false, ...rest } = options;
    classicPractice.push({ group: '08_practice', name: 'practice_' + key, title, description, comment: description,
        topic, main, observe, points, modules, targets, lands, seconds: 24, ...rest });
};

exercise('ground_battery', 'Батарея перед взлётом', 'Сравнивает напряжение с учебным порогом и выводит решение без запуска моторов.', start,
    () => [set('volts', battery()), ifElse([[compare('GT', get('volts'), 4), [print('Батарея готова')]]], [print('Взлёт отменён')])],
    ['Батарея готова']);
exercise('ground_coordinates', 'Нули локальных координат', 'Записывает координаты неподвижного дрона по трём локальным осям и проверяет начало отсчёта.', start,
    () => [set('x', position('X')), set('y', position('Y')), set('z', position('Z')),
        ifElse([[and(and(compare('EQ', get('x'), 0), compare('EQ', get('y'), 0)), compare('EQ', get('z'), 0)), [print('Начало координат')]]])],
    ['Начало координат']);
exercise('countdown', 'Обратный отсчёт перед взлётом', 'Счётчик выдаёт три сигнала с паузой, затем дрон взлетает и садится.', start,
    () => [set('count', 3), repeat(3, [print(join('Отсчёт ', get('count'))), change('count', -1), wait(.5)]), ...flight()],
    ['Отсчёт 3', 'Отсчёт 2', 'Отсчёт 1'], { lands: true });
exercise('east_north', 'Раздельный переход по осям', 'Переходит сначала по X, затем по Y и садится. Два участка позволяют сравнить оси без поворота корпуса.', local,
    () => flight(goTo(1, 0, 1), print('Первая ось'), goTo(1, 1, 1), print('Вторая ось')),
    ['Первая ось', 'Вторая ось'], { lands: true, points: [[1, 0, 1], [1, 1, 1]] });
exercise('negative_coordinates', 'Полёт в отрицательный квадрат', 'Проверяет знак координат по X и Y после прибытия в точку слева от начала отсчёта.', local,
    () => flight(goTo(-1, -.7, .8), ifElse([[and(compare('LT', position('X'), -.7), compare('LT', position('Y'), -.4)), [print('Обе координаты отрицательны')]]])),
    ['Обе координаты отрицательны'], { lands: true, points: [[-1, -.7, .8]] });
exercise('cruise_then_climb', 'Высотный эшелон у метки', 'Сначала летит к метке на небольшой высоте, затем меняет только Z и садится.', navigation,
    () => flight(goTo(.8, -.4, .7), goTo(.8, -.4, 1.8), ifElse([[compare('GT', position('Z'), 1.5), [print('Верхний эшелон')]]])),
    ['Верхний эшелон'], { lands: true, points: [[.8, -.4, .7], [.8, -.4, 1.8]] });
exercise('crossing_route', 'Маршрут через перекрёсток', 'Дважды проходит одну промежуточную точку на пути между двумя разными участками, как по узкому коридору.', local,
    () => flight(goTo(.5, 0, 1), goTo(.5, .8, 1), goTo(.5, 0, 1), goTo(-.5, 0, 1), print('Коридор пройден')),
    ['Коридор пройден'], { lands: true, points: [[.5, 0, 1], [.5, .8, 1], [.5, 0, 1], [-.5, 0, 1]] });
exercise('facing_target', 'Курс при подходе к точке', 'Совмещает перелёт и смену курса, затем проверяет, что нос повернулся примерно на 90 градусов.', local,
    () => flight(goToYaw(.75, .2, 1, 90), ifElse([[and(compare('GT', sensors('yaw'), 70), compare('LT', sensors('yaw'), 110)), [print('Курс восточного поворота')]]])),
    ['Курс восточного поворота'], { lands: true, points: [[.75, .2, 1]] });
exercise('distance_pythagoras', 'Расстояние по двум замерам', 'Вычисляет горизонтальное расстояние от старта по теореме Пифагора для точки (0,6; 0,8).', navigation,
    () => flight(goTo(.6, .8, 1), set('x', position('X')), set('y', position('Y')),
        set('distance', number('ROOT', add(mul(get('x'), get('x')), mul(get('y'), get('y'))))),
        ifElse([[and(compare('GT', get('distance'), .7), compare('LT', get('distance'), 1.3)), [print('Расстояние около метра')]]])),
    ['Расстояние около метра'], { lands: true, points: [[.6, .8, 1]] });
exercise('midpoint', 'Середина между точками', 'Вычисляет координаты середины между двумя ориентирами и использует результат как команду перелёта.', local,
    () => [set('midX', div(add(-1, 2), 2)), set('midY', div(add(.5, 1.5), 2)), ...flight(goTo(get('midX'), get('midY'), .9), print('Середина маршрута'))],
    ['Середина маршрута'], { lands: true, points: [[.5, 1, .9]] });
exercise('save_home', 'Возврат к сохранённой точке', 'Запоминает X и Y перед взлётом и возвращается к ним через собственную команду точки.', navigation,
    () => [set('homeX', position('X')), set('homeY', position('Y')), ...flight(goTo(.6, .9, 1), goTo(get('homeX'), get('homeY'), .8), print('Возврат к своим координатам'))],
    ['Возврат к своим координатам'], { lands: true, points: [[.6, .9, 1], [0, 0, .8]] });
exercise('list_route', 'Маршрут из списка', 'Читает пары X и Y из списка, показывает номер участка и остаётся на одной высоте.', local,
    () => [set('segment', 0), ...flight(forEach('pair', [[.3, .7], [.8, .7], [.8, -.3]], [
        goTo(item(get('pair'), 1), item(get('pair'), 2), .75), change('segment', 1), print(join('Участок ', get('segment')))
    ]))],
    ['Участок 1', 'Участок 2', 'Участок 3'], { lands: true, points: [[.3, .7, .75], [.8, .7, .75], [.8, -.3, .75]] });
exercise('lower_limit', 'Проверка нижней высоты', 'Ограничивает слишком низкую команду и летит к точке на безопасной для опыта высоте.', navigation,
    () => [set('z', .1), ifElse([[compare('LT', get('z'), .65), [set('z', .65), print('Высота поднята до минимума')]]]),
        ...flight(goTo(0, .5, get('z')))],
    ['Высота поднята до минимума'], { lands: true, points: [[0, .5, .65]] });
exercise('flight_clock', 'Время перелёта между точками', 'Сохраняет показания часов перед переходом и после прибытия и проверяет, что время увеличилось.', sensing,
    () => flight(goTo(0, 0, .8), set('start', elapsed()), goTo(.9, 0, .8),
        ifElse([[compare('GT', sub(elapsed(), get('start')), .1), [print('Время перелёта измерено')]]])),
    ['Время перелёта измерено'], { lands: true, points: [[0, 0, .8], [.9, 0, .8]] });
exercise('range_pair', 'Два измерения дальномера', 'Запоминает дальность на нижней отметке и проверяет, что после подъёма над ровной площадкой она выросла.', sensing,
    () => flight(goTo(0, 0, .6), set('low', sensors('distance')), goTo(0, 0, 1.4),
        ifElse([[compare('GT', sub(sensors('distance'), get('low')), .35), [print('Дальность выросла')]]])),
    ['Дальность выросла'], { lands: true, modules: ['laser'], points: [[0, 0, .6], [0, 0, 1.4]] });
exercise('range_average', 'Среднее по дальномеру', 'Суммирует четыре замера дальномера в зависании и проверяет среднее относительно порога.', sensing,
    () => flight(goTo(0, 0, .9), set('sum', 0), repeat(4, [change('sum', sensors('distance')), wait(.15)]),
        ifElse([[compare('GT', div(get('sum'), 4), .65), [print('Средняя дальность выше порога')]]])),
    ['Средняя дальность выше порога'], { lands: true, modules: ['laser'], points: [[0, 0, .9]] });
exercise('position_difference', 'Смещение по измеренным координатам', 'Запоминает первый замер X, летит дальше и проверяет положительную разность координат.', sensing,
    () => flight(goTo(-.5, 0, .8), set('firstX', position('X')), goTo(.6, 0, .8),
        ifElse([[compare('GT', sub(position('X'), get('firstX')), .8), [print('Сдвиг больше 0,8 м')]]])),
    ['Сдвиг больше 0,8 м'], { lands: true, points: [[-.5, 0, .8], [.6, 0, .8]] });
exercise('light_landing', 'Цвета фаз полёта', 'Выставляет разные цвета перед запуском, в воздухе и после подтверждённой посадки.', indication,
    () => [colour('красный'), preflight(), takeoff(), colour('зелёный'), wait(.2), land(), colour('синий'), print('Синий после посадки')],
    ['Синий после посадки'], { lands: true, led: ['255,0,0', '0,255,0', '0,0,255'] });
exercise('one_led', 'Отдельный светодиод как знак', 'Сначала зажигает все огни, затем меняет только первый. Остальные светодиоды сохраняют прежний цвет.', indication,
    () => [colour('синий'), wait(.25), ledIndex(0, preset('красный')), print('Первый огонь включён')],
    ['Первый огонь включён'], { led: ['0,0,255', '255,0,0'], extraLed: 'led 1 0,0,255' });
exercise('two_beacons', 'Два сигнала по координате', 'После выхода в положительную и отрицательную области X выбирает разные сигнальные цвета.', indication,
    () => flight(goTo(.7, 0, .8), ifElse([[compare('GT', position('X'), 0), [colour('зелёный')]]]), wait(.25),
        goTo(-.7, 0, .8), ifElse([[compare('LT', position('X'), 0), [colour('красный')]]]), print('Зоны показаны цветом')),
    ['Зоны показаны цветом'], { lands: true, points: [[.7, 0, .8], [-.7, 0, .8]], led: ['0,255,0', '255,0,0'] });
exercise('two_conditions', 'Двойное условие для команды', 'Отправляет дрон к точке лишь при достаточном заряде и допустимой горизонтальной дистанции.', logic,
    () => [set('step', .8), ifElse([[and(compare('GT', battery(), 4), compare('LTE', get('step'), 1)), flight(goTo(get('step'), 0, .85), print('Оба условия выполнены'))]], [print('Взлёт отменён')])],
    ['Оба условия выполнены'], { lands: true, points: [[.8, 0, .85]] });
exercise('separate_thresholds', 'Три зоны измерения', 'Через цепочку «если — иначе если» относит замер дальномера к низкой, средней или высокой зоне.', sensing,
    () => flight(goTo(0, 0, 1), set('r', sensors('distance')), ifElse([[compare('LT', get('r'), .6), [print('Нижняя зона')]],
        [compare('LT', get('r'), 1.4), [print('Средняя зона')]]], [print('Верхняя зона')])),
    ['Средняя зона'], { lands: true, modules: ['laser'], points: [[0, 0, 1]] });
exercise('barometer_ladder', 'Ступени по барометру', 'Сравнивает барометрическую высоту в двух точках. Выберите Blockly → Lua.', navigation,
    () => flight(goTo(0, 0, .8), set('low', sensors('altitude')), goTo(0, 0, 1.7),
        ifElse([[compare('GT', sub(sensors('altitude'), get('low')), .45), [print('Барометр подтвердил подъём')]]])),
    ['Барометр подтвердил подъём'], { lands: true, targets: ['lua'], modules: ['barometer'], points: [[0, 0, .8], [0, 0, 1.7]] });
exercise('vertical_speed', 'Вертикальная скорость при взлёте', 'Периодически замеряет скорость по Z во время подъёма. Выберите Blockly → Lua.', sensing,
    () => [set('movingUp', false),
        ...flight(goTo(0, 0, 1.3)), everyStop('vertical'), ifElse([[compare('EQ', get('movingUp'), true), [print('Подъём зафиксирован')]]])],
    ['Подъём зафиксирован'], { lands: true, targets: ['lua'], points: [[0, 0, 1.3]],
        top: () => [every(.1, 'vertical', [ifElse([[compare('GT', sensors('velocity', 'Z'), .05), [set('movingUp', true)]]])])] });
exercise('acceleration_ground', 'Акселерометр на площадке', 'Проверяет, что датчик по вертикальной оси видит ускорение около g даже без взлёта. Выберите Blockly → Lua.', sensing,
    () => [wait(.2), set('vertical', sensors('accel', 'Z')),
        ifElse([[and(compare('GT', get('vertical'), 8), compare('LT', get('vertical'), 12)), [print('Акселерометр видит g')]]])],
    ['Акселерометр видит g'], { targets: ['lua'] });
exercise('arrival_counter', 'Счётчик подтверждённых точек', 'Считает события прибытия и сравнивает счётчик с числом команд в маршруте. Выберите Blockly → Lua.', logic,
    () => [set('arrivals', 0), ...flight(goTo(.6, 0, .8), goTo(.6, -.6, .8), ifElse([[compare('EQ', get('arrivals'), 2), [print('Приняты два события прибытия')]]]))],
    ['Приняты два события прибытия'], { lands: true, targets: ['lua'], points: [[.6, 0, .8], [.6, -.6, .8]], top: () => [onEvent('POINT_REACHED', [change('arrivals', 1)])] });
exercise('motors_event', 'Сигнал запуска моторов', 'Обработчик события запуска моторов включает свет, а после посадки программа его выключает. Выберите Blockly → Lua.', logic,
    () => [...flight(), colour('выключен'), print('Цикл завершён')], ['Моторы запущены', 'Цикл завершён'],
    { lands: true, targets: ['lua'], led: ['0,255,0', '0,0,0'], top: () => [onEvent('ENGINES_STARTED', [colour('зелёный'), print('Моторы запущены')])] });
exercise('timed_leg', 'Перелёт за заданное время', 'Задаёт плановую длительность три секунды и проверяет по часам, что перелёт действительно занял время. Выберите Blockly → Lua.', local,
    () => flight(goTo(0, 0, .9), set('before', elapsed()), { type: 'pioneer_go_to_time', inputs: { X: .6, Y: .2, Z: .9, TIME: 3 } },
        ifElse([[compare('GT', sub(elapsed(), get('before')), 1), [print('Длительность участка измерена')]]])),
    ['Длительность участка измерена'], { lands: true, targets: ['lua'], points: [[0, 0, .9], [.6, .2, .9]] });
exercise('optical_limit', 'Граница наблюдения пола', 'Сравнивает качество оптики у пола и на высоте 6,4 м. Высоту за пределами оптики контролирует барометр. Выберите Blockly → Lua.', sensing,
    () => flight(goTo(0, 0, .8), set('qualityNear', sensors('optical_quality')), set('height', sensors('altitude')), goTo(0, 0, 6.4),
        ifElse([[and(compare('GT', sub(sensors('altitude'), get('height')), 5),
            and(compare('GT', get('qualityNear'), 0), compare('EQ', sensors('optical_quality'), 0))), [print('Пол вне диапазона оптики')]]])),
    ['Пол вне диапазона оптики'], { lands: true, targets: ['lua'], modules: ['barometer'], points: [[0, 0, .8], [0, 0, 6.4]], seconds: 60,
        requirements: 'Выберите Lua, ровную площадку и потолок не ниже 6,4 м.' });
exercise('gnss_fix', 'Проверка решения ГНСС', 'На «Кудрово» показывает отсутствие координат без модуля и читает широту, долготу и высоту после прибытия. Выберите Blockly → Lua.',
    navigation, () => [
        ifElse([[{ type: 'logic_negate', inputs: { BOOL: sensors('gnss_fix') } }, [print('До маршрута нет решения')]]]),
        ...flight(gpsPoint(599022198, 305012524, 1.3),
            ifElse([[sensors('gnss_fix'), [
                ifElse([[and(compare('GT', sensors('gnss_position', 'LATITUDE'), 59.9),
                    and(compare('GT', sensors('gnss_position', 'LONGITUDE'), 30.5), compare('GT', sensors('gnss_position', 'ALTITUDE'), .9))), [
                    print('ГНСС подтвердил координаты'),
                    print(join('ГНСС: ', sensors('gnss_position', 'LATITUDE'), ', ',
                        sensors('gnss_position', 'LONGITUDE'), ', ', sensors('gnss_position', 'ALTITUDE'), ' м'))
                ]]])
            ]]]))
    ], ['До маршрута нет решения', 'ГНСС подтвердил координаты'],
    { lands: true, targets: ['lua'], modules: ['gnss'], gps: true, requirements: 'Выберите карту Кудрово и Lua. Установите Flight_com_navSystem = 0, BoardPioneer_modules_gnss = 1 и положительную частоту Sensors_rates_gps.' });
