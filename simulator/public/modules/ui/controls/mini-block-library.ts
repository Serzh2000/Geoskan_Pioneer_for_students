import type { ExampleModule } from './example-metadata.js';
import type { ExampleTopic } from './example-topics.js';

type MiniBlockExample = {
    title: string;
    description: string;
    modules: readonly ExampleModule[];
    topic: ExampleTopic;
    requirements?: string;
};

/** Projects shipped in examples-blocks-mini2, indexed by path from the examples API. */
export const miniBlockLibrary: Readonly<Record<string, MiniBlockExample | undefined>> = {
    '08_measurements/01_axes_at_start.xml': { title: "Три локальные оси на старте", description: "Печатает X, Y и Z тремя подписанными строками без запуска двигателей.", modules: [], topic: "Датчики и измерения" },
    '08_measurements/02_elapsed_time.xml': { title: "Как измерить паузу", description: "Запоминает время, ждёт одну секунду и проверяет прошедший интервал.", modules: [], topic: "Датчики и измерения" },
    '08_measurements/03_range_vs_position.xml': { title: "Просвет и локальная высота", description: "На одной высоте печатает отсчёты дальномера и локальной системы для сравнения.", modules: ["laser"], topic: "Навигация и высота" },
    '08_measurements/04_ranger_room.xml': { title: "Свободные направления Ranger", description: "Проверяет четыре боковых направления одним пакетом Ranger и сообщает, свободен ли учебный квадрат.", modules: ["ranger"], topic: "Датчики и измерения" },
    '08_measurements/05_compare_down_sensors.xml': { title: "Два прибора смотрят вниз", description: "Сравнивает нижний канал Ranger и отдельный дальномер во время зависания.", modules: ["ranger", "laser"], topic: "Датчики и измерения" },
    '08_measurements/06_gnss_availability.xml': { title: "Есть ли координаты ГНСС", description: "Проверяет наличие спутниковой позиции и выбирает понятное сообщение без взлёта.", modules: ["gnss"], topic: "Навигация и высота", requirements: "Чтобы увидеть координаты, сначала выполните на том же дроне пример SDK2 «Подъём по ГНСС» на карте Кудрово." },
    '08_measurements/07_commanded_velocity.xml': { title: "Что показывает скорость", description: "Считывает компоненту X при ненулевой команде скорости и после её остановки.", modules: [], topic: "Датчики и измерения" },
    '08_measurements/08_yaw_check.xml': { title: "Сверка заданного курса", description: "Задаёт курс в путевой точке и считывает угол рысканья после прибытия.", modules: [], topic: "Датчики и измерения" },
    '09_routes/01_parameter_rectangle.xml': { title: "Прямоугольник с параметрами", description: "Длины сторон и высота хранятся в переменных, а не дублируются в командах маршрута.", modules: [], topic: "Полёт и маршруты" },
    '09_routes/02_arc_by_angles.xml': { title: "Полукруг по углам", description: "Цикл строит пять точек полукруга с синусом и косинусом вместо ручного списка.", modules: [], topic: "Полёт и маршруты" },
    '09_routes/03_climbing_spiral.xml': { title: "Винтовой подъём", description: "Один цикл меняет угол и высоту, получая подъём по спирали.", modules: [], topic: "Полёт и маршруты" },
    '09_routes/04_survey_rows.xml': { title: "Три полосы обзора", description: "Чередует направления по рядам и проходит поле непрерывной змейкой.", modules: [], topic: "Полёт и маршруты" },
    '09_routes/05_body_frame_course.xml': { title: "Два шага в осях корпуса", description: "Разворачивает дрон и выполняет два одинаковых смещения относительно корпуса при разных курсах.", modules: [], topic: "Полёт и маршруты" },
    '09_routes/06_timed_ascent.xml': { title: "Сравнение времени двух участков", description: "Засекает время короткого и длинного участков и сравнивает два замера.", modules: [], topic: "Полёт и маршруты" },
    '09_routes/07_cross_section.xml': { title: "Вертикальный разрез", description: "Проходит профиль в одной вертикальной плоскости, удерживая X равным нулю.", modules: [], topic: "Полёт и маршруты" },
    '09_routes/08_widening_triangles.xml': { title: "Два вложенных треугольника", description: "Повторяет треугольный маршрут, масштабируя обе координаты по переменной цикла.", modules: [], topic: "Полёт и маршруты" },
    '10_signals/01_sensor_toggle.xml': { title: "Индикация изменения порога", description: "Обновляет световой сигнал лишь тогда, когда дальномер впервые пересекает заданный порог.", modules: ["laser"], topic: "Световая индикация" },
    '10_signals/02_arrival_log.xml': { title: "Опрос подтверждения прибытия", description: "Вместо блокирующего ожидания опрашивает событие прибытия с паузой и печатает подтверждение.", modules: [], topic: "Логика и события" },
    '10_signals/03_flight_branch.xml': { title: "Два пути по показанию", description: "По локальной высоте выбирает дополнительный заход до посадки.", modules: [], topic: "Логика и события" },
    '10_signals/04_led_checklist.xml': { title: "Световая проверка этапов", description: "Первый огонь отмечает взлёт, второй отмечает прибытие, после посадки оба гаснут.", modules: [], topic: "Световая индикация" },
    '10_signals/05_grab_sequence.xml': { title: "Проверка хода захвата", description: "На земле размыкает и смыкает захват с двумя скоростями, затем оставляет его открытым.", modules: ["grab"], topic: "Прикладные задачи" },
    '10_signals/06_collect_maximum.xml': { title: "Максимальный отсчёт за подъём", description: "Выбирает максимум из серии дальномерных отсчётов во время подъёма.", modules: ["laser"], topic: "Датчики и измерения" },
    '11_camera/01_camera_resolution.xml': { title: "Разрешение основной камеры", description: "Считывает один кадр и печатает его ширину и высоту раздельно.", modules: ["camera"], topic: "Камера и зрение" },
    '11_camera/02_dual_camera_compare.xml': { title: "Основная и оптическая камеры", description: "Получает по одному кадру с разных направлений и открывает два окна просмотра.", modules: ["camera"], topic: "Камера и зрение" },
    '11_camera/03_resize_preview.xml': { title: "Уменьшение кадра", description: "Показывает снимок до и после изменения размера до 160 × 90 пикселей.", modules: ["camera"], topic: "Камера и зрение" },
    '11_camera/04_center_crop.xml': { title: "Вырезание участка кадра", description: "Вырезает центральный прямоугольник по двум точкам и показывает результат.", modules: ["camera"], topic: "Камера и зрение" },
    '11_camera/05_aruco_gate.xml': { title: "Ищем маркер перед сигналом", description: "Проверяет видимость метки № 12 на кадре с нижней камеры и сигнализирует о результате.", modules: ["camera"], topic: "Камера и зрение" },
    '11_camera/06_servo_image_pair.xml': { title: "Снимки с разным наклоном", description: "Дважды фотографирует с основной камеры с разными углами сервопривода, затем возвращает камеру.", modules: ["camera", "servo"], topic: "Прикладные задачи" },
};
