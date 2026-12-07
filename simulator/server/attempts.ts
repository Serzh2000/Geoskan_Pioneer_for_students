/**
 * Журнал попыток: что ученик отправил на проверку и что ему ответили.
 *
 * Зачёт миссии хранится в аккаунте (server/accounts.ts), а здесь — каждая проверка: миссия, язык, прошла ли она,
 * какие замечания получил ученик и его код. По этому видно, на каких миссиях и на каких замечаниях ученики застревают,
 * то есть какие формулировки заданий написаны плохо. Хранилище — файл JSON Lines рядом с файлом аккаунтов:
 * дописывание одной строки не портит прошлые записи, а при сбое теряется не больше последней строки.
 */
import fs from 'fs';
import { rename, writeFile } from 'fs/promises';
import { appendFile, mkdir } from 'fs/promises';
import path from 'path';
import { SCRIPT_ERROR_IDS, safeErrorTemplate } from './error-template.js';

export type Attempt = {
    at: number;
    userId: string;
    name: string;
    track: string;
    questId: string;
    solved: boolean;
    /** Заголовки замечаний проверки: «Нужен чистый зелёный или синий», «Проверьте подготовку» и т. п. */
    titles: string[];
    /** Пояснения к замечаниям в том же порядке: что именно увидела проверка (числа, состояние аппарата). У записей до 07.12.2026 поля нет. */
    reasons?: string[];
    code: string;
    /** Ошибка программы Lua/Python во время проверки. У записей до 07.12.2026 поля нет. */
    failure?: AttemptFailure;
    /** Промежуточный опыт миссии из нескольких запусков («Опыт записан, проверьте следующий случай»): не ошибка и не зачёт. */
    partial?: boolean;
    /** Помощь до этой проверки: none, hint (подсказка), shown (показанное решение). У записей до 26.11.2026 поля нет. */
    help?: AttemptHelp;
    /** Чей код: ref — совпал с эталоном, starter — нетронутая заготовка, own — свой, none — блоки или без эталона. */
    origin?: AttemptOrigin;
};

export type AttemptHelp = 'none' | 'hint' | 'shown';
export type AttemptOrigin = 'ref' | 'starter' | 'own' | 'none';
/**
 * Ошибка программы в истории проверок: опечатка (syntax) или остановка во время выполнения (runtime), запись словаря
 * объяснений (id; null — объяснения нет), строка и строка сообщения интерпретатора. Код программы здесь уже хранится,
 * поэтому сообщение может содержать его фрагменты. Для ошибок без объяснения есть обезличенный шаблон сообщения —
 * по нему в аналитике видно, каких объяснений не хватает.
 */
export type AttemptFailure = { language: 'lua' | 'python'; kind: 'syntax' | 'runtime'; id: string | null; line: number | null; message: string; template?: string };
const HELPS: readonly string[] = ['none', 'hint', 'shown'];
const ORIGINS: readonly string[] = ['ref', 'starter', 'own', 'none'];

/** Честные зачёты для наград: считаются по первому зачёту каждой миссии и только там, где помощь записана. */
export type HonestStats = {
    /** Без подсказки и без показа решения. */
    solvedNoHelp: number;
    /** Без помощи и с первой настоящей проверки. */
    firstTryClean: number;
    /** После своей неудачной проверки, не открывая решение: нашёл и исправил ошибку сам. */
    solvedAfterFix: number;
    /** Своим кодом (не эталон и не заготовка), не открывая решение. */
    solvedOwn: number;
    /** После «Показать решение». */
    solvedWithSolution: number;
};

export type QuestAttemptStats = {
    track: string;
    questId: string;
    attempts: number;
    solved: number;
    /** Промежуточные опыты: нужны миссии, но ошибкой не считаются. */
    partial: number;
    /** Настоящие неудачи: не зачёт и не промежуточный опыт. */
    failures: number;
    students: number;
    studentsSolved: number;
    /** Сколько настоящих неудач в среднем предшествовало зачёту (без обязательных промежуточных опытов). */
    avgFailsToSolve: number | null;
    /** Сколько проверок в среднем понадобилось тем ученикам, кто решил миссию. */
    avgAttemptsToSolve: number | null;
    topIssues: { title: string; count: number }[];
};

export const MAX_CODE_LENGTH = 6000;
const MAX_FILE_BYTES = 200 * 1024 * 1024;
const clip = (value: unknown, max: number) => String(value ?? '').slice(0, max);

/** Ошибка программы из присланного тела: только ожидаемые поля и значения; что-то ещё — поля failure не будет. */
function failureOf(value: unknown): AttemptFailure | undefined {
    if (!value || typeof value !== 'object') return undefined;
    const { language, kind, id, line, message, template } = value as Record<string, unknown>;
    if ((language !== 'lua' && language !== 'python') || (kind !== 'syntax' && kind !== 'runtime') || typeof message !== 'string' || !message.trim()) return undefined;
    // Запись словаря, которой объяснена ошибка: неизвестная серверу id считается ошибкой без объяснения.
    const known = typeof id === 'string' && SCRIPT_ERROR_IDS.includes(id) ? id : null;
    const masked = known ? undefined : safeErrorTemplate(template);
    return {
        language, kind, id: known,
        line: typeof line === 'number' && Number.isSafeInteger(line) && line >= 1 && line <= 100_000 ? line : null,
        message: clip(message, 400),
        ...(masked ? { template: masked } : {})
    };
}

