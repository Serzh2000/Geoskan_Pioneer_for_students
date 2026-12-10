import { esc, fmtDuration, TRACK_LABELS } from './cabinet-kit.js';
import { failReasonLabel } from './check-reasons.js';
import { scriptErrorLabel } from '../shared/notice-messages/error-labels.js';

/**
 * Шаги посещения: какие программы запускали, с каким кодом и чем закончился каждый запуск. Код гостя клиент присылает при
 * запуске, только если он изменился; источник (пример или миссия) определяется по последнему открытому примеру или миссии.
 */
export type Step = { seq: number; at: number; name: string; track?: string; questId?: string; detail?: string; template?: string; code?: string; line?: number };
type MissionTitle = (track: keyof typeof TRACK_LABELS, id: string) => string;
type Source = { kind: 'example' | 'mission' | 'own'; label: string; again: boolean };
type Problem = { label: string; line?: number };
export type Run = {
    n: number; at: number; track?: string; source: Source; prepareMs?: number; stopped?: number; problems: Problem[]; checks: string[];
    state: 'ok' | 'error' | 'idle'; code?: string; changed: boolean; added: number[]; removed: number; fresh: boolean; gap?: number;
};

/** Время от начала посещения: «+3:05». */
export const offset = (at: number, start: number): string => {
    const total = Math.max(0, Math.round((at - start) / 1000));
    return `+${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};
const trackName = (track?: string): string => TRACK_LABELS[track as keyof typeof TRACK_LABELS] ?? track ?? 'Язык не указан';

/** «02_sensors/example_get_accel.lua» → «sensors · get accel». */
export function exampleName(path: string): string {
    const parts = path.split('/');
    const clean = (part: string) => part.replace(/\.[a-z0-9]+$/i, '').replace(/^\d+_/, '').replace(/^example_/, '').replaceAll('_', ' ');
    return [parts.length > 1 ? clean(parts.at(-2)!) : '', clean(parts.at(-1)!)].filter(Boolean).join(' · ');
}

/** Номера строк нового кода, которых не было в прошлом, и число строк прошлого кода, которых больше нет. */
export function lineDiff(before: string, after: string): { added: number[]; removed: number } {
    const old = new Map<string, number>();
    for (const line of before.split('\n')) old.set(line.trim(), (old.get(line.trim()) ?? 0) + 1);
    const added: number[] = [];
    after.split('\n').forEach((line, index) => {
        const key = line.trim(), left = old.get(key) ?? 0;
        if (left > 0) old.set(key, left - 1);
        else if (key) added.push(index + 1);
    });
    let removed = 0;
    for (const [key, count] of old) if (key) removed += count;
    return { added, removed };
}

export function programRuns(events: Step[], titleOf?: MissionTitle): Run[] {
    const runs: Run[] = [];
    let example: { path: string; used: boolean } | undefined;
    let mission: { track?: string; id: string } | undefined;
    let current: Run | undefined;
    let lastCode: string | undefined;
    for (const e of events) {
        if (e.name === 'example_open' && e.detail) { example = { path: e.detail, used: false }; mission = undefined; }
        else if (e.name === 'quest_open' && e.questId) { mission = { track: e.track, id: e.questId }; example = undefined; }
        else if (e.name === 'quest_leave' || (e.name === 'mode_enter' && e.detail === 'free')) mission = undefined;
        else if (e.name === 'program_run') {
            const title = mission && titleOf && TRACK_LABELS[mission.track as keyof typeof TRACK_LABELS] ? titleOf(mission.track as keyof typeof TRACK_LABELS, mission.id) : mission?.id;
            const source: Source = mission ? { kind: 'mission', label: title ?? mission.id, again: false }
                : example ? { kind: 'example', label: exampleName(example.path), again: example.used } : { kind: 'own', label: 'Свой код или пример без отметки', again: false };
            if (example) example.used = true;
            const fresh = e.code !== undefined;
            const diff = fresh && lastCode !== undefined ? lineDiff(lastCode, e.code!) : { added: [], removed: 0 };
            if (fresh) lastCode = e.code;
            const previous = runs.at(-1);
            current = {
                n: runs.length + 1, at: e.at, track: e.track, source, problems: [], checks: [], state: 'idle', code: lastCode, fresh,
                changed: fresh && previous !== undefined, added: diff.added, removed: diff.removed, gap: previous ? e.at - previous.at : undefined
            };
            runs.push(current);
        } else if (current) {
            if (e.name === 'program_ready' && e.detail) current.prepareMs = Number(e.detail);
            else if (e.name === 'program_stop') current.stopped = e.at;
            else if (e.name === 'script_error' && e.detail) { current.problems.push({ label: scriptErrorLabel(e.detail, false), line: e.line }); current.state = 'error'; }
            else if (e.name === 'quest_check' && e.detail) current.checks.push(({ pass: 'проверка пройдена', partial: 'проверка частично', fail: 'проверка не пройдена' } as Record<string, string>)[e.detail.split('.')[0]!] ?? e.detail);
            else if (e.name === 'quest_fail' && e.detail) current.checks.push(`причина: ${failReasonLabel(e.detail)}`);
            else if (e.name === 'quest_done') { current.checks.push('миссия пройдена'); if (current.state !== 'error') current.state = 'ok'; }
        }
    }
    for (const run of runs) if (run.state === 'idle' && run.prepareMs !== undefined && !run.problems.length) run.state = 'ok';
    return runs;
}

const SOURCE_NAME = { example: 'Пример', mission: 'Миссия', own: 'Источник' } as const;
const STATE_NAME = { ok: 'Без ошибок', error: 'Ошибка', idle: 'Итог не записан' } as const;
const lineWord = (n: number) => n % 10 === 1 && n % 100 !== 11 ? 'строка' : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? 'строки' : 'строк';

function codeBlock(run: Run): string {
    const lines = run.code!.split('\n');
    const errors = new Set(run.problems.map(problem => problem.line).filter(Boolean));
    const added = new Set(run.added);
    const body = lines.map((text, index) => {
        const n = index + 1;
        const mark = errors.has(n) ? ' data-error' : added.has(n) ? ' data-new' : '';
        return `<span class="session-code__line"${mark} data-n="${n}">${esc(text) || ' '}</span>`;
    }).join('');
    const delta = run.changed ? ` · к прошлому запуску +${run.added.length} −${run.removed}` : '';
    return `<details class="session-code"${run.fresh ? ' open' : ''}><summary>Код · ${lines.length} ${lineWord(lines.length)}${esc(delta)}</summary>
        <pre class="session-code__pre"><code>${body}</code></pre></details>`;
}

function runCard(run: Run, start: number): string {
    const facts = [
        run.prepareMs !== undefined ? `Подготовка ${(run.prepareMs / 1000).toLocaleString('ru-RU')} с` : '',
        run.stopped ? `Остановлена через ${fmtDuration(Math.max(1, Math.round((run.stopped - run.at) / 1000)))}` : '',
        run.gap !== undefined ? `Через ${fmtDuration(Math.max(1, Math.round(run.gap / 1000)))} после прошлого запуска` : '',
        ...run.checks
    ].filter(Boolean);
    const code = run.code ? (run.fresh ? codeBlock(run) : '<p class="session-run__same">Код не менялся с прошлого запуска.</p>')
        : '<p class="session-run__same">Код этого запуска не сохранён (запуск до появления записи кода).</p>';
    return `<li class="session-run" data-state="${run.state}"><div class="session-run__head"><span class="session-run__n">Запуск ${run.n}</span>
        <span class="session-run__lang">${esc(trackName(run.track))}</span><span class="session-run__badge" data-state="${run.state}">${STATE_NAME[run.state]}</span><time>${esc(offset(run.at, start))}</time></div>
        <p class="session-run__source" data-kind="${run.source.kind}"><span>${SOURCE_NAME[run.source.kind]}</span>${esc(run.source.label)}${run.source.again ? '<em>повторный запуск</em>' : ''}</p>
        ${run.problems.length ? `<p class="session-run__problem">${run.problems.map(problem => esc(problem.label) + (problem.line ? ` <em>(строка ${problem.line})</em>` : '')).join('<br>')}</p>` : ''}
        ${code}
        ${facts.length ? `<p class="session-run__facts">${facts.map(f => `<span>${esc(f)}</span>`).join('')}</p>` : ''}</li>`;
}

/** Итоги посещения плитками и карточки запусков по порядку. */
export function sessionSteps(events: Step[], start: number, titleOf?: MissionTitle): string {
    const runs = programRuns(events, titleOf);
    const languages = [...new Set(runs.map(run => trackName(run.track)))];
    const examples = new Set(events.filter(e => e.name === 'example_open' && e.detail).map(e => e.detail));
    const missions = new Set(events.filter(e => e.name === 'quest_open' && e.questId).map(e => `${e.track}/${e.questId}`));
    const programErrors = events.filter(e => e.name === 'script_error').length;
    const failed = runs.filter(run => run.state === 'error').length;
    const tiles: [string, string, string?][] = [
        ['Запусков', String(runs.length)], ['Языки', languages.join(', ') || '—'], ['Первый запуск', runs[0] ? offset(runs[0].at, start) : '—'],
        ['Открыто примеров', String(examples.size)], ['Открыто миссий', String(missions.size)],
        ['Запусков с ошибкой', `${failed} из ${runs.length}`, failed ? 'bad' : undefined], ['Ошибок программ', String(programErrors), programErrors ? 'bad' : undefined]
    ];
    if (!runs.length && !examples.size && !missions.size) return '<p class="session-steps__empty">Программы в этом посещении не запускали, примеры и миссии не открывали.</p>';
    return `<dl class="session-tiles">${tiles.map(([name, value, tone]) =>
        `<div${tone ? ` data-tone="${tone}"` : ''}><dt>${esc(name)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>
        ${runs.length ? `<ul class="session-runs">${runs.map(run => runCard(run, start)).join('')}</ul>`
            : '<p class="session-steps__empty">Программу не запускали.</p>'}
        <p class="session-steps__note">Код сохраняется только у посетителей без входа, не длиннее 6000 знаков и только если изменился с прошлого запуска; хранится 7 суток.</p>`;
}
