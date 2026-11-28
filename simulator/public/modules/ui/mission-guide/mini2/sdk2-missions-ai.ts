import { FLY_TO, flightProgram, groundProgram, type Sdk2Mission } from './sdk2-mission-kit.js';

/**
 * Глава 21 трека «Мини 2 · SDK2»: нейросети на борту, библиотека pioneer_rknn (на дроне 1.10.0, сборник «Pioneer-RKNN»).
 * В симуляторе модель не запускается: детектор отдаёт рамки по объектам сцены в кадре (python/pioneer-rknn-scene.ts),
 * и каждый вызов Yolo.run пишет найденное в журнал запуска. Проверка сверяет ответ ученика с этим журналом.
 * Сцена 'people': ровное поле, перед стартом трое людей (academy/scene.ts, MINI2_PEOPLE).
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
