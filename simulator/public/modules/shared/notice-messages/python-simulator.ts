/*
 * Errors raised by the simulator's own Python libraries (pioneer_sdk, pioneer_sdk2, pioneer_rknn) in plain Russian.
 * The libraries already explain themselves, but in technical words; here each message gets a short title and the
 * next step. The texts mirror the `raise` lines of public/modules/python/*-module.ts.
 * No DOM here: covered by tests/python-errors-extra.test.ts.
 */
import { atLine, code, simpleEntry as simple, type DictionaryEntry } from './types.js';

const CAMERAS = 'camera = Camera(camera_type=CameraType.OPT)';

export const PY_SIMULATOR_ENTRIES: DictionaryEntry[] = [
    {
        // checkPythonSdkForDrone (python/browser-runtime.ts): у Мини 2 своя библиотека.
        id: 'py.runtime.sdkForMini2',
        test: /Пионер Мини 2 программируется через pioneer_sdk2/,
        build: (_m, { line }) => ({
            title: 'Мини 2 программируется через pioneer_sdk2',
            message: `${atLine(line)} подключается ${code('pioneer_sdk')} - библиотека Пионера Базового. У Пионера Мини 2 программа работает на его борту через ${code('pioneer_sdk2')}: курс в градусах, цвет 0..1, arm/takeoff/land ждут окончания действия.`,
            example: 'from pioneer_sdk2 import Pioneer\n\npioneer = Pioneer()\npioneer.arm()\npioneer.takeoff()'
        })
    },
    simple('py.runtime.sdk2ForBasic', /pioneer_sdk2 - библиотека Пионера Мини 2/, 'pioneer_sdk2 - только для Мини 2',
        `подключается ${code('pioneer_sdk2')}, а выбран Пионер Базовый. Для него используйте ${code('pioneer_sdk')} или добавьте дрон «Мини 2» на панели «Рой».`,
        { example: 'from pioneer_sdk import Pioneer' }),
    simple('py.runtime.rknnForBasic', /pioneer_rknn - библиотека Пионера Мини 2/, 'pioneer_rknn - только для Мини 2',
        `подключается ${code('pioneer_rknn')} - нейросети на борту Пионера Мини 2, а выбран другой дрон. Добавьте дрон «Пионер Мини 2» на панели «Рой».`,
        { example: 'from pioneer_rknn import Yolo\nfrom pioneer_sdk2 import Pioneer' }),
    simple('py.runtime.sdk2WrongDrone', /Для этого дрона выбран не pioneer_sdk2/, 'Язык дрона не тот',
        'программа написана для pioneer_sdk2, а у выбранного дрона другой язык. Выберите ему язык «Python · SDK2» на панели «Рой» или используйте `pioneer_sdk`.'),
    simple('py.runtime.commandForbidden', /Команда запрещена: её вызов приведет к некорректному поведению в полете/, 'Команда не по порядку',
        'автопилот получил команду, которая не идёт следующей за текущим этапом. Проверьте порядок: `arm()`, затем `takeoff()`, полёт, `land()`.',
        { hint: 'Повторная команда того же этапа тоже запрещена: дождитесь окончания текущего этапа.' }),
    simple('py.runtime.noFrontCamera', /NO SIGNAL: у Пионера Базового с pioneer_sdk2 нет передней камеры/, 'Нет передней камеры',
        `у этого дрона единственная камера смотрит вниз. Создайте камеру с типом ${code('CameraType.OPT')}.`, { example: CAMERAS }),
    simple('py.runtime.frameTimeout', /Не удалось получить кадр в течение/, 'Камера не дала кадр',
        'камера не прислала изображение за отведённое время. Проверьте, что камера создана и запущена (`camera.start()`), и увеличьте ожидание.',
        { example: 'frame = camera.get_cv_frame(timeout=10)' }),
    simple('py.runtime.grabSpeed', /Скорость должна быть в диапазоне от 0 до 100/, 'Скорость захвата вне диапазона',
        'скорость захвата груза должна быть от 0 до 100.'),
    simple('py.runtime.cameraType', /camera_type - CameraType\.MAIN или CameraType\.OPT/, 'Неверный тип камеры',
        `нужен ${code('CameraType.MAIN')} или ${code('CameraType.OPT')}.`, { example: CAMERAS }),
    simple('py.runtime.recordingConfig', /Режим записи не поддерживается камерой/, 'Режим записи не подходит',
        'камера не записывает видео в таком режиме. Допустимые режимы возвращает `get_camera_recording_configs()`.'),
    simple('py.runtime.alreadyRecording', /Запись уже идёт/, 'Запись уже идёт',
        'видео уже записывается. Остановите запись (`stop_recording()`) перед новой.'),
    simple('py.runtime.photoName', /file_name: непустое имя с расширением/, 'Неверное имя файла',
        'имя фото должно быть непустым и заканчиваться на `.jpg`, `.jpeg` или `.png`.', { example: 'camera.take_photo("photo.jpg")' }),
    simple('py.runtime.servoAngle', /Угол сервопривода камеры должен быть в диапазоне/, 'Угол камеры вне диапазона',
        'камера поворачивается от -80 (вниз) до 30 (вверх) градусов.'),
    simple('py.runtime.servoPriority', /priority - ServoPriority\.HIGH, MEDIUM или LOW/, 'Неверный приоритет',
        'приоритет — это `ServoPriority.HIGH`, `MEDIUM` или `LOW`.'),
    simple('py.runtime.parameterValue', /Parameter must be finite|The autopilot rejected the parameter/, 'Параметр не принят',
        'автопилот не принял значение параметра: это должно быть конечное число из допустимого диапазона.'),
    simple('py.runtime.ledColors', /color1 и color2 должны быть кортежами из трёх чисел/, 'Цвет — три числа',
        'цвет задаётся кортежем из трёх чисел (красный, зелёный, синий).', { example: 'pioneer.raspberry_led_custom(color1=(0, 255, 0), color2=(0, 0, 255))' }),
    simple('py.runtime.asciiOnly', /допустимы только ASCII-символы/, 'Нужна латиница',
        'в этом тексте допустимы только латинские буквы, цифры и знаки.'),
    simple('py.runtime.luaControlState', /Argument 'state' must be one of the following values/, 'Неверное состояние',
        "аргумент `state` может быть только `'Start'` или `'Stop'`."),
    simple('py.runtime.modelNameMissing', /Укажите (?:model_name|имя модели)/, 'Не указана модель',
        'нужно имя модели из регистра дрона: `Yolo(model_name="имя")`. Список имён печатает `ModelRegistry().list_model()`.'),
    simple('py.runtime.modelFileMissing', /Файл модели не найден/, 'Файла модели нет',
        'у симулятора нет файловой системы дрона. Загружайте модель по имени из регистра: `model_name=...`.'),
    simple('py.runtime.modelNotInRegistry', /нет в регистре дрона/, 'Такой модели нет',
        'модели с таким именем нет на дроне. Доступные имена перечислены в исходном сообщении.',
        { hint: 'Посмотрите список моделей: `print(ModelRegistry().list_model())`.' }),
    simple('py.runtime.modelArchMismatch', /не подходит для (?:Yolo|PaddleOCR)/, 'Модель другого типа',
        'эта модель не подходит для данного класса. Нужная архитектура названа в исходном сообщении.'),
    simple('py.runtime.modelInputShape', /Вход Yolo(?:Seg|Pose)?:|PaddleOCR\.run получает одно изображение/, 'Неверная форма входа',
        'модель ждёт один массив — кадр формы (1, высота, ширина, 3). Сожмите кадр до размера модели и добавьте измерение пакета.',
        { example: 'batch = np.expand_dims(cv2.resize(frame, (model.img_width, model.img_height)), 0)' }),
    simple('py.runtime.onnxRknnOnly', /Поддерживаются файлы \.onnx и \.rknn/, 'Неверный формат модели',
        'модель должна быть файлом `.onnx` или `.rknn`.')
];
