/**
 * Список класса: прогресс одной строкой. Цвет в нём означает только состояние (красный — застрял),
 * видны направления с зачётами и с задачами, на которых ученику нужна помощь.
 */
import { ACCOUNT_TRACKS, type AccountTrack, type Overview, type OverviewStudent } from './account.js';
import { esc, plural, TRACK_LABELS } from './cabinet-kit.js';
import { questGroups } from './quests.js';
import type { createQuestCache } from './tracks.js';

type Quests = ReturnType<ReturnType<typeof createQuestCache>>;

/** Направления с зачётом или трудной миссией. У пустого журнала доступны все. */
export function shownTracks(students: OverviewStudent[]): AccountTrack[] {
    const used = ACCOUNT_TRACKS.filter((track) => students.some((item) => item.counts[track] > 0 || item.stuck?.track === track));
    return used.length ? used : [...ACCOUNT_TRACKS];
}

/** Полоса из блоков миссий: ширина блока равна числу миссий в нём, заливка — доле пройденных. */
export function progressStrip(item: OverviewStudent, track: AccountTrack, quests: Quests): string {
    const done = new Set(item.done[track]);
    const stuckId = item.stuck?.track === track ? item.stuck.questId : null;
    const segments = questGroups(quests).map((group) => {
        const count = group.quests.filter((quest) => done.has(quest.id)).length;
        const stuck = group.quests.some((quest) => quest.id === stuckId);
        return `<span class="cabt-seg-block${stuck ? ' is-stuck' : ''}" style="flex-grow:${group.quests.length}" title="${esc(`${group.label}: ${count} из ${group.quests.length}`)}"><i style="width:${Math.round((count / group.quests.length) * 100)}%"></i></span>`;
    }).join('');
    const total = item.counts[track];
    return `<span class="cabt-strip"><span class="cabt-strip__bar" aria-hidden="true">${segments}</span><span class="cab-num cabt-strip__num">${total}<span class="cab-sr"> из ${quests.length}, ${TRACK_LABELS[track]}</span></span></span>`;
}

/** Занятия за две недели одной строкой вместо крупной диаграммы. */
export function activityLine(ov: Overview): string {
    const days: string[] = [];
    for (let i = 13; i >= 0; i--) days.push(new Date(Date.parse(`${ov.today}T00:00:00Z`) - i * 86_400_000).toISOString().slice(0, 10));
    const max = Math.max(1, ...days.map((day) => ov.activity[day] ?? 0));
    if (!days.some((day) => ov.activity[day])) return '';
    const date = (day: string) => `${day.slice(8)}.${day.slice(5, 7)}`;
    const bars = days.map((day) => {
        const count = ov.activity[day] ?? 0;
        return `<i style="height:${Math.round((count / max) * 100)}%" title="${date(day)}: ${count} ${plural(count, 'ученик', 'ученика', 'учеников')}"></i>`;
    }).join('');
    return `<p class="cabt-pulse"><span>Занимались за две недели</span>
        <span class="cabt-pulse__bars" role="img" aria-label="Число учеников по дням: ${days.map((day) => `${date(day)} — ${ov.activity[day] ?? 0}`).join(', ')}">${bars}</span>
        <span class="cab-muted">больше всего за день: ${max}</span></p>`;
}
