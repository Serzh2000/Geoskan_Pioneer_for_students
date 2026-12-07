/**
 * Анонимная метрика действий: что открывают, где просят подсказку, сколько времени тратят на миссию, где уходят.
 * Нужна, чтобы понимать, что в симуляторе и уроках улучшать.
 *
 * Здесь нет ни имён, ни логинов, ни кода, ни свободного текста: событие — это название из закрытого списка, язык,
 * номер миссии, число и случайный номер вкладки (создаётся в браузере и не связан с аккаунтом). Хранилище — JSON Lines рядом с файлом аккаунтов.
 */
import fs from 'fs';
import { appendFile, mkdir } from 'fs/promises';
import path from 'path';
import { safeScriptErrorCategory } from './error-template.js';

export const METRIC_EVENTS = [
    'session_start',   // открыли симулятор; detail = guest | student | teacher | admin
    'mode_enter',      // вошли в режим; detail = learning | free
    'quest_open',      // открыли миссию
    'hint_open',       // открыли подсказку; value = секунд с открытия миссии
    'solution_open',   // нажали «Показать решение»; value = секунд с открытия миссии
    'predict',         // ответили на вопрос-прогноз перед проверкой; detail = right | wrong
    'quest_check',     // проверили программу; value = секунд с открытия, detail = исход.чей код[.shown] (см. parseCheck)
    'quest_done',      // миссия засчитана; value = секунд с открытия
    'quest_leave',     // ушли с непройденной миссии; value = секунд на ней
    'map_open',        // открыли карту заданий
    'track_switch',    // переключили язык; detail = lua | python | blocks
    'cabinet_open',    // открыли личный кабинет
    'feature_use',     // использовали возможность; detail = короткое имя
    // Журнал посещений живёт 7 дней. Эти события уходят и в метрику, чтобы видеть динамику за месяцы.
    'program_run',     // запустили программу в любом режиме; track = язык
    'program_stop',    // остановили программу; track = язык
    'app_ready',       // страница готова (ушёл экран загрузки); detail = миллисекунд от начала навигации
    'error',           // ошибка браузера или приложения; detail = вид[.категория] (см. ERROR_KINDS, ERROR_CATEGORIES)
    'quest_blocked',   // проверка даже не запустилась; detail = empty | blocks | blanks | settings
    'quest_fail',      // проверка не прошла; detail = категория первого замечания (CHECK_FAILURE_REASONS)
    'script_error'     // ошибка программы Lua/Python; track = язык, detail = категория (запись словаря объяснений или класс исключения)
] as const;
export type MetricName = (typeof METRIC_EVENTS)[number];

/** org - организация вошедшего пользователя (ставит сервер, не страница); у гостя и у старых записей её нет, они считаются «Основной». */
export type MetricEvent = { at: number; sid: string; name: MetricName; track?: string; questId?: string; value?: number; detail?: string; org?: string };

const SID = /^[A-Za-z0-9_-]{6,40}$/;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const DETAIL = /^[a-z0-9_.-]{1,40}$/;
const TRACKS = ['blocks', 'lua', 'python', 'sdk2', 'bricks'];
const MAX_FILE_BYTES = 100 * 1024 * 1024;
const DAY = 24 * 60 * 60 * 1000;

/** Виды ошибок браузера и их категории: текст ошибки остаётся в браузере, в журнал идут только эти метки. */
export const ERROR_KINDS = ['runtime', 'script', 'network', 'resource', 'unknown'];
export const ERROR_CATEGORIES = [
    'python', 'lua', 'webgl', 'chunk', 'memory', 'timeout', 'network', 'auth', 'blockly', 'monaco',
    'type', 'reference', 'syntax', 'range', 'runtime',
    'script', 'stylesheet', 'image', 'media', 'iframe', 'other'
];
/** Почему проверка даже не запустилась: пустая программа, не хватает обязательных блоков, в заготовке остались пропуски, нужны другие настройки автопилота. */
export const CHECK_BLOCK_REASONS = ['empty', 'blocks', 'blanks', 'settings'];
/**
 * Категория первого замечания неудачной проверки. Текст замечания в метрику не идёт: метки ставит страница
 * (public/modules/learning/check-reasons.ts), сервер принимает только их.
 */
