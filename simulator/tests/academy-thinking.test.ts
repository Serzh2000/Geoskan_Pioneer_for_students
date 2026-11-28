/**
 * Уроки Академии должны заставлять думать: у каждого урока с кодом две ступени подсказки (наводящий вопрос, затем
 * объяснение) и вопрос-прогноз, а задание, шаги и наводящий вопрос не называют готовый ответ. Ответом считается
 * пропущенное в заготовке имя (метод, ключ, константа): числа и короткие слова здесь не проверяются, они часто — само условие.
 */
import { buildAcademyQuests } from '../public/modules/learning/quests.js';

const languages = ['lua', 'python'] as const;
/** Намеренные исключения: ученик выбирает ответ из перечисленных вариантов, это и есть задача урока. */
const CHOOSE_FROM_LIST = new Set(['python academy-110']);
const quests = languages.flatMap((language) => buildAcademyQuests(language).map((quest) => ({ language, quest })));

/** Что ученик вписывает вместо ___: участок эталона, которого нет в заготовке. */
function missingFragment(starter: string, solution: string): string {
    const parts = starter.split('___');
    if (parts.length < 2) return '';
    const [before, after] = [parts[0], parts[1]];
    if (!solution.startsWith(before)) return '';
    const rest = solution.slice(before.length);
    const end = after ? rest.indexOf(after.slice(0, Math.min(after.length, 12))) : rest.length;
    return end > 0 ? rest.slice(0, end) : '';
}

describe('уроки Академии заставляют думать', () => {
    test('у каждого урока с кодом две ступени подсказки и вопрос с вариантами', () => {
        const missing = quests.filter(({ quest }) => quest.lesson?.academy?.mode === 'code')
            .filter(({ quest }) => (quest.lesson!.academy!.hints?.length ?? 0) < 2 || (quest.lesson!.academy!.teaching?.choices?.length ?? 0) < 2)
            .map(({ language, quest }) => `${language} ${quest.id}`);
        expect(missing).toEqual([]);
    });

    test('задание, шаги и наводящий вопрос не называют пропущенное имя', () => {
        const leaks: string[] = [];
        for (const { language, quest } of quests) {
            const lesson = quest.lesson;
            if (!lesson?.starterCode || !lesson.solutionCode) continue;
            const answer = missingFragment(lesson.starterCode, lesson.solutionCode).trim();
            if (!/^[A-Za-z_][A-Za-z0-9_.]{3,}$/.test(answer)) continue;   // только имена: числа и короткие слова — часть условия
            if (lesson.starterCode.split('___').join(' ').includes(answer)) continue;
            if (CHOOSE_FROM_LIST.has(`${language} ${quest.id}`)) continue;   // имя уже видно в заготовке: найти его там — и есть задача
            // Описание урока (teaching.device) ученик читает первым: ответа не должно быть и там.
            const visible = [lesson.goal, ...(quest.steps ?? []), lesson.academy?.hints?.[0] ?? '', lesson.academy?.teaching?.device ?? ''].join('\n');
            if (new RegExp(`(^|[^A-Za-z0-9_])${answer.replace(/[.]/g, '\\.')}([^A-Za-z0-9_]|$)`).test(visible)) leaks.push(`${language} ${quest.id}: ${answer}`);
        }
        expect(leaks).toEqual([]);
    });
});
