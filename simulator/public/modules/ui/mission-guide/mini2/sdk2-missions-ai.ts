import { FLY_TO, flightProgram, groundProgram, type Sdk2Mission } from './sdk2-mission-kit.js';

/**
 * Глава 21 трека «Мини 2 · SDK2»: нейросети на борту, библиотека pioneer_rknn (на дроне 1.10.0, сборник «Pioneer-RKNN»).
 * В симуляторе модель не запускается: детектор отдаёт рамки по объектам сцены в кадре (python/pioneer-rknn-scene.ts),
 * и каждый вызов Yolo.run пишет найденное в журнал запуска. Проверка сверяет ответ ученика с этим журналом.
 * Сцена 'people': ровное поле, перед стартом трое людей, средний поднял руки (academy/scene.ts, MINI2_PEOPLE), позади старта
 * вертолётная площадка с надписями. YoloPose и PaddleOCR тоже пишут найденное в журнал.
 */
const N = { group: 'ai', groupTitle: '21. Нейросети на борту (pioneer_rknn)' };

const AI_HEAD = 'from pioneer_sdk2 import Pioneer, Camera, CameraType\nfrom pioneer_rknn import Yolo\nimport cv2\nimport numpy as np\nimport time\n\npioneer = Pioneer()\n';
const AI_BEFORE = `camera = Camera(CameraType.MAIN)    # передняя камера смотрит вперёд, по носу дрона
model = Yolo(model_name="yolov8n")   # детектор объектов из регистра на дроне
SIZE = 640                           # вход модели 640 x 640
${FLY_TO}`;

/** Последний вызов Yolo.run: что модель нашла в кадре. */
const lastYolo = (events: Array<{ kind: string; dictionary?: string; markers?: Array<{ id: number; score?: number }> }>) =>
    [...events].reverse().find((event) => event.kind === 'detect' && event.dictionary === 'yolo');

export const AI_MISSIONS: Sdk2Mission[] = [
    {
        ...N, id: 'sdk2-ai-models', title: 'Модели на борту',
        goal: 'Узнать, какие нейросети лежат в регистре моделей дрона, и убедиться, что детектор объектов на месте.',
        steps: [
            'Нейросети на Мини 2 работают на нейропроцессоре (NPU) платы. Файлы моделей (.rknn) хранит служба на борту — регистр моделей, `ModelRegistry` из библиотеки `pioneer_rknn`.',
            'Регистр отдаёт список словарей: у каждой модели есть имя (`name`), версия и архитектура. Программе нужны имена.',
            'Вместо `___` впишите метод регистра, который возвращает список моделей. Его имя найдите в справочнике pioneer_rknn (кнопка с книгой).',
            'Нажмите «Проверить полёт»: в журнале имена моделей и строка «Детектор на месте». Дрон не взлетает.'
        ],
        hint: 'Метод состоит из двух английских слов: «список» и «модель», через подчёркивание, с маленькой буквы. Он вызывается без аргументов.',
        outcome: 'Вы знаете, какие модели есть на борту: yolov8n для объектов, -seg для масок, -pose для скелета и модели OCR для надписей.',
        starter: groundProgram({ head: 'from pioneer_sdk2 import Pioneer\nfrom pioneer_rknn import ModelRegistry\nimport time\n\npioneer = Pioneer()\n', body: 'registry = ModelRegistry()\nmodels = registry.___()\nnames = [model["name"] for model in models]\nprint("Модели:", names)\nif "yolov8n" in names:\n    print("Детектор на месте")' }),
        answers: ['list_model'], waitMs: 60000,
        check: (g) => {
            g.basics(false).noArm();
            const line = g.text('Модели:');
            if (line === null) g.fail('Нет строки «Модели:»', 'Список моделей не напечатан.', 'Метод регистра, который возвращает список, — list_model().');
            else if (!line.includes('yolov8n')) g.fail('В списке нет детектора', `Напечатано: ${line}.`, 'Печатайте имена из поля "name" каждой модели.');
            if (g.text('Детектор на месте') === null) g.fail('Детектор не отмечен', 'Нет строки «Детектор на месте».', 'Проверьте условие "yolov8n" in names.');
        }
    },
    {
        ...N, id: 'sdk2-ai-people', title: 'Сколько людей впереди',
        scene: 'people',
        goal: 'Подняться, снять кадр передней камерой, прогнать его через нейросеть и посчитать людей впереди.',
        steps: [
            'Впереди дрона на поле стоят люди. Детектор `Yolo` получает кадр 640×640 и возвращает три массива: рамки, классы и уверенности. Если ничего не нашлось, вместо них `None`.',
            'Класс — номер из набора COCO, на котором обучена модель: там 80 классов (человек, велосипед, машина…). Найдите в справочнике pioneer_rknn, под каким номером идёт человек.',
            'Считаются только уверенные находки: уверенность не ниже 0.5. Вместо `___` впишите номер класса «человек».',
            'Нажмите «Проверить полёт»: «Людей впереди:» и число; оно совпадёт с тем, что модель нашла в кадре.'
        ],
        hint: 'В COCO классы нумеруются с нуля, и человек — самый первый класс списка. Машина — 2, автобус — 5.',
        outcome: 'Дрон сам считает людей в кадре: так строят поиск людей, учёт на площадке и сигнал, когда кто-то вошёл в зону.',
        starter: flightProgram({ head: AI_HEAD, before: `\n${AI_BEFORE}PERSON = ___    # номер класса «человек» в COCO\n`, body: `fly_to(0, 0, 1.5)
time.sleep(1.5)    # корпус успокаивается
frame = camera.get_cv_frame()
result = model.run([np.expand_dims(cv2.resize(frame, (SIZE, SIZE)), 0)])
count = 0
if result is not None and result[0] is not None:
    boxes, classes, scores = result
    for cls, score in zip(classes, scores):
        if int(cls) == PERSON and score >= 0.5:
            count += 1
print("Людей впереди:", count)`, after: 'model.release()    # освободить нейропроцессор' }),
        answers: ['0'], waitMs: 150000,
        check: (g) => {
            g.basics(true).armOnce().takeoff().landing();
            const detection = lastYolo(g.events);
            if (!detection) { g.fail('Нейросеть не запускалась', 'В журнале нет ни одного вызова Yolo.run.', 'Передайте кадр в model.run([...]) после подъёма на 1.5 м.'); return; }
            const people = (detection.markers ?? []).filter((item) => item.id === 0 && (item.score ?? 0) >= .5).length;
            const printed = g.numbers('Людей впереди:')?.[0];
            if (printed === undefined || !Number.isFinite(printed)) g.fail('Нет строки «Людей впереди:»', 'Число людей не напечатано.', 'Оставьте print("Людей впереди:", count).');
            else if (printed !== people) g.fail('Число не совпало с кадром', `Модель уверенно нашла людей: ${people}, а напечатано ${printed}.`, 'Считайте только класс «человек» (в COCO это 0) с уверенностью от 0.5.');
            else if (people < 2) g.fail('Людей в кадре почти нет', `Модель нашла людей: ${people}. Впереди стоят трое.`, 'Снимайте передней камерой на высоте 1.5 м, носом вперёд (курс 0).');
        }
    }
];