export const CHECK_FAILURE_REASONS = [
    'launch', 'stall', 'nolift', 'landing', 'route', 'light', 'camera', 'sensor', 'preflight', 'output', 'timing', 'state', 'logic', 'scene', 'value', 'other'
];
/** Время в миллисекундах в detail: от начала навигации до готовой страницы, подготовка Python. */
const MILLISECONDS = /^\d{1,7}$/;
const RESTRICTED_DETAILS = new Set(['error', 'app_ready', 'program_ready', 'quest_blocked', 'quest_fail', 'script_error']);

/**
 * detail события, если он допустим: у большинства событий — короткая метка, у событий с закрытым списком — только значение из него.
 * Недопустимый detail у события с закрытым списком означает, что событие не записывается (см. sanitizeEvent).
 */
export function safeDetail(name: string, detail: unknown): string | undefined {
    if (name === 'error') {
        // Вид и необязательная категория из закрытых списков; всё остальное — «причина неизвестна», как и в журнале посещений.
        const [kind, category, extra] = String(detail ?? '').split('.');
        return !extra && ERROR_KINDS.includes(kind!) && (category === undefined || ERROR_CATEGORIES.includes(category)) ? String(detail) : 'unknown';
    }
    if (typeof detail !== 'string') return undefined;
    if (name === 'script_error') return safeScriptErrorCategory(detail);
    if (name === 'app_ready' || name === 'program_ready') return MILLISECONDS.test(detail) && Number(detail) < 1_800_000 ? String(Number(detail)) : undefined;
    if (name === 'quest_blocked') return (CHECK_BLOCK_REASONS as string[]).includes(detail) ? detail : undefined;
    if (name === 'quest_fail') return (CHECK_FAILURE_REASONS as string[]).includes(detail) ? detail : undefined;
    return DETAIL.test(detail) ? detail : undefined;
}

export function resolveMetricsFile(accountsFile: string, env: NodeJS.ProcessEnv = process.env): string {
    return env.METRICS_FILE ? path.resolve(env.METRICS_FILE) : path.join(path.dirname(accountsFile), 'metrics.jsonl');
}

/** Приводит присланное к безопасному событию или отбрасывает его (null). Лишние поля не сохраняются. */
export function sanitizeEvent(input: any, now = Date.now()): MetricEvent | null {
    if (!input || typeof input !== 'object') return null;
    if (!METRIC_EVENTS.includes(input.name) || typeof input.sid !== 'string' || !SID.test(input.sid)) return null;
    const detail = safeDetail(input.name, input.detail);
    // Событие с закрытым списком без допустимой метки ничего не сообщает: его присылают только с корректной меткой.
    if (RESTRICTED_DETAILS.has(input.name) && detail === undefined) return null;
    const event: MetricEvent = { at: now, sid: input.sid, name: input.name };
    if (TRACKS.includes(input.track)) event.track = input.track;
    if (typeof input.questId === 'string' && ID.test(input.questId)) event.questId = input.questId;
    if (detail !== undefined) event.detail = detail;
    if (Number.isFinite(input.value)) event.value = Math.max(0, Math.min(Math.round(input.value), 24 * 3600));
    return event;
}

const median = (values: number[]): number | null => {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
};

/**
 * detail проверки: `pass|fail|partial` . `ref|starter|own|none` [. `shown`].
 * ref — сдан код, совпавший с эталоном (без комментариев и пробелов), starter — нетронутая заготовка, own — свой код,
 * none — блоки или у миссии нет эталона; shown — до этой проверки на миссии нажимали «Показать решение».
 */
export function parseCheck(detail: string | undefined): { outcome: 'pass' | 'fail' | 'partial'; origin: 'ref' | 'starter' | 'own' | 'none'; shown: boolean } | null {
    const match = /^(pass|fail|partial)\.(ref|starter|own|none)(\.shown)?$/.exec(detail ?? '');
    return match ? { outcome: match[1] as 'pass', origin: match[2] as 'ref', shown: Boolean(match[3]) } : null;
}

