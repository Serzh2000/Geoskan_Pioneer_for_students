/**
 * Глава 22 (уроки 151–154): цвет и AprilTag. Кадр в харнессе рисуется numpy той же проекцией, что и метки:
 * красная площадка в (1, 0.6), AprilTag 36h11 №32 в (-1, -0.8). Эталон проходит, заготовка и типичные ошибки — нет.
 */
import { getVisionColorAcademyPractices } from '../public/modules/ui/mission-guide/academy/practices/vision-color.js';
import { gradeVisionColorAcademy } from '../public/modules/ui/mission-guide/academy/evaluation/vision-color.js';
import { executeAcademyPython } from './academy-runtime-harness.js';

const lessons = getVisionColorAcademyPractices();
const run = (number: number, code: string) => {
    const outcome = executeAcademyPython(code, { vision: number });
    return { outcome, evaluation: gradeVisionColorAcademy(number, outcome.samples, outcome.events) };
};
const errors = (evaluation: { diagnostics: Array<{ kind: string; title: string }> }) => evaluation.diagnostics.filter(item => item.kind === 'error').map(item => item.title);

test('глава 22 — уроки 151–154, только Python', () => {
    expect(lessons.map(lesson => lesson.academy!.number)).toEqual([151, 152, 153, 154]);
});

describe.each([151, 152, 153, 154])('урок %i', number => {
    const lesson = lessons.find(item => item.academy!.number === number)!;
    test('эталонное решение проходит проверку', () => {
        const { outcome, evaluation } = run(number, lesson.solutionCode);
        expect({ error: outcome.error, errors: errors(evaluation) }).toEqual({ error: null, errors: [] });
        expect(evaluation.solved).toBe(true);
    }, 30000);
    test('заготовка с пропуском не засчитывается', () => {
        expect(lesson.starterCode).toContain('___');
        expect(run(number, lesson.starterCode).evaluation.solved).toBe(false);
    }, 30000);
});

const mistakes: Array<[number, string, string]> = [
    [151, 'cv2.inRange(hsv,LOW,HIGH)', 'cv2.inRange(hsv,(100,120,70),(110,255,255))'],
    [152, 'cx=m["m10"]/m["m00"]', 'cx=m["m01"]/m["m00"]'],
    [153, 'y-=ey*0.006', 'y+=ey*0.006'],
    [154, 'DICT_APRILTAG_36h11', 'DICT_6X6_250']
];
test.each(mistakes)('ошибка в уроке %i («%s» → «%s») не засчитывается', (number, from, to) => {
    const lesson = lessons.find(item => item.academy!.number === number)!;
    expect(lesson.solutionCode).toContain(from);
    const { evaluation } = run(number, lesson.solutionCode.replace(from, to));
    expect({ number, solved: evaluation.solved, hasMessage: evaluation.diagnostics.every(item => item.title && item.reason && item.fix) }).toEqual({ number, solved: false, hasMessage: true });
}, 30000);
