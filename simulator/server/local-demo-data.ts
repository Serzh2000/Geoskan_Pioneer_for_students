import { randomInt } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { AccountStore, MAIN_ORG_ID, MAIN_ORG_NAME } from './accounts.js';
import { AttemptLog, type Attempt } from './attempts.js';
import { ADMINISTRATOR_CONTACT } from './messages.js';

const PASSWORD = 'Pioneer-demo-2026';
const DAY = 86_400_000;
const STUDENT_COUNT = 20;
const STUDENT_NAMES = [
    'Алина Волкова', 'Артём Новиков', 'Вера Ким', 'Глеб Егоров',
    'Дарья Морозова', 'Денис Сафин', 'Ева Лебедева', 'Илья Романов',
    'Кира Соколова', 'Лев Фомин', 'Майя Орлова', 'Максим Попов',
    'Надежда Кузнецова', 'Никита Беляев', 'Полина Тихонова', 'Роман Громов',
    'София Миронова', 'Тимур Юсупов', 'Ульяна Ли', 'Яна Павлова',
    'Анна Демина', 'Борис Ковалёв', 'Валерия Сидорова', 'Григорий Серов',
    'Инна Котова', 'Константин Жуков', 'Оксана Савельева', 'Семён Макаров'
];

const SIGNALS = [
    { number: '010', issue: 'Нужен чистый красный', correct: [0, 1, 0, 0], wrong: [0, 1, 1, 0] },
    { number: '011', issue: 'Проверьте номер светодиода', correct: [1, 1, 0, 0], wrong: [0, 1, 0, 0] },
    { number: '015', issue: 'Нужен зелёный свет', correct: [0, 0, 1, 0], wrong: [0, 1, 0, 0], report: '\nprint("Зелёный включён")' }
];

function signalMissions(track: 'lua' | 'python') {
    return SIGNALS.map(({ number, issue, correct, wrong, report = '' }) => {
        const code = ([led, ...rgb]: number[]) => track === 'lua'
            ? `local leds = Ledbar.new(29)\nleds:set(${[led, ...rgb].join(', ')})${report}\n\nfunction callback(event)\nend\n`
            : `from pioneer_sdk import Pioneer\n\npioneer = Pioneer(simulator=True)\npioneer.led_control(${[led, ...rgb.map((value) => value * 255)].join(', ')})${report}\n`;
        return { id: `academy-${number}`, issue, failed: code(wrong), solution: code(correct) };
    });
}

const sdk2Program = (lines: string[]) =>
    ['from pioneer_sdk2 import Pioneer', 'import time', '', 'pioneer = Pioneer()', 'try:',
        ...lines.map((line) => `    ${line}`), 'finally:', '    pioneer.close_connection()', 'print("Опыт завершён")', ''].join('\n');
const sdk2Connect = sdk2Program([
    'voltage, _ = pioneer.get_battery_status()',
    'print("Напряжение:", voltage)',
    'print("Позиция:", *pioneer.get_local_position_lps())',
    'print("Состояние:", pioneer.get_fly_state().name)'
]);
const sdk2Clock = sdk2Program([
    'start = pioneer.time()', 'time.sleep(2)', 'end = pioneer.time()',
    'print("Прошло:", round(end - start, 1))', 'print("Время полёта:", pioneer.flight_time())'
]);
const SDK2_MISSIONS = [
    { id: 'sdk2-connect', issue: 'Нет строки «Позиция:»', failed: sdk2Connect.replace('Позиция:', 'Координаты:'), solution: sdk2Connect },
    { id: 'sdk2-clock', issue: 'Проверьте разницу между показаниями часов', failed: sdk2Clock.replace('end - start', 'start - end'), solution: sdk2Clock }
];
const MISSIONS = { lua: signalMissions('lua'), python: signalMissions('python'), sdk2: SDK2_MISSIONS };

/** Заполняет только изолированное хранилище локального деморежима. */
export async function seedLocalDemo(store: AccountStore, attempts: AttemptLog): Promise<void> {
    if (!store.hasAdmin()) await seedDemoClass(store, attempts);
    if (!store.findByLogin(ADMINISTRATOR_CONTACT.login)) {
        await store.createUser('admin', ADMINISTRATOR_CONTACT.name, ADMINISTRATOR_CONTACT.login, PASSWORD, { consented: true });
    }
}

