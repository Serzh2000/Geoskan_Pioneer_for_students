import { ACADEMY_GPS_OFFSET } from '../academy/gps-lesson.js';
import { flightProgram, type Sdk2Mission } from './sdk2-mission-kit.js';

const NORTH = ACADEMY_GPS_OFFSET.latitude / 1e7;
const EAST = ACADEMY_GPS_OFFSET.longitude / 1e7;
const CLIMB = 5;

export const SDK2_GPS_MISSION: Sdk2Mission = {
    id: 'sdk2-gps-flight',
    group: 'sensors',
    groupTitle: '06. Датчики и телеметрия',
    scene: 'kudrovo',
    title: 'Спутниковая навигация',
    goal: 'Пролететь от стартовой площадки «Кудрово» к метке по спутниковым координатам, прочитать положение и сесть.',
    steps: [
        'В параметрах автопилота выберите GPS (Flight_com_navSystem = 0). Частота Sensors_rates_gps должна быть больше нуля. Примените настройки до проверки.',
        'После взлёта выполните относительный перелёт. Смещение широты 0.000018° ведёт примерно на 2 м к северу, смещение долготы 0.0000179° — примерно на 1 м к востоку, к метке. По высоте команда добавляет 5 м с момента её вызова.',
        'Впишите метод относительного перелёта в первый пропуск. После point_reached() впишите во второй пропуск метод чтения текущих широты, долготы и высоты.',
        'Нажмите «Проверить полёт». Дрон поднимется выше 4 м, долетит до метки, выведет координаты и сядет.'
    ],
    hint: 'Используйте go_to_global_point_relative и get_global_position_gps. Координаты SDK2 передаёт в градусах, высоту — в метрах.',
    outcome: 'Дрон долетел по спутниковому маршруту, прочитал координаты после прилёта и сел у метки.',
    starter: flightProgram({ body: `if not pioneer.___(${NORTH}, ${EAST}, ${CLIMB}, 0):
    raise SystemExit("GPS-команда отклонена")
for _ in range(600):
    if pioneer.point_reached():
        break
    time.sleep(0.1)
else:
    raise SystemExit("Точка не достигнута")
gps = pioneer.___()
if gps is None:
    raise SystemExit("Данные ГНСС недоступны")
print("Координаты ГНСС:", gps)` }),
    answers: ['go_to_global_point_relative', 'get_global_position_gps'],
    waitMs: 120000,
    check: (g) => {
        g.basics(true).armOnce().takeoff(0.1).landing();
        const command = g.events.find((event) => {
            const offsets = event.gps;
            return event.kind === 'gps-waypoint' && event.text === 'relative' && event.target && event.pos
                && offsets && Math.abs(offsets[0] - NORTH) < 1e-8 && Math.abs(offsets[1] - EAST) < 1e-8
                && Math.abs(offsets[2] - CLIMB) < 0.01;
        });
        if (!command?.target || !command.pos || Math.hypot(command.target.x - command.pos.x, command.target.y - command.pos.y) < 1.5) {
            g.fail('Относительный GPS-маршрут не подтверждён', 'Нет принятой команды перелёта к метке со смещением по широте, долготе и высоте.',
                'Выберите GPS и вызовите go_to_global_point_relative с указанными смещениями.');
            return;
        }
        const target = command.target;
        const arrival = g.arrivals.find(({ time, pos }) => time >= command.time && time <= (g.landStart?.time ?? -1)
            && pos.z > 4 && Math.hypot(pos.x - target.x, pos.y - target.y, pos.z - target.z) <= 0.4);
        if (!arrival) {
            g.fail('Дрон не долетел до метки', 'Не подтверждён прилёт к GPS-цели на высоте выше 4 м.', 'Дождитесь point_reached() перед чтением координат и посадкой.');
            return;
        }
        const observed = g.events.find((event) => event.kind === 'gps-position'
            && event.time >= arrival.time && event.time <= (g.landStart?.time ?? -1) && event.gps?.every(Number.isFinite));
        const label = 'Координаты ГНСС:';
        const printedReading = observed?.gps && g.printEvents.some((event) => {
            if (event.time < observed.time || event.time > (g.landStart?.time ?? -1) || !event.text?.startsWith(label)) return false;
            const values = event.text.slice(label.length).trim().match(/^\(([^,]+),([^,]+),([^,]+)\)$/)?.slice(1).map(Number);
            return values?.every((value, index) => Math.abs(value - observed.gps![index]) <= (index === 2 ? 0.01 : 1e-8));
        });
        if (!printedReading) {
            g.fail('Координаты после прилёта не подтверждены', 'После прилёта и до начала посадки нужно прочитать и вывести координаты.',
                'Вызовите get_global_position_gps(), проверьте ответ на None и выведите полученное значение.');
        }
    }
};