const POSE_HEAD = 'from pioneer_sdk2 import Pioneer, Camera, CameraType\nfrom pioneer_rknn import YoloPose\nimport cv2\nimport numpy as np\nimport time\n\npioneer = Pioneer()\n';
const OCR_HEAD = 'from pioneer_sdk2 import Pioneer, Camera, CameraType\nfrom pioneer_rknn import PaddleOCR\nimport time\n\npioneer = Pioneer()\n';

const lastOf = (events: Array<{ kind: string; dictionary?: string }>, dictionary: string) =>
    [...events].reverse().find((event) => event.kind === 'detect' && event.dictionary === dictionary);

AI_MISSIONS.push(
    {
        ...N, id: 'sdk2-ai-hands', title: 'Кто поднял руки',
        scene: 'people',
        goal: 'Найти скелеты людей нейросетью YoloPose и посчитать, сколько человек подняли обе руки; если такие есть — зажечь зелёный.',
        steps: [
            '`YoloPose` находит людей и для каждого возвращает 17 точек скелета в порядке COCO: нос, глаза, уши, плечи (5, 6), локти (7, 8), запястья (9, 10), бёдра, колени, щиколотки. У точки три числа: x, y и уверенность.',
            'Ось y кадра направлена вниз. Подумайте, как по координатам y запястья и плеча понять, что рука поднята.',
            'Вместо `___` впишите знак сравнения для левой руки; правая в заготовке сравнивается так же.',
            'Нажмите «Проверить полёт»: «Руки подняты:» и число; если оно больше нуля — светодиоды зелёные.'
        ],
        hint: 'Чем выше точка на кадре, тем меньше её y. Поднятая кисть выше плеча, значит y запястья меньше y плеча.',
        outcome: 'Дрон понимает жест: так человек может подать сигнал дрону без пульта — например, «я здесь» при поиске.',
        starter: flightProgram({ head: POSE_HEAD, before: `
camera = Camera(CameraType.MAIN)
model = YoloPose(model_name="yolov8n-pose")
SIZE = 640
L_SHOULDER, R_SHOULDER, L_WRIST, R_WRIST = 5, 6, 9, 10
${FLY_TO}
def hands_up(person):
    k = person.keypoint
    left = k[L_WRIST][1] ___ k[L_SHOULDER][1]
    right = k[R_WRIST][1] < k[R_SHOULDER][1]
    return left and right
`, body: `fly_to(0, 0, 1.5)
time.sleep(1.5)
frame = camera.get_cv_frame()
people = model.run([np.expand_dims(cv2.resize(frame, (SIZE, SIZE)), 0)]) or []
count = 0
for person in people:
    if person.score > 0.5 and hands_up(person):
        count += 1
print("Руки подняты:", count)
if count > 0:
    pioneer.led_control(r=0, g=255, b=0)
    time.sleep(1)`, after: 'model.release()' }),
        answers: ['<'], waitMs: 150000,
        check: (g) => {
            g.basics(true).armOnce().takeoff().landing();
            const detection = lastOf(g.events, 'yolo-pose') as { markers?: Array<{ id: number; score?: number }> } | undefined;
            if (!detection) { g.fail('Нейросеть не запускалась', 'В журнале нет ни одного вызова YoloPose.run.', 'Передайте кадр в model.run([...]) после подъёма на 1.5 м.'); return; }
            const expected = (detection.markers ?? []).filter((item) => item.id === 1 && (item.score ?? 0) > .5).length;
            const printed = g.numbers('Руки подняты:')?.[0];
            if (printed === undefined || !Number.isFinite(printed)) g.fail('Нет строки «Руки подняты:»', 'Число не напечатано.', 'Оставьте print("Руки подняты:", count).');
            else if (printed !== expected) g.fail('Число не совпало с кадром', `По скелетам руки подняты у ${expected}, напечатано ${printed}.`, 'Поднятая кисть выше плеча, а ось y кадра идёт вниз: y запястья меньше y плеча.');
            else if (expected === 0) g.fail('Жест не найден', 'Ни у кого в кадре нет поднятых рук, а впереди один человек поднял обе.', 'Снимайте передней камерой на 1.5 м, носом вперёд.');
            if (expected > 0 && !g.ledSequence(0).includes('green')) g.fail('Нет зелёного сигнала', 'Жест найден, а светодиоды не загорелись зелёным.', 'pioneer.led_control(r=0, g=255, b=0), если count > 0.');
        }
    },
    {
        ...N, id: 'sdk2-ai-ocr', title: 'Прочитать надпись',
        scene: 'people',
        goal: 'Долететь до площадки позади старта, прочитать нейросетью надписи на ней и найти слово «ПОСАДКА».',
        steps: [
            'Позади старта, в точке (0; −2.5), лежит вертолётная площадка: крупная «H» в центре и мелкая подпись у края, около (0; −3.15). Мелкий текст читается только вблизи, поэтому дрон зависает над подписью на высоте 0.7 м и снимает нижней камерой (`CameraType.OPT`).',
            '`PaddleOCR` — две модели: одна находит строки текста, другая читает буквы. `ocr.run(кадр)` возвращает рамки строк и для каждой — список вариантов (текст, уверенность); без текста — `(None, None)`.',
            'Вместо `___` впишите номер самого вероятного варианта в списке: варианты отсортированы по уверенности.',
            'Нажмите «Проверить полёт»: «Надписи:» со словами с площадки и «Площадка найдена».'
        ],
        hint: 'Списки в Python нумеруются с нуля; самый вероятный вариант идёт первым.',
        outcome: 'Дрон читает надписи: так находят нужную площадку, номер дома или табличку без меток.',
        starter: flightProgram({ head: OCR_HEAD, before: `
camera = Camera(CameraType.OPT)
ocr = PaddleOCR(det_model_name="PP-OCRv5_mobile_det", rec_model_name="eslav_PP-OCRv5_mobile_rec")
${FLY_TO}`, body: `fly_to(0, -3.15, 0.7)
time.sleep(1.5)
frame = camera.get_cv_frame()
boxes, results = ocr.run(frame)
words = []
for variants in results or []:
    text, score = variants[___]
    if score > 0.6:
        words.append(text)
print("Надписи:", " | ".join(words))
if "ПОСАДКА" in words:
    print("Площадка найдена")` }),
        answers: ['0'], waitMs: 150000,
        check: (g) => {
            g.basics(true).armOnce().takeoff().landing();
            const detection = lastOf(g.events, 'ocr') as { text?: string } | undefined;
            if (!detection) { g.fail('Нейросеть не запускалась', 'В журнале нет ни одного вызова PaddleOCR.run.', 'Передайте кадр нижней камеры в ocr.run над площадкой.'); return; }
            const seen = (detection.text ?? '').split('\n').filter(Boolean);
            const line = g.text('Надписи:');
            if (!seen.includes('ПОСАДКА')) g.fail('Площадки не видно', `Нейросеть прочитала: ${seen.join(', ') || 'ничего'}.`, 'Зависните на 0.7 м над подписью площадки (0; −3.15) и снимайте нижней камерой (CameraType.OPT): мелкий текст читается только вблизи.');
            else if (line === null || !line.includes('ПОСАДКА')) g.fail('Надпись не напечатана', `Нейросеть прочитала «ПОСАДКА», а в журнале: ${line ?? 'ничего'}.`, 'Берите первый, самый вероятный вариант: variants[0].');
            else if (g.text('Площадка найдена') === null) g.fail('Площадка не отмечена', 'Нет строки «Площадка найдена».', 'Проверьте условие "ПОСАДКА" in words.');
        }
    }
);