async function seedDemoClass(store: AccountStore, attempts: AttemptLog): Promise<void> {
    const teacher = store.findByLogin('demo.teacher') ?? (await store.createTeacherWithOrg(
        'Марина Лаврова', 'demo.teacher', PASSWORD, 'Кружок «Орбита»', true
    )).user;
    const main = store.findOrg(MAIN_ORG_ID)!;
    if (main.name === MAIN_ORG_NAME) await store.renameOrg(main, 'Школа «Горизонт»');

    const groups = [];
    for (const [orgId, name] of [
        [teacher.orgId, '7А · Начальная группа'],
        [teacher.orgId, '8Б · Лётная практика'],
        [main.id, '8А · Основы SDK']
    ]) {
        groups.push(store.classesOf(orgId).find((group) => group.name === name) ?? await store.createClass(orgId, name));
    }

    const usedNames = new Set(store.studentsOf().map((student) => student.fullName));
    const availableNames = STUDENT_NAMES.filter((name) => !usedNames.has(name));
    for (let index = 0; index < STUDENT_COUNT; index++) {
        const login = `demo.student${String(index + 1).padStart(2, '0')}`;
        const group = index < 7 ? groups[0] : index < 13 ? groups[1] : groups[2];
        let student = store.findByLogin(login);
        if (!student) {
            const [fullName] = availableNames.splice(randomInt(availableNames.length), 1);
            student = await store.createUser('student', fullName, login, PASSWORD, {
                orgId: group.orgId, classId: index % 5 === 4 ? null : group.id, consented: true
            });
        }

        if (index % 6 === 4) continue; // Аккаунты без посещений, проверок и зачётов.
        const { id: userId, fullName: name, createdAt } = student;
        const activity = createdAt - (index % 9 + 1) * DAY;
        const track = index % 5 === 3 ? 'sdk2' : index % 5 === 2 ? 'python' : 'lua';
        const missions = MISSIONS[track];
        const solvedCount = index % missions.length;
        const attemptKey = ({ track, questId, at }: Attempt) => `${track}/${questId}/${at}`;
        const existing = new Set(attempts.forUser(userId).map(attemptKey));
        // Дата создания аккаунта даёт те же отметки времени после прерванного заполнения.
        const addAttempt = async (attempt: Attempt) => {
            const key = attemptKey(attempt);
            if (existing.has(key)) return;
            await attempts.add(attempt);
            existing.add(key);
        };
        for (const [number, mission] of missions.slice(0, solvedCount + 1).entries()) {
            const solved = number < solvedCount;
            const failures = solved ? (index + number) % 2 : index % 3 === 1 ? 4 : 1;
            const teacherCredit = solved && (index + number) % 6 === 0;
            const lastAt = activity - (solvedCount - number) * DAY;

            for (let attempt = 0; attempt < failures; attempt++) {
                await addAttempt({
                    at: lastAt - (failures - attempt) * 900_000, userId, name,
                    track, questId: mission.id, solved: false, titles: [mission.issue],
                    code: mission.failed, help: attempt ? 'hint' : 'none', origin: 'own'
                });
            }
            if (solved) {
                if (!teacherCredit) {
                    await addAttempt({
                        at: lastAt, userId, name, track, questId: mission.id,
                        solved: true, titles: [], code: mission.solution, help: failures ? 'hint' : 'none', origin: 'own'
                    });
                }
                student.progress[track][mission.id] ??= teacherCredit
                    ? { at: lastAt, by: 'teacher', note: 'Зачтено на занятии после разбора журнала полёта.' }
                    : { at: lastAt, by: 'student' };
            }
        }
        const persisted = new Set(attempts.forUser(userId).map(attemptKey));
        if ([...existing].some((key) => !persisted.has(key))) {
            throw new Error(`Не удалось сохранить демонстрационные проверки для ${login}.`);
        }
        student.lastActiveAt ??= activity;
        await store.updateUser(student, {
            note: student.note === undefined && index % 3 === 1 ? 'На следующем занятии вместе разберём журнал проверки.' : undefined
        });
    }

    const ledStudent = store.findByLogin('demo.student02');
    if (ledStudent?.orgId === teacher.orgId) {
        const existingThread = store.messaging.inbox(ledStudent).threads.find((thread) =>
            thread.kind === 'teacher_student' && thread.peerId === teacher.id || thread.kind === 'student');
        const threadId = existingThread?.id ?? (await store.messaging.send(ledStudent, {
            kind: 'teacher_student', teacherId: teacher.id, text: 'Марина, почему проверка не принимает красный на втором светодиоде? На экране цвет правильный.'
        })).threadId;
        const messages = store.messaging.detail(threadId, teacher).messages;
        if (messages.length === 1) {
            await store.messaging.read(teacher, threadId, messages[0].id);
            await store.messaging.send(teacher, {
                text: 'Проверь первый аргумент leds:set. Нумерация начинается с нуля, поэтому у второго светодиода индекс 1.'
            }, threadId);
        }
    }
    const pythonStudent = store.findByLogin('demo.student03');
    if (pythonStudent?.orgId === teacher.orgId && store.messaging.inbox(pythonStudent).threads.length === 0) {
        await store.messaging.send(pythonStudent, {
            kind: 'teacher_student', teacherId: teacher.id, text: 'Можно на следующем занятии показать мою программу на Python? Хочу объяснить, как выбираю цвет.'
        });
    }

    // Записываем последним: последующие запуски сохраняют изменения в учебных данных.
    await store.createUser('admin', 'Алексей Белов', 'demo.admin', PASSWORD, { consented: true });
}
/** On a fresh development checkout the first local class is ready to explore. */
export function developmentDemoDirectory(root: string, env: NodeJS.ProcessEnv): string | undefined {
    const hasSettings = ['ACCOUNTS_FILE', 'TEACHER_LOGIN', 'TEACHER_PASSWORD', 'ATTEMPTS_FILE', 'METRICS_FILE',
        'MESSAGES_FILE', 'MESSAGES_ATTACHMENTS_DIR'].some(key => Boolean(env[key]));
    return hasSettings || existsSync(join(root, 'data', 'accounts.json')) ? undefined : join(root, 'data', 'local-demo-dev');
}
