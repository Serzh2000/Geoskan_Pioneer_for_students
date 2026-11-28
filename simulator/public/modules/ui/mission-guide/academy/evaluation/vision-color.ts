import type { LearningEvent } from '../../../../core/learning-journal.js';
import type { GuideDiagnostic, GuideEvaluation } from '../../types.js';
import type { DroneSample } from '../../evaluation/text/trace.js';

/** Где лежат цели главы 22 (scene.ts): красная площадка и метка AprilTag 36h11 №32. */
export const COLOR_PAD = { x: 1, y: .6, radius: .4 } as const;
export const APRILTAG_32 = { x: -1, y: -.8 } as const;

/**
 * Глава 22 (уроки 151–154): цвет и AprilTag. Проверяются строки журнала и положение дрона; числа сверяются с тем,
 * что даёт сцена: площадка правее и впереди старта, поэтому её пятно правее и выше центра кадра нижней камеры.
 */
export function gradeVisionColorAcademy(number: number, samples: DroneSample[], events: LearningEvent[]): GuideEvaluation {
    const diagnostics: GuideDiagnostic[] = [];
    const fail = (title: string, reason: string, fix: string) => diagnostics.push({ kind: 'error', title, reason, fix });
    const last = samples[samples.length - 1]?.snapshot;
    const lines = events.filter(event => event.kind === 'print').map(event => (event.text ?? '').trim());
    const numbers = (label: string): number[] | null => {
        const line = lines.find(item => item.startsWith(label));
        return line === undefined ? null : line.slice(label.length).trim().split(/\s+/).map(Number);
    };

    if (!last) fail('Нет наблюдений', 'Состояние аппарата недоступно.', 'Дождитесь загрузки сцены.');
    if (samples.some(sample => /ОШИБКА|CRASHED|DISARMED_FALL/.test(sample.snapshot.status || ''))) fail('Есть ошибка запуска', 'Программа завершилась с ошибкой.', 'Исправьте первую ошибку (чаще всего это опечатка в имени функции) и повторите запуск.');
    if (!lines.includes('Опыт завершён')) fail('Программа не дошла до конца', 'В журнале нет строки «Опыт завершён».', 'Устраните ошибку выше, если она есть: строка «Опыт завершён» печатается в самом конце.');

    if (number === 151) {
        const count = numbers('Красных пикселей:')?.[0];
        if (count === undefined || !Number.isFinite(count)) fail('Нет строки «Красных пикселей:»', 'Маска не посчитана.', 'Оставьте print с cv2.countNonZero(mask).');
        else if (count < 300) fail('Красного почти нет', `В маске ${count} пикселей, а площадка занимает тысячи.`, 'Маску строит функция, которая отбирает пиксели между двумя границами HSV; границы из заготовки не меняйте.');
        else if (count > 640 * 480 * .4) fail('В маску попало почти всё', `В маске ${count} пикселей: отобрался не только красный.`, 'Проверьте границы: оттенок красного — от 0 до 10.');
    } else if (number === 152) {
        const size = numbers('Кадр:'), center = numbers('Центр:');
        if (!size || size.length !== 2 || !center || center.length !== 2 || ![...size, ...center].every(Number.isFinite)) fail('Нет строк «Кадр:» и «Центр:»', 'Центр пятна не найден.', 'Моменты контура возвращает функция cv2 с английским названием «моменты»; центр — m10/m00 и m01/m00.');
        else {
            const [w, h] = size, [cx, cy] = center;
            if (cx < w / 2 + w * .05) fail('Центр не правее середины', `Центр x = ${cx}, середина кадра ${w / 2}: площадка правее дрона, её пятно правее середины.`, 'cx = m10 / m00.');
            if (cy > h / 2 - h * .03) fail('Центр не выше середины', `Центр y = ${cy}, середина кадра ${h / 2}: площадка впереди дрона, а верх кадра нижней камеры смотрит вперёд.`, 'cy = m01 / m00.');
        }
    } else if (number === 153) {
        const steps = lines.filter(item => /^Шаг \d+ :/.test(item));
        if (!steps.length) fail('Наведение не началось', 'В журнале нет строк «Шаг …».', 'Устраните ошибку выше; пропуск ___ — оператор += или -=.');
        if (lines.includes('Пятно потеряно')) fail('Пятно ушло из кадра', 'Дрон улетел от площадки, и камера её больше не видит.', 'Поправка по y идёт в обратную сторону: ось y кадра смотрит вниз, а ось Y сцены — вперёд.');
        if (last) {
            const miss = Math.hypot(last.pos.x - COLOR_PAD.x, last.pos.y - COLOR_PAD.y);
            if (miss > .3) fail('Посадка мимо площадки', `Дрон в (${last.pos.x.toFixed(2)}, ${last.pos.y.toFixed(2)}), до центра площадки ${miss.toFixed(2)} м.`, 'Наводитесь, пока ошибка не станет меньше 8 пикселей, и только потом садитесь.');
            else if (last.pos.z > .3) fail('Дрон не сел', `Высота ${last.pos.z.toFixed(2)} м.`, 'Оставьте pioneer.land() после наведения.');
        }
    } else if (number === 154) {
        const line = lines.find(item => item.startsWith('Метки:')) ?? '';
        const ids = (line.match(/\d+/g) ?? []).map(Number);
        if (!line) fail('Нет строки «Метки:»', 'Детектор не запускался.', 'Оставьте print с номерами найденных меток.');
        else if (!ids.includes(32)) fail('Метка 32 не найдена', `Найдено: ${ids.length ? ids.join(', ') : 'ничего'}. Метка на поле — AprilTag, а словарь детектора должен быть того же семейства.`, 'Имя словаря начинается с DICT_APRILTAG_; возьмите семейство с сеткой 36 и наибольшим числом после h.');
    } else {
        fail('Неизвестный урок', 'Номер не относится к главе 22.', 'Выберите урок про цвет и AprilTag.');
    }
    return {
        solved: diagnostics.length === 0, complete: Boolean(last),
        diagnostics: diagnostics.length ? diagnostics : [{ kind: 'success', title: 'Цель найдена', reason: 'Результат посчитан по кадру камеры в сцене.', fix: 'Сравните результат с прогнозом и объясните, что изменится при другом цвете или высоте.' }]
    };
}