export type QuestMetrics = {
    track: string; questId: string; opens: number; sessions: number; hints: number; done: number; leaves: number;
    medianDoneSeconds: number | null; medianLeaveSeconds: number | null;
    /** Сколько раз нажимали «Показать решение». */
    solutionOpens: number;
    /** Проверок всего и неудачных (промежуточные опыты не считаются неудачами). */
    checks: number; fails: number;
    /** Зачётных проверок. */
    passes: number;
    /** Зачёты по происхождению кода: после показа решения; своим кодом (не эталон и не заготовка) без показа решения. */
    passShown: number; passOwn: number;
    /** Зачёт с первой проверки после открытия миссии, без показа решения. */
    passFirstTry: number;
    /** Ответы на вопрос-прогноз: верные и неверные. Много неверных — понятие объяснено плохо. */
    predictRight: number; predictWrong: number;
    /** Проверки, которые даже не запустились: пустая программа, не хватает блоков, остались пропуски в заготовке. */
    blocked: number;
    /** Самые частые причины неудачных проверок: метка из CHECK_FAILURE_REASONS и сколько раз. */
    failReasons: { reason: string; count: number }[];
    /** Самые частые ошибки программ на миссии: категория ошибки (id записи словаря объяснений или класс исключения) и сколько раз. */
    scriptErrors: { reason: string; count: number }[];
};

const percentile = (sorted: number[], share: number): number | null => sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(share * sorted.length) - 1)] : null;
/** Три самые частые метки: [метка, сколько раз]. */
const topReasons = (counts: Map<string, number>): { reason: string; count: number }[] =>
    [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3).map(([reason, count]) => ({ reason, count }));

export class MetricsLog {
    private writes: Promise<unknown> = Promise.resolve();
    constructor(private file: string) {}

    async add(events: MetricEvent[]): Promise<void> {
        if (!events.length) return;
        try {
            if (fs.existsSync(this.file) && fs.statSync(this.file).size > MAX_FILE_BYTES) return;
        } catch { /* нет файла: пробуем писать */ }
        const text = events.map((event) => JSON.stringify(event)).join('\n') + '\n';
        this.writes = this.writes.then(async () => {
            await mkdir(path.dirname(this.file), { recursive: true });
            await appendFile(this.file, text, 'utf8');
        }).catch((error) => { console.error('[metrics]', error); });
        await this.writes;
    }

    read(since = 0): MetricEvent[] {
        let text: string;
        try { text = fs.readFileSync(this.file, 'utf8'); } catch { return []; }
        const out: MetricEvent[] = [];
        for (const line of text.split('\n')) {
            if (!line) continue;
            try {
                const event = JSON.parse(line) as MetricEvent;
                if (event.at >= since) out.push(event);
            } catch { /* оборванная последняя строка */ }
        }
        return out;
    }

