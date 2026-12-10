import { esc, fmtDuration, TRACK_LABELS } from './cabinet-kit.js';
import { failReasonLabel } from './check-reasons.js';
import { scriptErrorLabel } from '../shared/notice-messages/error-labels.js';

/**
 * Шаги посещения: какие программы запускали и чем закончился каждый запуск. Сам код у гостей не сохраняется, поэтому источник
 * программы определяется по последнему открытому примеру или миссии; всё остальное — «свой код».
 */
export type Step = { seq: number; at: number; name: string; track?: string; questId?: string; detail?: string; template?: string };
type MissionTitle = (track: keyof typeof TRACK_LABELS, id: string) => string;
type Source = { kind: 'example' | 'mission' | 'own'; label: string; again: boolean };
type Run = { n: number; at: number; track?: string; source: Source; prepareMs?: number; stopped?: number; problems: string[]; checks: string[]; state: 'ok' | 'error' | 'idle' };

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

export function programRuns(events: Step[], titleOf?: MissionTitle): Run[] {
    const runs: Run[] = [];
    let example: { path: string; used: boolean } | undefined;
    let mission: { track?: string; id: string } | undefined;
    let current: Run | undefined;
    for (const e of events) {
        if (e.name === 'example_open' && e.detail) { example = { path: e.detail, used: false }; mission = undefined; }
        else if (e.name === 'quest_open' && e.questId) { mission = { track: e.track, id: e.questId }; example = undefined; }
        else if (e.name === 'quest_leave' || (e.name === 'mode_enter' && e.detail === 'free')) mission = undefined;
        else if (e.name === 'program_run') {
            const title = mission && titleOf && TRACK_LABELS[mission.track as keyof typeof TRACK_LABELS] ? titleOf(mission.track as keyof typeof TRACK_LABELS, mission.id) : mission?.id;
            const source: Source = mission ? { kind: 'mission', label: title ?? mission.id, again: false }
                : example ? { kind: 'example', label: exampleName(example.path), again: example.used } : { kind: 'own', label: 'Свой код или пример без отметки', again: false };
            if (example) example.used = true;
            current = { n: runs.length + 1, at: e.at, track: e.track, source, problems: [], checks: [], state: 'idle' };
            runs.push(current);
        } else if (current) {
            if (e.name === 'program_ready' && e.detail) current.prepareMs = Number(e.detail);
            else if (e.name === 'program_stop') current.stopped = e.at;
            else if (e.name === 'script_error' && e.detail) { current.problems.push(scriptErrorLabel(e.detail, false)); current.state = 'error'; }
            else if (e.name === 'quest_check' && e.detail) current.checks.push(({ pass: 'проверка пройдена', partial: 'проверка частично', fail: 'проверка не пройдена' } as Record<string, string>)[e.detail.split('.')[0]!] ?? e.detail);
            else if (e.name === 'quest_fail' && e.detail) current.checks.push(`причина: ${failReasonLabel(e.detail)}`);
            else if (e.name === 'quest_done') { current.checks.push('миссия пройдена'); if (current.state !== 'error') current.state = 'ok'; }
        }
    }
    for (const run of runs) if (run.state === 'idle' && run.prepareMs !== undefined && !run.problems.length) run.state = 'ok';
    return runs;
}

const SOURCE_NAME = { example: 'Пример', mission: 'Миссия', own: 'Источник' } as const;
const STATE_NAME = { ok: 'Без ошибок', error: 'Есть ошибка', idle: 'Итог не записан' } as const;

function runCard(run: Run, start: number): string {
    const facts = [
        run.prepareMs !== undefined ? `Подготовка ${(run.prepareMs / 1000).toLocaleString('ru-RU')} с` : '',
        run.stopped ? `Остановлена через ${fmtDuration(Math.max(1, Math.round((run.stopped - run.at) / 1000)))}` : '',
        ...run.checks
    ].filter(Boolean);
    return `<li class="session-run" data-state="${run.state}"><div class="session-run__head"><span class="session-run__n">Запуск ${run.n}</span>
        <span class="session-run__lang">${esc(trackName(run.track))}</span><time>${esc(offset(run.at, start))}</time></div>
        <p class="session-run__source" data-kind="${run.source.kind}"><span>${SOURCE_NAME[run.source.kind]}</span>${esc(run.source.label)}${run.source.again ? '<em>повторный запуск</em>' : ''}</p>
        ${run.problems.length ? `<p class="session-run__problem">${run.problems.map(esc).join('<br>')}</p>` : ''}
        <p class="session-run__facts"><span class="session-run__state">${STATE_NAME[run.state]}</span>${facts.map(f => `<span>${esc(f)}</span>`).join('')}</p></li>`;
}

/** Итоги посещения плитками и карточки запусков по порядку. Пустая строка, если программ не запускали и не открывали. */
export function sessionSteps(events: Step[], start: number, titleOf?: MissionTitle): string {
    const runs = programRuns(events, titleOf);
    const count = (name: string) => events.filter(e => e.name === name).length;
    const languages = [...new Set(runs.map(run => trackName(run.track)))];
    const examples = new Set(events.filter(e => e.name === 'example_open' && e.detail).map(e => e.detail));
    const missions = new Set(events.filter(e => e.name === 'quest_open' && e.questId).map(e => `${e.track}/${e.questId}`));
    const programErrors = count('script_error');
    const firstRun = runs[0] ? offset(runs[0].at, start) : '—';
    const tiles: [string, string, string?][] = [
        ['Запусков', String(runs.length)], ['Языки', languages.join(', ') || '—'], ['Первый запуск', firstRun],
        ['Открыто примеров', String(examples.size)], ['Открыто миссий', String(missions.size)],
        ['Ошибок программ', String(programErrors), programErrors ? 'bad' : undefined]
    ];
    if (!runs.length && !examples.size && !missions.size) return '<p class="session-steps__empty">Программы в этом посещении не запускали, примеры и миссии не открывали.</p>';
    return `<div class="session-tiles">${tiles.map(([name, value, tone]) =>
        `<div${tone ? ` data-tone="${tone}"` : ''}><dt>${esc(name)}</dt><dd>${esc(value)}</dd></div>`).join('')}</div>
        ${runs.length ? `<ul class="session-runs">${runs.map(run => runCard(run, start)).join('')}</ul>`
            : '<p class="session-steps__empty">Программу не запускали.</p>'}
        <p class="session-steps__note">Код гостей не сохраняется: источник программы определён по последнему открытому примеру или миссии.</p>`;
}