/** Все вызовы Yolo.run по порядку: сколько людей с уверенностью от 0.5 нашлось в каждом кадре. */
const peoplePerCall = (events: Array<{ kind: string; dictionary?: string; markers?: Array<{ id: number; score?: number }> }>) =>
    events.filter((event) => event.kind === 'detect' && event.dictionary === 'yolo')
        .map((event) => (event.markers ?? []).filter((item) => item.id === 0 && (item.score ?? 0) >= .5).length);

AI_MISSIONS.push({
    ...N, id: 'sdk2-ai-search', title: 'Поиск по сторонам',
    scene: 'people',
    goal: 'Осмотреться: повернуться на месте на четыре стороны, в каждой посчитать людей нейросетью и найти сторону, где их больше всего.',
    steps: [
        'Передняя камера видит только то, что перед носом. Чтобы осмотреться, дрон поворачивается на месте: курс 0, 90, 180 и 270 градусов, в каждом — кадр и подсчёт людей.',
        'Число людей для каждого курса программа складывает в словарь `counts`: ключ — курс, значение — число людей.',
        'Лучший курс ищется циклом по словарю: первый курс становится лучшим сразу (best ещё None), а дальше — тот, где людей больше, чем на лучшем пока. Вместо `___` впишите, что запомнить в `best`.',
        'Нажмите «Проверить полёт»: четыре строки «Курс …» и «Больше всего людей: …» — курс, где нейросеть нашла больше всего людей.'
    ],
    hint: 'В best хранится курс, а не число людей. В цикле `for yaw in counts` текущий курс — переменная цикла.',
    outcome: 'Дрон сам осматривается и выбирает направление: так начинается поиск людей на местности, когда неизвестно, куда смотреть.',
    starter: flightProgram({ head: AI_HEAD, before: `\n${AI_BEFORE}`, body: `counts = {}
for yaw in (0, 90, 180, 270):
    fly_to(0, 0, 1.5, yaw=yaw)
    time.sleep(1.5)
    frame = camera.get_cv_frame()
    result = model.run([np.expand_dims(cv2.resize(frame, (SIZE, SIZE)), 0)])
    n = 0
    if result is not None and result[0] is not None:
        boxes, classes, scores = result
        for cls, score in zip(classes, scores):
            if int(cls) == 0 and score >= 0.5:
                n += 1
    counts[yaw] = n
    print("Курс", yaw, ":", n)
best = None
for yaw in counts:
    if best is None or counts[yaw] > counts[best]:
        best = ___
print("Больше всего людей:", best)
fly_to(0, 0, 1.5, yaw=best)`, after: 'model.release()' }),
    answers: ['yaw'], waitMs: 240000,
    check: (g) => {
        g.basics(true).armOnce().takeoff().landing();
        const counts = peoplePerCall(g.events);
        if (counts.length < 4) { g.fail('Осмотр неполный', `Нейросеть запускалась ${counts.length} раз, а сторон четыре.`, 'Снимайте и считайте людей на каждом курсе: 0, 90, 180, 270.'); return; }
        const yaws = [0, 90, 180, 270];
        const last = counts.slice(-4);
        const printed = yaws.map((yaw) => g.numbers(`Курс ${yaw} :`)?.[0]);
        if (printed.some((value, i) => value !== last[i])) g.fail('Подсчёт не совпал с кадрами', `Нейросеть нашла по курсам: ${last.join(', ')}; напечатано: ${printed.map((v) => v ?? '—').join(', ')}.`, 'Считайте только людей (класс 0) с уверенностью от 0.5.');
        const expected = yaws[last.indexOf(Math.max(...last))];
        const best = g.numbers('Больше всего людей:')?.[0];
        if (best === undefined) g.fail('Нет строки «Больше всего людей:»', 'Лучший курс не напечатан.', 'Оставьте print("Больше всего людей:", best).');
        else if (best !== expected) g.fail('Выбран не тот курс', `Больше всего людей на курсе ${expected}, а выбран ${best}.`, 'В best запоминайте курс из цикла (yaw), а не число людей.');
    }
});
