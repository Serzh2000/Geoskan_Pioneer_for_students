import { compileVisionExercise, visionBootstrap, type VisionExercise } from './vision-shared.js';

/**
 * Глава 22 (уроки 151–154, только Python): cv2 за пределами ArUco на настоящих функциях OpenCV — маска цвета в HSV,
 * контуры и моменты, наведение по цветному пятну и метки AprilTag. Сцена урока кладёт на поле красную площадку
 * в точку (1, 0.6) и метку AprilTag 36h11 с номером 32 в точку (-1, -0.8); дрон зависает над стартом на высоте 3 м.
 */
const RED = `LOW=(0,120,70)     # нижняя граница красного: оттенок, насыщенность, яркость
HIGH=(10,255,255)  # верхняя граница
`;
/** Наибольший контур выбирается циклом: max(..., key=...) с функциями cv2 в симуляторе ненадёжен. */
const FIND_CENTER = `def find_center(frame):
    hsv=cv2.cvtColor(frame,cv2.COLOR_BGR2HSV)
    mask=cv2.inRange(hsv,LOW,HIGH)
    contours,_=cv2.findContours(mask,cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_SIMPLE)
    best=None
    for contour in contours:
        if best is None or cv2.contourArea(contour)>cv2.contourArea(best): best=contour
    if best is None: return None
    m=cv2.moments(best)
    if m["m00"]==0: return None
    return m["m10"]/m["m00"],m["m01"]/m["m00"]
`;