export function resolveAttemptsFile(accountsFile: string, env: NodeJS.ProcessEnv = process.env): string {
    return env.ATTEMPTS_FILE ? path.resolve(env.ATTEMPTS_FILE) : path.join(path.dirname(accountsFile), 'attempts.jsonl');
}

export class AttemptLog {
    private writes: Promise<unknown> = Promise.resolve();
    constructor(private file: string) {}

    /** Приводит присланное клиентом к безопасной записи: длины обрезаются, лишние поля отбрасываются. */
    static sanitize(input: { userId: string; name: string; track: string; questId: string; body: any }, now = Date.now()): Attempt {
        const titles = Array.isArray(input.body?.titles) ? input.body.titles.slice(0, 5).map((title: unknown) => clip(title, 160)).filter(Boolean) : [];
        const reasons = Array.isArray(input.body?.reasons) ? input.body.reasons.slice(0, 5).map((reason: unknown) => clip(reason, 240)).filter(Boolean) : [];
        const failure = failureOf(input.body?.failure);
        return {
            at: now, userId: input.userId, name: clip(input.name, 120), track: input.track, questId: input.questId,
            solved: input.body?.solved === true, titles, code: clip(input.body?.code, MAX_CODE_LENGTH),
            ...(reasons.length ? { reasons } : {}),
            ...(failure ? { failure } : {}),
            ...(input.body?.partial === true && input.body?.solved !== true ? { partial: true } : {}),
            ...(HELPS.includes(input.body?.help) ? { help: input.body.help as AttemptHelp } : {}),
            ...(ORIGINS.includes(input.body?.origin) ? { origin: input.body.origin as AttemptOrigin } : {})
        };
    }

    /**
     * Стирает всю историю проверок одного человека (при удалении аккаунта вместе с ним не должно оставаться ни имени, ни кода).
     * Файл переписывается целиком через временный: записи других учеников не теряются. Возвращает, сколько записей удалено.
     */
    async removeUser(userId: string): Promise<number> {
        let removed = 0;
        this.writes = this.writes.then(async () => {
            if (!fs.existsSync(this.file)) return;
            const keep: string[] = [];
            for (const line of fs.readFileSync(this.file, 'utf8').split('\n')) {
                if (!line) continue;
                try {
                    if ((JSON.parse(line) as Attempt).userId === userId) { removed++; continue; }
                } catch { /* оборванную строку не трогаем */ }
                keep.push(line);
            }
            if (!removed) return;
            const temp = `${this.file}.${process.pid}.tmp`;
            await writeFile(temp, keep.length ? `${keep.join('\n')}\n` : '', 'utf8');
            await rename(temp, this.file);
            this.cache = null;
        }).catch((error) => { console.error('[attempts]', error); });
        await this.writes;
        return removed;
    }

    async add(attempt: Attempt): Promise<void> {
        try {
            if (fs.existsSync(this.file) && fs.statSync(this.file).size > MAX_FILE_BYTES) return;
        } catch { /* нет файла или нет доступа: пробуем писать */ }
        const line = JSON.stringify(attempt) + '\n';
        this.writes = this.writes.then(async () => {
            await mkdir(path.dirname(this.file), { recursive: true });
            await appendFile(this.file, line, 'utf8');
            this.cache = null;
        }).catch((error) => { console.error('[attempts]', error); });
        await this.writes;
    }

    private cache: { key: string; list: Attempt[] } | null = null;

    /** Весь журнал; разобранный файл запоминается, пока он не изменился (кабинеты читают его часто). */
    read(): Attempt[] {
        let key: string;
        try { const stat = fs.statSync(this.file); key = `${stat.mtimeMs}:${stat.size}`; } catch { return []; }
        if (this.cache?.key === key) return this.cache.list;
        let text: string;
        try { text = fs.readFileSync(this.file, 'utf8'); } catch { return []; }
        const out: Attempt[] = [];
        for (const line of text.split('\n')) {
            if (!line) continue;
            try { out.push(JSON.parse(line) as Attempt); } catch { /* оборванная последняя строка */ }
        }
        this.cache = { key, list: out };
        return out;
    }

    /** Все проверки одного ученика, по порядку. */
    forUser(userId: string): Attempt[] {
        return this.read().filter((attempt) => attempt.userId === userId);
    }

    /** Ученики, которые проверяли миссию и ни разу не прошли её; `fails` — число неудачных проверок. */
    stuckStudents(track: string, questId: string, onlyUsers?: Set<string>): { userId: string; name: string; fails: number; lastAt: number }[] {
        const byUser = new Map<string, Attempt[]>();
        for (const attempt of this.read()) {
            if (attempt.track !== track || attempt.questId !== questId) continue;
            if (onlyUsers && !onlyUsers.has(attempt.userId)) continue;
            if (attempt.partial) continue; // промежуточный опыт не делает ученика застрявшим
            const own = byUser.get(attempt.userId) ?? [];
            own.push(attempt);
            byUser.set(attempt.userId, own);
        }
        const out: { userId: string; name: string; fails: number; lastAt: number }[] = [];
        for (const [userId, own] of byUser) {
            if (own.some((attempt) => attempt.solved)) continue;
            out.push({ userId, name: own[own.length - 1].name, fails: own.length, lastAt: own[own.length - 1].at });
        }
        return out.sort((a, b) => b.fails - a.fails);
    }