    /** Сводка за последние `days` дней: по миссиям и в целом. */
    summary(days = 30, now = Date.now(), org?: string | null, mainOrg = 'org-main') {
        // org: только события этой организации; null или не задана - все (админ).
        const events = this.read(now - days * DAY).filter((event) => !org || (event.org ?? mainOrg) === org);
        const quests = new Map<string, { m: QuestMetrics; sids: Set<string>; done: number[]; leave: number[]; failReasons: Map<string, number>; scriptErrors: Map<string, number> }>();
        const entry = (event: MetricEvent) => {
            const key = `${event.track}\n${event.questId}`;
            let item = quests.get(key);
            if (!item) {
                item = { m: { track: event.track!, questId: event.questId!, opens: 0, sessions: 0, hints: 0, done: 0, leaves: 0, medianDoneSeconds: null, medianLeaveSeconds: null,
                    solutionOpens: 0, checks: 0, fails: 0, passes: 0, passShown: 0, passOwn: 0, passFirstTry: 0, predictRight: 0, predictWrong: 0, blocked: 0, failReasons: [], scriptErrors: [] },
                    sids: new Set(), done: [], leave: [], failReasons: new Map(), scriptErrors: new Map() };
                quests.set(key, item);
            }
            return item;
        };
        const sessions = new Set<string>();
        const sessionsByDay: Record<string, Set<string>> = {};
        const roles: Record<string, number> = {};
        const features: Record<string, number> = {};
        const tracks: Record<string, number> = {};
        // Запуски и остановки программ по языкам (в том числе в свободном полёте), ошибки браузера по виду и категории, ошибки программ по категориям, время загрузки страницы.
        const runs: Record<string, number> = {}, stops: Record<string, number> = {}, errors: Record<string, number> = {}, scriptErrors: Record<string, number> = {};
        const load: number[] = [];
        // Сколько проверок уже было на миссии в этой вкладке с её последнего открытия: для «зачёт с первой проверки».
        const checksSinceOpen = new Map<string, number>();
        let mapOpens = 0;
        let cabinetOpens = 0;
        for (const event of events) {
            sessions.add(event.sid);
            (sessionsByDay[new Date(event.at).toISOString().slice(0, 10)] ??= new Set()).add(event.sid);
            if (event.name === 'session_start' && event.detail) roles[event.detail] = (roles[event.detail] ?? 0) + 1;
            if (event.name === 'feature_use' && event.detail) features[event.detail] = (features[event.detail] ?? 0) + 1;
            if (event.name === 'track_switch' && event.detail) tracks[event.detail] = (tracks[event.detail] ?? 0) + 1;
            if (event.name === 'map_open') mapOpens++;
            if (event.name === 'cabinet_open') cabinetOpens++;
            if (event.name === 'program_run' && event.track) runs[event.track] = (runs[event.track] ?? 0) + 1;
            if (event.name === 'program_stop' && event.track) stops[event.track] = (stops[event.track] ?? 0) + 1;
            if (event.name === 'error' && event.detail) errors[event.detail] = (errors[event.detail] ?? 0) + 1;
            if (event.name === 'script_error' && event.detail) scriptErrors[event.detail] = (scriptErrors[event.detail] ?? 0) + 1;
            if (event.name === 'app_ready' && event.detail) load.push(Number(event.detail));
            if (!event.track || !event.questId) continue;
            const visit = `${event.sid}\n${event.track}\n${event.questId}`;
            if (event.name === 'quest_open') { const item = entry(event); item.m.opens++; item.sids.add(event.sid); checksSinceOpen.set(visit, 0); }
            else if (event.name === 'solution_open') entry(event).m.solutionOpens++;
            else if (event.name === 'predict') { if (event.detail === 'right') entry(event).m.predictRight++; else if (event.detail === 'wrong') entry(event).m.predictWrong++; }
            else if (event.name === 'quest_blocked') entry(event).m.blocked++;
            else if (event.name === 'quest_fail' && event.detail) { const item = entry(event); item.failReasons.set(event.detail, (item.failReasons.get(event.detail) ?? 0) + 1); }
            else if (event.name === 'script_error' && event.detail) { const item = entry(event); item.scriptErrors.set(event.detail, (item.scriptErrors.get(event.detail) ?? 0) + 1); }
            else if (event.name === 'quest_check') {
                const check = parseCheck(event.detail);
                if (!check) continue;
                const item = entry(event);
                const before = checksSinceOpen.get(visit) ?? 0;
                checksSinceOpen.set(visit, before + 1);
                item.m.checks++;
                if (check.outcome === 'fail') item.m.fails++;
                if (check.outcome !== 'pass') continue;
                item.m.passes++;
                if (check.shown) item.m.passShown++;
                else {
                    if (check.origin === 'own') item.m.passOwn++;
                    if (before === 0) item.m.passFirstTry++;
                }
            }
            else if (event.name === 'hint_open') entry(event).m.hints++;
            else if (event.name === 'quest_done') { const item = entry(event); item.m.done++; if (event.value !== undefined) item.done.push(event.value); }
            else if (event.name === 'quest_leave') { const item = entry(event); item.m.leaves++; if (event.value !== undefined) item.leave.push(event.value); }
        }
        const perQuest: QuestMetrics[] = [...quests.values()].map(({ m, sids, done, leave, failReasons, scriptErrors }) => ({
            ...m, sessions: sids.size, medianDoneSeconds: median(done), medianLeaveSeconds: median(leave), failReasons: topReasons(failReasons),
            scriptErrors: topReasons(scriptErrors)
        }));
        const sortedLoad = load.filter(Number.isFinite).sort((a, b) => a - b);
        return {
            days, events: events.length, sessions: sessions.size, roles, features, tracks, mapOpens, cabinetOpens,
            sessionsByDay: Object.fromEntries(Object.entries(sessionsByDay).map(([day, who]) => [day, who.size])),
            quests: perQuest,
            runs, stops, errors, scriptErrors,
            loadMs: sortedLoad.length ? { count: sortedLoad.length, median: median(sortedLoad), p95: percentile(sortedLoad, 0.95) } : null
        };
    }
}