const exercises: VisionExercise[] = [
    {
        number: 151,
        task: 'Получите маску красного цвета и посчитайте, сколько в ней пикселей. Вместо ___ впишите имя функции cv2, которая строит маску по двум границам.',
        observation: 'В журнале «Красных пикселей:» и число в тысячи: красная площадка в кадре.',
        nudge: 'Маска отмечает пиксели, которые лежат между нижней и верхней границей. Как по-английски «в диапазоне»?',
        hint: 'Функция маски принимает кадр HSV, нижнюю и верхнюю границу и возвращает чёрно-белый кадр. Её имя — два английских слова «в диапазоне», слитно, второе с большой буквы.',
        experiment: 'Сузьте оттенок до (0, 3): сколько пикселей останется? А если поднять нижнюю яркость до 200?',
        question: 'Зачем переводить кадр в HSV перед отбором цвета?', right: 'В HSV оттенок отделён от яркости, и тень меньше мешает', wrong: 'Без HSV камера не видит цвет', feedback: 'В BGR тень меняет все три канала сразу, а в HSV в основном яркость V; оттенок H остаётся тем же.',
        code: `${visionBootstrap()}${RED}frame=camera.get_cv_frame()
hsv=cv2.cvtColor(frame,cv2.COLOR_BGR2HSV)
mask=cv2.___(hsv,LOW,HIGH)
print("Красных пикселей:",cv2.countNonZero(mask))`,
        answer: 'inRange'
    },
    {
        number: 152,
        task: 'Найдите центр красного пятна и сравните его с центром кадра. Вместо ___ впишите имя функции cv2, которая возвращает моменты контура.',
        observation: 'В журнале «Кадр:» и «Центр:»; центр пятна правее и выше центра кадра — площадка правее и впереди дрона.',
        nudge: 'Площадь и суммы координат точек контура по-английски называются одним словом из механики. Каким?',
        hint: 'Функция возвращает словарь сумм по контуру: m00 — площадь, m10 и m01 — суммы x и y. Её имя — английское «моменты», во множественном числе, с маленькой буквы.',
        experiment: 'Выведите также площадь m00 и сравните её с числом пикселей маски из прошлого урока.',
        question: 'Как из моментов получить центр контура?', right: 'cx = m10 / m00, cy = m01 / m00', wrong: 'cx = m10 + m00, cy = m01 + m00', feedback: 'm10 и m01 — суммы координат, m00 — число точек (площадь); средняя координата — сумма, делённая на количество.',
        code: `${visionBootstrap()}${RED}frame=camera.get_cv_frame()
h,w=frame.shape[:2]
hsv=cv2.cvtColor(frame,cv2.COLOR_BGR2HSV)
mask=cv2.inRange(hsv,LOW,HIGH)
contours,_=cv2.findContours(mask,cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_SIMPLE)
best=None
for contour in contours:
    if best is None or cv2.contourArea(contour)>cv2.contourArea(best): best=contour
m=cv2.___(best)
cx=m["m10"]/m["m00"]
cy=m["m01"]/m["m00"]
print("Кадр:",w,h)
print("Центр:",round(cx),round(cy))`,
        answer: 'moments'
    },
    {
        number: 153,
        task: 'Наведитесь на красную площадку по камере и сядьте на неё. Вместо ___ впишите оператор поправки по оси Y: прибавить (+=) или вычесть (-=).',
        observation: 'Ошибка в журнале «Шаг …» уменьшается с каждым шагом; дрон садится на красную площадку.',
        nudge: 'Пятно выше центра кадра — значит ey отрицательная. А площадка при этом впереди или позади дрона? Куда должна измениться координата y?',
        hint: 'Ось y кадра направлена вниз, а верх кадра нижней камеры смотрит вперёд, туда же, куда ось Y сцены. Поэтому по y знак поправки обратный ошибке: отрицательная ey (пятно выше) должна увеличивать y.',
        experiment: 'Поставьте коэффициент 0.02 вместо 0.006: сколько шагов понадобится и не проскочит ли дрон цель?',
        question: 'Зачем после каждого шага снимать новый кадр, а не лететь сразу на всю ошибку?', right: 'Коэффициент неточный: новый кадр поправляет остаток ошибки', wrong: 'Камера даёт только один кадр на шаг полёта', feedback: 'Перевод пикселей в метры зависит от высоты и камеры. Короткие шаги с новым измерением сходятся к цели и при неточном коэффициенте.',
        code: `${visionBootstrap()}${RED}${FIND_CENTER}x,y=0.0,0.0
for step in range(8):
    frame=camera.get_cv_frame()
    h,w=frame.shape[:2]
    center=find_center(frame)
    if center is None:
        print("Пятно потеряно")
        break
    ex=center[0]-w/2
    ey=center[1]-h/2
    print("Шаг",step+1,":",round(ex),round(ey))
    if abs(ex)<8 and abs(ey)<8: break
    x+=ex*0.006
    y___ey*0.006
    go(x,y,3)
pioneer.land()
time.sleep(8)`,
        answer: '-='
    },
    {
        number: 154,
        task: 'Распознайте метку AprilTag на поле и выведите её номер. Вместо ___ впишите имя словаря самого распространённого семейства AprilTag.',
        observation: 'В журнале «Метки: [32]».',
        nudge: 'Имена словарей AprilTag начинаются с DICT_APRILTAG_. Какое семейство самое распространённое — с сеткой 36 и наибольшим расстоянием между кодами?',
        hint: 'Семейства AprilTag в cv2.aruco: 16h5, 25h9, 36h10 и 36h11. Число после h — сколько бит минимум отличает один код от другого: чем больше, тем меньше путаницы. Возьмите сетку 36 с наибольшим h.',
        experiment: 'Поменяйте словарь на DICT_6X6_250: найдёт ли детектор эту метку?',
        question: 'Почему детектор с другим словарём не находит эту метку?', right: 'Словарь задаёт, какие коды считать метками, а у семейств они разные', wrong: 'AprilTag видна только с меньшей высоты', feedback: 'Детектор ищет только коды из своего словаря: метку чужого семейства он отбрасывает как неизвестный рисунок.',
        code: `${visionBootstrap()}dictionary=cv2.aruco.getPredefinedDictionary(cv2.aruco.___)
detector=cv2.aruco.ArucoDetector(dictionary)
frame=camera.get_cv_frame()
corners,ids,_=detector.detectMarkers(frame)
print("Метки:",[] if ids is None else [int(value[0]) for value in ids])`,
        answer: 'DICT_APRILTAG_36h11'
    }
];

export function getVisionColorAcademyPractices() {
    return exercises.map(exercise => {
        const lesson = compileVisionExercise(exercise);
        lesson.links = [{ label: 'Камера и cv2', query: 'Camera get_cv_frame cv2' }];   // без имён, которые ученик вписывает сам
        // Распознавание цвета здесь не моделируется, а считается по пикселям кадра настоящими функциями cv2.
        lesson.academy!.teaching.device = lesson.academy!.teaching.device.replace(/ Распознавание здесь моделируется[^]*$/, ' Цвет и контуры здесь считаются по пикселям настоящего кадра камеры теми же функциями, что в OpenCV.');
        return lesson;
    });
}