    /** Сколько миссий ученик прошёл с первой проверки (для достижений). */
    firstTrySolved(userId: string): number {
        const seen = new Set<string>();
        let count = 0;
        for (const attempt of this.forUser(userId)) {
            if (attempt.partial) continue; // «с первой проверки» считается по зачётам и ошибкам, а не по обязательным опытам
            const key = `${attempt.track}\n${attempt.questId}`;
            if (seen.has(key)) continue;
            seen.add(key);
            if (attempt.solved) count++;
        }
        return count;
    }

    honestStats(userId: string): HonestStats {
        const out: HonestStats = { solvedNoHelp: 0, firstTryClean: 0, solvedAfterFix: 0, solvedOwn: 0, solvedWithSolution: 0 };
        const byQuest = new Map<string, Attempt[]>();
        for (const attempt of this.forUser(userId)) {
            const key = `${attempt.track}\n${attempt.questId}`;
            byQuest.set(key, [...(byQuest.get(key) ?? []), attempt]);
        }
        const rank = { none: 0, hint: 1, shown: 2 } as const;
        for (const list of byQuest.values()) {
            const index = list.findIndex((attempt) => attempt.solved);
            if (index < 0 || !list[index].help) continue;   // не решена или зачёт записан до учёта помощи
            const before = list.slice(0, index + 1);
            const help = before.reduce<AttemptHelp>((most, attempt) => (attempt.help && rank[attempt.help] > rank[most] ? attempt.help : most), 'none');
            const fails = before.slice(0, -1).filter((attempt) => !attempt.partial).length;
            if (help === 'shown') { out.solvedWithSolution++; continue; }
            if (help === 'none') out.solvedNoHelp++;
            if (help === 'none' && fails === 0) out.firstTryClean++;
            if (fails > 0) out.solvedAfterFix++;
            if (list[index].origin === 'own') out.solvedOwn++;
        }
        return out;
    }

    stats(track?: string, onlyUsers?: Set<string>): QuestAttemptStats[] {
        const groups = new Map<string, Attempt[]>();
        for (const attempt of this.read()) {
            if (track && attempt.track !== track) continue;
            if (onlyUsers && !onlyUsers.has(attempt.userId)) continue;
            const key = `${attempt.track}\n${attempt.questId}`;
            const list = groups.get(key) ?? [];
            list.push(attempt);
            groups.set(key, list);
        }
        return [...groups.values()].map((list) => {
            const byStudent = new Map<string, Attempt[]>();
            for (const attempt of list) {
                const own = byStudent.get(attempt.userId) ?? [];
                own.push(attempt);
                byStudent.set(attempt.userId, own);
            }
            const issues = new Map<string, number>();
            for (const attempt of list) if (!attempt.solved && !attempt.partial) for (const title of new Set(attempt.titles)) issues.set(title, (issues.get(title) ?? 0) + 1);
            // Настоящие неудачи до первого зачёта: обязательные промежуточные опыты в счёт не идут.
            const failsToSolve = [...byStudent.values()].flatMap((own) => {
                const index = own.findIndex((attempt) => attempt.solved);
                return index < 0 ? [] : [own.slice(0, index).filter((attempt) => !attempt.partial).length];
            });
            const toSolve = [...byStudent.values()].flatMap((own) => {
                const index = own.findIndex((attempt) => attempt.solved);
                return index < 0 ? [] : [index + 1];
            });
            return {
                track: list[0].track, questId: list[0].questId, attempts: list.length, solved: list.filter((attempt) => attempt.solved).length,
                partial: list.filter((attempt) => attempt.partial).length, failures: list.filter((attempt) => !attempt.solved && !attempt.partial).length,
                students: byStudent.size, studentsSolved: toSolve.length,
                avgFailsToSolve: failsToSolve.length ? Math.round((failsToSolve.reduce((sum, value) => sum + value, 0) / failsToSolve.length) * 10) / 10 : null,
                avgAttemptsToSolve: toSolve.length ? Math.round((toSolve.reduce((sum, value) => sum + value, 0) / toSolve.length) * 10) / 10 : null,
                topIssues: [...issues.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([title, count]) => ({ title, count }))
            };
        });
    }

    /** Последние неудачные попытки миссии: по коду видно, что именно ученики пишут не так. */
    recentFailures(track: string, questId: string, limit = 25, onlyUsers?: Set<string>): Attempt[] {
        return this.read().filter((attempt) => attempt.track === track && attempt.questId === questId && !attempt.solved && !attempt.partial && (!onlyUsers || onlyUsers.has(attempt.userId))).slice(-limit).reverse();
    }
}
