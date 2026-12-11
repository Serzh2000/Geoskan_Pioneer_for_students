/**
 * Личный кабинет ученика: следующая миссия выбранного курса, прогресс по курсам, история проверок с
 * комментариями учителя, достижения и профиль. Данные приходят одним запросом (/api/me/cabinet); код попыток — по требованию.
 * Учитель и администратор видят здесь своё обучение («Моё обучение»): те же миссии, история и достижения, без чужих комментариев.
 */
import {
    ACCOUNT_TRACKS, ApiError, cabinetApi, changePassword, exitStudentView, getUser, isSessionExpired, isStaffUser, logout, onSessionExpired, onUserChange, replaceUser, trackEvent,
    type AccountTrack, type AttemptRecord, type CabinetData
} from './account.js';
import { bindCabinetNavigation, focusCabinetNavigation, renderCabinetFrame } from './cabinet-frame.js';
import { openAccountPanel } from './account-ui.js';
import { renderMedal, renderRankBadge, rankFor } from './achievement-art.js';
import { ago, completedChapters, computeAchievements, esc, experiencePoints, fmtDate, fmtDateTime, ICON, plural, renderCalendar, TRACK_LABELS, trapFocus } from './cabinet-kit.js';
import { firstOpenQuest, questGroups, questStatus, type Quest } from './quests.js';
import { createQuestCache, trackTotals } from './tracks.js';

type Tab = 'overview' | 'missions' | 'awards' | 'profile';
type Hooks = { openQuest: (track: AccountTrack, questId: string) => void };
type RecentCheck = CabinetData['recent'][number];
type OverviewEntry = {
    button: string; overviewTrack: AccountTrack; scrollTop: number;
    track: AccountTrack; questId: string; recentIndex?: number; chapter?: boolean;
};

const TRACK_STORAGE_KEY = 'pioneer:learning:track:v1';
const SEEN_AWARDS_KEY = 'pioneer:learning:awards-seen:v1:';

/** Уже показанные награды; null — в этом браузере ученик кабинет ещё не открывал (тогда всё полученное считаем известным). */
function seenAwardsOrNull(userId: string): Set<string> | null {
    try {
        const raw = window.localStorage.getItem(SEEN_AWARDS_KEY + userId);
        return raw === null ? null : new Set(JSON.parse(raw) as string[]);
    } catch { return null; }
}
function seenAwards(userId: string): Set<string> {
    return seenAwardsOrNull(userId) ?? new Set();
}
function rememberAwards(userId: string, ids: string[]): void {
    try { window.localStorage.setItem(SEEN_AWARDS_KEY + userId, JSON.stringify(ids)); } catch { /* без хранилища награда просто засияет снова */ }
}
const medalList = (cab: CabinetData) => computeAchievements(cab, totals(), completedChapters(cab, questsFor));
const TABS: Array<{ id: Tab; label: string; icon: string }> = [
    { id: 'overview', label: 'Обзор', icon: ICON.grid },
    { id: 'missions', label: 'Миссии', icon: ICON.list },
    { id: 'awards', label: 'Достижения', icon: ICON.trophy },
    { id: 'profile', label: 'Профиль', icon: ICON.user }
];

let root: HTMLElement | null = null;
let release: (() => void) | null = null;
let stopWatchingSession: (() => void) | null = null;
let stopWatchingAccount: (() => void) | null = null;
let hooks: Hooks = { openQuest: () => undefined };
let data: CabinetData | null = null;
let failure: { message: string; expired: boolean } | null = null;
let tab: Tab = 'overview';
let missionTrack: AccountTrack = 'blocks';
let openedMission: string | null = null;
let openedGroup: string | null = null;
let entry: OverviewEntry | null = null;
let history: { key: string; list: AttemptRecord[] | null; error?: string } | null = null;
let message: { kind: 'ok' | 'error'; text: string; form: 'name' | 'password' } | null = null;

const questsFor = createQuestCache();
const totals = (): Record<AccountTrack, number> => trackTotals(questsFor);
const doneList = (track: AccountTrack): string[] => (data ? Object.keys(data.progress[track]) : []);
const nextQuest = (track: AccountTrack): Quest | null => firstOpenQuest(questsFor(track), { completed: doneList(track), currentId: '' });
const completedCount = (cab: CabinetData) => ACCOUNT_TRACKS.reduce((sum, key) => sum + Object.keys(cab.progress[key]).length, 0);
const hasLearningHistory = (cab: CabinetData) => cab.stats.attempts > 0 || cab.recent.length > 0 || completedCount(cab) > 0;
const sessionFailure = () => ({ expired: true, message: 'Вход закончился. Войдите снова, чтобы вернуться в кабинет.' });

function savedTrack(): AccountTrack | null {
    try {
        const value = window.localStorage.getItem(TRACK_STORAGE_KEY);
        if ((ACCOUNT_TRACKS as readonly string[]).includes(value ?? '')) return value as AccountTrack;
    } catch { /* используем последнюю проверку */ }
    return null;
}

/** Предпочтение ученика важнее давности проверок. В режиме просмотра настройки учителя не относятся к ученику. */
function continueTrack(): AccountTrack {
    const preferred = getUser()?.viewAs ? null : savedTrack();
    return preferred ?? data?.recent[0]?.track ?? 'blocks';
}

const titleOf = (track: AccountTrack, id: string) => {
    const quest = questsFor(track).find((item) => item.id === id);
    return quest ? `${quest.number}. ${quest.title}` : id;
};
const resultOf = (item: RecentCheck) => item.solved ? 'Пройдена' : item.partial ? 'Опыт записан' : 'Нужно доработать';

/* ---------- Разделы ---------- */

function renderNotice(form: 'name' | 'password'): string {
    return message && message.form === form ? `<div class="cab-notice cab-notice--${message.kind}" role="${message.kind === 'error' ? 'alert' : 'status'}">${esc(message.text)}</div>` : '';
}

function trackPicker(): string {
    return `<label class="student-picker"><span>Учебный курс</span><select class="cab-input" data-cab-track>${ACCOUNT_TRACKS.map((track) =>
        `<option value="${track}"${track === missionTrack ? ' selected' : ''}>${esc(TRACK_LABELS[track])}</option>`).join('')}</select></label>`;
}

function renderOverview(cab: CabinetData): string {
    const next = nextQuest(missionTrack);
    const started = hasLearningHistory(cab);
    const allDone = !next && ACCOUNT_TRACKS.every((track) => !nextQuest(track));
    const course = questsFor(missionTrack);
    const courseDone = course.filter((quest) => cab.progress[missionTrack][quest.id]).length;
    const focus = next
        ? `<p class="student-next__where">Миссия ${next.number} из ${course.length} · ${esc(next.groupLabel)}</p>
            <h2 id="student-next-h">${esc(next.title)}</h2>
            <p class="student-next__goal">${esc(shortGoal(next.goal))}</p>
            <button type="button" class="cab-btn cab-btn--primary" data-cab-open="${missionTrack}:${esc(next.id)}">${ICON.play}<span>${started ? 'Продолжить миссию' : 'Начать первую миссию'}</span></button>`
        : `<h2 id="student-next-h">${allDone ? 'Все миссии пройдены' : 'Курс пройден'}</h2>
            <p class="student-next__goal">${allDone ? 'В разделе «Миссии» можно вернуться к любому заданию и посмотреть свои решения.' : 'Выберите другой курс, чтобы перейти к следующей миссии.'}</p>`;
    const tracks = ACCOUNT_TRACKS.map((key) => {
        const quests = questsFor(key);
        const count = quests.filter((quest) => cab.progress[key][quest.id]).length;
        return `<li${key === missionTrack ? ' class="is-current"' : ''}><span>${esc(TRACK_LABELS[key])}</span>
            <progress class="student-meter" max="${quests.length}" value="${count}" aria-label="${esc(TRACK_LABELS[key])}"></progress>
            <span class="student-count">${count} из ${quests.length}</span></li>`;
    }).join('');
    const overview = `<section class="student-next" aria-labelledby="student-next-h">
        <div class="student-next__body">${focus}</div>
        <div class="student-next__course">${trackPicker()}
            <div class="student-course-progress"><div><span>Пройдено</span><strong>${courseDone} из ${course.length}</strong></div>
                <progress class="student-meter" max="${course.length}" value="${courseDone}" aria-label="Прогресс по выбранному курсу"></progress>
            </div>
        </div>
    </section>`;
    const progress = `<section class="student-tracks student-surface" aria-labelledby="student-tracks-title">
        <h3 class="student-section-title" id="student-tracks-title">Прогресс по курсам</h3><ul>${tracks}</ul>
    </section>`;
    if (!started) return `${overview}${progress}`;

    const comments = ACCOUNT_TRACKS.flatMap((key) => Object.entries(cab.progress[key]).filter(([, completion]) => completion.note).map(([id, completion]) => ({ key, id, completion })))
        .sort((a, b) => b.completion.at - a.completion.at).slice(0, 4);
    const activity = `<section class="student-activity student-surface" aria-labelledby="cab-act-h"><h3 class="student-section-title" id="cab-act-h">Активность</h3>
        <div class="student-section-body">${renderCalendar(cab.activity.days, cab.activity.today)}
        ${cab.activity.best > 0 ? `<p class="student-secondary">Текущая серия — ${cab.activity.current} ${plural(cab.activity.current, 'день', 'дня', 'дней')}. Лучшая — ${cab.activity.best} ${plural(cab.activity.best, 'день', 'дня', 'дней')}.</p>` : ''}</div></section>`;
    const review = cab.recent.length ? `<section class="student-checks student-surface" aria-labelledby="student-checks-title"><h3 class="student-section-title" id="student-checks-title">Последние проверки</h3>
        <ul>${cab.recent.slice(0, 6).map((item, index) => `<li><button type="button" class="student-entry" data-cab-entry="recent-${index}" data-track="${esc(item.track)}" data-quest="${esc(item.questId)}">
            <span><strong>${esc(titleOf(item.track, item.questId))}</strong><small>${esc(TRACK_LABELS[item.track])} · ${esc(ago(item.at))}</small></span>
            <span class="student-checks__result"><span class="cab-chip ${item.solved ? 'cab-chip--ok' : item.partial ? 'cab-chip--plain' : 'cab-chip--warn'}">${resultOf(item)}</span>${!item.solved && item.titles[0] ? `<small>${esc(item.titles[0])}</small>` : ''}</span>${ICON.back}</button></li>`).join('')}</ul></section>` : '';
    const notes = comments.length ? `<section class="student-notes student-surface" aria-labelledby="student-notes-title"><h3 class="student-section-title" id="student-notes-title">Комментарии учителя</h3>
        <ul>${comments.map(({ key, id, completion }, index) => `<li><button type="button" class="student-entry" data-cab-entry="note-${index}" data-track="${esc(key)}" data-quest="${esc(id)}">
            <span><strong>${esc(titleOf(key, id))}</strong><span class="student-entry__note">${esc(completion.note)}</span>
            <small>${esc(TRACK_LABELS[key])} · ${esc(fmtDate(completion.at))}</small></span>${ICON.back}</button></li>`).join('')}</ul></section>` : '';
    return `${overview}<div class="student-overview-grid">${progress}${activity}</div>${notes || review ? `<div class="student-overview-grid student-overview-grid--journal">${review}${notes}</div>` : ''}`;
}

/** Цель миссии для карточки «Продолжить»: без разметки и не длиннее двух предложений. */
function shortGoal(text: string): string {
    const clean = text.replace(/[`*]/g, '').replace(/\s+/g, ' ').trim();
    const sentences = clean.match(/[^.!?]+[.!?]+/g) ?? [clean];
    const joined = sentences.slice(0, 2).join(' ').trim();
    return joined.length > 220 ? `${joined.slice(0, 217).replace(/\s+\S*$/, '')}…` : joined;
}

function attemptCode(attempt: AttemptRecord, index: number): string {
    return `<div class="cab-code"><button type="button" class="cab-btn cab-btn--ghost cab-btn--sm" data-cab-copy="${index}">${ICON.copy}<span aria-live="polite">Скопировать</span></button><pre>${esc(attempt.code)}</pre></div>`;
}

/** Два журнала возвращают записи в обратном хронологическом порядке; в старых записях нет идентификатора. */
function matchRecent(recentIndex: number, list: AttemptRecord[]): number {
    const recent = data!.recent;
    const wanted = recent[recentIndex];
    const same = (item: RecentCheck) => item.track === wanted.track && item.questId === wanted.questId && item.at === wanted.at
        && item.solved === wanted.solved && !!item.partial === !!wanted.partial && item.name === wanted.name
        && item.origin === wanted.origin && item.help === wanted.help && item.titles.length === wanted.titles.length
        && item.titles.every((title, index) => title === wanted.titles[index]);
    const hits = list.map((item, i) => same(item) ? i : -1).filter((i) => i >= 0);
    if (hits.length !== recent.filter(same).length) return -1;
    return hits[recent.slice(0, recentIndex).filter(same).length] ?? -1;
}

function renderAttempts(): string {
    if (!history) return '';
    if (history.error) return `<div class="cab-notice cab-notice--error" role="alert"><span>${esc(history.error)}</span><button type="button" class="cab-link" data-cab-history-retry>Повторить загрузку</button></div>`;
    if (!history.list) return '<p class="cab-muted">Загружаем историю…</p>';
    if (entry?.recentIndex !== undefined && !entry.chapter) {
        const index = matchRecent(entry.recentIndex, history.list);
        const item = history.list[index];
        if (!item) return '<p class="student-secondary">В истории нет подробностей этой проверки.</p>';
        if (!item.code?.trim()) return '<p class="student-secondary">Код для этой проверки не сохранён.</p>';
        return `<h4>Код на момент проверки</h4>${attemptCode(item, index)}`;
    }
    if (!history.list.length) return '<p class="cab-empty">По этой миссии проверок ещё не было.</p>';
    return `<ol class="cab-attempts">${history.list.map((attempt, index) => `<li>
        <div class="cab-attempts__row"><span class="cab-chip ${attempt.solved ? 'cab-chip--ok' : attempt.partial ? 'cab-chip--plain' : 'cab-chip--warn'}">${attempt.solved ? 'Прошла' : attempt.partial ? 'Опыт записан' : 'Не прошла'}</span>
        <span class="cab-muted">${esc(fmtDateTime(attempt.at))}</span>${attempt.titles.length ? `<span class="cab-attempts__why">${esc(attempt.titles.slice(0, 2).join('; '))}</span>` : ''}</div>
        ${attempt.code ? `<details><summary>Показать код попытки</summary>${attemptCode(attempt, index)}</details>` : ''}
    </li>`).join('')}</ol>`;
}

function renderRecord(cab: CabinetData, selected: OverviewEntry): string {
    const { track, questId, recentIndex } = selected;
    const quests = questsFor(track);
    const quest = quests.find((item) => item.id === questId);
    const check = recentIndex !== undefined ? cab.recent[recentIndex] : null;
    const context = quest ? `Миссия ${quest.number} · ${esc(quest.groupLabel)}` : 'Миссия из прежней версии курса';
    const status = quest ? questStatus(quests, { completed: doneList(track), currentId: '' }, questId) : 'locked';
    return `<div class="student-return"><button type="button" class="cab-link" data-cab-entry-back>${ICON.back}К обзору</button></div>
        <section class="student-record"><header class="student-heading"><div><h2 tabindex="-1" data-cab-record-title>${esc(quest?.title ?? questId)}</h2>
        <p class="student-next__where">${context}</p></div>${trackPicker()}</header>
        ${check ? `<section class="student-record__result"><h3>Проверка от ${esc(fmtDateTime(check.at))}</h3>
            <p class="student-verdict" data-result="${check.solved ? 'solved' : check.partial ? 'partial' : 'failed'}">${resultOf(check)}</p>
            ${check.titles.length ? `<ul class="student-feedback">${check.titles.map(title => `<li>${esc(title)}</li>`).join('')}</ul>` : ''}</section>`
            : `<section class="student-record__result"><h3>Комментарий учителя</h3><p class="student-record__note">${esc(cab.progress[track][questId]?.note ?? '')}</p></section><h3>История проверок</h3>`}
        <div data-cab-history aria-live="polite">${renderAttempts()}</div>
        ${quest ? `<div class="student-record__actions">${status !== 'locked' ? `<button type="button" class="cab-btn" data-cab-open="${track}:${esc(questId)}">${ICON.play}Открыть миссию</button>` : ''}<button type="button" class="cab-link" data-cab-record-chapter>Все миссии главы</button></div>` : ''}
        </section>`;
}

function renderMissions(cab: CabinetData): string {
    if (entry && !entry.chapter) return renderRecord(cab, entry);
    const quests = questsFor(missionTrack);
    const completed = doneList(missionTrack);
    const progress = { completed, currentId: '' };
    const groups = questGroups(quests);
    const group = groups.find((item) => item.id === openedGroup);
    const head = `<header class="student-heading"><h2 id="student-missions-title">${group ? esc(group.label) : 'Миссии'}</h2>${trackPicker()}</header>`;
    if (!group) {
        const next = nextQuest(missionTrack);
        return `${head}<ul class="student-groups student-surface" aria-labelledby="student-missions-title">${groups.map((entry) => {
            const count = entry.quests.filter((quest) => completed.includes(quest.id)).length;
            const available = entry.quests.some((quest) => questStatus(quests, progress, quest.id) === 'available');
            const label = count === entry.quests.length ? 'Пройдено' : next?.groupId === entry.id ? 'Текущая глава' : available ? 'Можно проходить' : 'Откроется позже';
            return `<li${next?.groupId === entry.id ? ' class="is-current"' : ''}><button type="button" data-cab-group="${esc(entry.id)}">
                <span><strong>${esc(entry.label)}</strong><small>${label}</small></span>
                <span class="student-count">${count} из ${entry.quests.length}</span>${ICON.back}</button></li>`;
        }).join('')}</ul>`;
    }
    const groupDone = group.quests.filter((quest) => completed.includes(quest.id)).length;
    const rows = group.quests.map((quest) => {
        const status = questStatus(quests, progress, quest.id);
        const completion = cab.progress[missionTrack][quest.id];
        const open = openedMission === quest.id;
        const state = completion ? (completion.by === 'teacher' ? 'Засчитал учитель' : `Пройдена ${fmtDate(completion.at)}`) : status === 'locked' ? 'Откроется после предыдущей' : 'Можно проходить';
        return `<li data-mission-state="${status}">
            <button type="button" class="student-missions__row" aria-expanded="${open}" data-cab-mission="${esc(quest.id)}">
                <span class="student-count">${quest.number}.</span><strong>${esc(quest.title)}</strong>
                <small>${esc(state)}</small>${ICON.back}</button>
            ${open ? `<div class="student-missions__detail">
                ${completion?.note ? `<p class="student-comment"><strong>Комментарий учителя</strong>${esc(completion.note)}</p>` : ''}
                ${status !== 'locked' ? `<button type="button" class="cab-btn cab-btn--primary cab-btn--sm" data-cab-open="${missionTrack}:${esc(quest.id)}">${ICON.play}<span>${completion ? 'Открыть ещё раз' : 'Открыть миссию'}</span></button>` : ''}
                <h4>История проверок</h4><div data-cab-history aria-live="polite">${renderAttempts()}</div></div>` : ''}
        </li>`;
    }).join('');
    return `<div class="student-return">${entry ? `<button type="button" class="cab-link" data-cab-entry-back>${ICON.back}К обзору</button>` : ''}<button type="button" class="cab-link" data-cab-group-back>${ICON.back}Все главы</button></div>
        ${head}<section class="student-surface" aria-labelledby="student-missions-title">
        <p class="student-section-title student-secondary">Пройдено ${groupDone} из ${group.quests.length} миссий</p><ol class="student-missions">${rows}</ol></section>`;
}

function renderAwards(cab: CabinetData): string {
    const list = medalList(cab);
    const points = experiencePoints(cab);
    const rank = rankFor(points);
    const seen = seenAwards(cab.user.id);
    const earned = list.filter((item) => item.earned);
    const fresh = new Set(earned.filter((item) => !seen.has(item.id)).map((item) => item.id));
    if (!getUser()?.viewAs && earned.length) {
        const ranks = Array.from({ length: rank.index + 1 }, (_, index) => `rank-${index}`);
        rememberAwards(cab.user.id, [...new Set([...seen, ...earned.map((item) => item.id), ...ranks])]);
    }
    const card = (item: (typeof list)[number]) => `<li>
        ${renderMedal({ tier: item.tier, glyph: item.glyph, earned: item.earned, fraction: item.fraction, label: item.title, size: 52 })}
        <div><strong>${esc(item.title)}</strong><p>${esc(item.text)}</p>
        <small>${fresh.has(item.id) ? 'Новая награда' : item.earned ? 'Получено' : esc(item.progress)}</small></div></li>`;
    return `<header class="student-heading"><h2>Достижения</h2></header>
        <section class="student-rank student-surface" aria-label="Ваше звание">${renderRankBadge(rank.index, 56)}<div><h3>${esc(rank.title)}</h3>
        <p>${points} ${plural(points, 'очко', 'очка', 'очков')} опыта${rank.next ? ` · До звания «${esc(rank.next.title)}» ещё ${rank.next.need}` : ' · Высшее звание'}</p></div></section>
        <details class="student-disclosure"><summary>Как начисляются очки</summary>
            <p>За пройденную миссию вы получаете одно очко. Ещё по одному — за решение без подсказки, за собственный код и за исправленную ошибку. Миссия по готовому решению засчитывается без очков опыта.</p></details>
        ${earned.length ? `<section class="student-awards student-surface"><h3 class="student-section-title">Полученные награды <span>${earned.length} из ${list.length}</span></h3><ul>${earned.map(card).join('')}</ul></section>` : ''}
        ${earned.length < list.length ? `<section class="student-awards student-surface"><h3 class="student-section-title">${earned.length ? 'Ещё можно получить' : 'Награды за занятия'}</h3><ul>${list.filter((item) => !item.earned).map(card).join('')}</ul></section>` : ''}`;
}

function renderProfile(cab: CabinetData): string {
    const user = cab.user;
    const staff = isStaffUser(user);
    return `<header class="student-heading"><h2>Профиль</h2></header>
    <div class="student-profile"><section class="student-profile__identity student-surface" aria-labelledby="cab-name-h">
        <h3 class="student-section-title" id="cab-name-h">${staff ? 'Данные аккаунта' : 'Данные ученика'}</h3>
        <div class="student-section-body">
        <dl class="student-account"><dt>Логин</dt><dd>${esc(user.login)}</dd>${cab.classGroup ? `<dt>Класс</dt><dd>${esc(cab.classGroup.name)}</dd>` : ''}</dl>
        <form class="cab-form" data-cab-name novalidate>
            <label class="cab-field"><span>${staff ? 'Имя и фамилия' : 'Фамилия и имя в журнале учителя'}</span><input class="cab-input" name="fullName" value="${esc(user.fullName)}" required autocomplete="name"></label>
            ${renderNotice('name')}
            <button type="submit" class="cab-btn">Сохранить имя</button>
        </form></div>
    </section><section class="student-profile__security student-surface" aria-labelledby="cab-pass-h"><h3 class="student-section-title" id="cab-pass-h">Смена пароля</h3>
        <div class="student-section-body">
        <form class="cab-form" data-cab-password novalidate>
            <label class="cab-field"><span>Текущий пароль</span><input class="cab-input" type="password" name="current" autocomplete="current-password" required></label>
            <label class="cab-field"><span>Новый пароль</span><input class="cab-input" type="password" name="password" autocomplete="new-password" required aria-describedby="student-password-hint"><small id="student-password-hint">Не короче 6 символов</small></label>
            <label class="cab-field"><span>Повторите новый пароль</span><input class="cab-input" type="password" name="passwordRepeat" autocomplete="new-password" required></label>
            <p class="student-secondary">После смены пароля на других устройствах нужно будет войти снова.</p>
            ${renderNotice('password')}
            <button type="submit" class="cab-btn">Сменить пароль</button>
        </form></div>
    </section><div class="student-profile__actions">
    <details class="student-disclosure student-disclosure--profile student-surface"><summary>Что сохраняется в кабинете</summary>
        <p>${staff
            ? 'Пока вы вошли в аккаунт, код ваших проверок и их результаты хранятся в этом аккаунте: их видите вы и администратор сервиса. В журнал учеников они не попадают.'
            : 'Пока вы вошли в аккаунт, код ваших попыток и результаты проверок сохраняются в журнале учителя. Без входа попытки в журнал не попадают.'}</p>
        <p>Анонимная статистика для улучшения уроков учитывает, какие миссии открывали, сколько времени они заняли и открывали ли готовое решение. Имён и кода в ней нет.</p>
        <p>Сеанс действует два часа после последнего действия. Пройденные миссии остаются в аккаунте и после выхода.</p>
    </details>
    ${getUser()?.viewAs ? '' : '<button type="button" class="cab-btn cab-btn--ghost" data-cab-logout>Выйти из аккаунта</button>'}
    </div></div>`;
}

/* ---------- Каркас ---------- */

function render(): void {
    if (!root) return;
    const user = getUser();
    const cab = data;
    let body: string;
    if (failure) {
        body = `<div class="cab-state" role="alert"><p>${esc(failure.message)}</p>${failure.expired
            ? '<button type="button" class="cab-btn cab-btn--primary" data-cab-login>Войти снова</button>'
            : '<button type="button" class="cab-btn cab-btn--primary" data-cab-retry>Попробовать ещё раз</button>'}</div>`;
    } else if (!cab) {
        body = '<div class="cab-state" role="status"><span class="cab-spinner" aria-hidden="true"></span><p>Загружаем ваш кабинет…</p></div>';
    } else if (tab === 'overview') body = renderOverview(cab);
    else if (tab === 'missions') body = renderMissions(cab);
    else if (tab === 'awards') body = renderAwards(cab);
    else body = renderProfile(cab);

    const name = cab?.user.fullName ?? user?.fullName ?? '';
    const staff = isStaffUser(user);
    const identity = [name, cab?.classGroup ? `Класс ${cab.classGroup.name}` : user?.org?.name ?? ''];
    const preview = user?.viewAs ? `<div class="cab-notice" role="status"><span>${staff ? 'Кабинет учителя' : 'Кабинет ученика'} · ${esc(name)} · только просмотр</span><button type="button" class="cab-link" data-cab-exit-view>Вернуться к себе</button></div>` : '';
    const passwordNotice = cab?.user.mustChangePassword && !user?.viewAs ? `<div class="cab-notice cab-notice--warn" role="status">${ICON.key}<span>${staff ? 'Администратор выдал вам временный пароль.' : 'Учитель выдал вам временный пароль.'} Придумайте свой в разделе «Профиль».</span><button type="button" class="cab-link" data-cab-tab="profile">Сменить</button></div>` : '';
    root.innerHTML = renderCabinetFrame({
        title: staff ? 'Моё обучение' : 'Кабинет ученика', identity, sections: TABS, active: tab, body: preview + passwordNotice + body
    });
    wire();
    if (user?.viewAs) root.querySelectorAll<HTMLInputElement>('form input, form button').forEach(control => { control.disabled = true; });
}

function loadMissionHistory(id: string): void {
    openedMission = id;
    const key = `${missionTrack}:${id}`;
    const loading = { key, list: null };
    history = loading;
    render();
    const show = (result: NonNullable<typeof history>) => {
        if (history !== loading || !root || isSessionExpired()) return;
        history = result;
        const slot = root.querySelector<HTMLElement>('[data-cab-history]');
        if (slot) slot.innerHTML = renderAttempts();
    };
    void cabinetApi.attempts(missionTrack, id).then(
        (list) => show({ key, list }),
        (error: Error) => show({ key, list: null, error: error.message })
    );
}

function returnToOverview(): void {
    if (!entry || !root) return;
    const { button, overviewTrack, scrollTop } = entry;
    entry = null;
    openedMission = null;
    openedGroup = null;
    history = null;
    missionTrack = overviewTrack;
    tab = 'overview';
    render();
    const main = root.querySelector<HTMLElement>('#cab-main')!;
    main.scrollTop = scrollTop;
    const source = Array.from(main.querySelectorAll<HTMLElement>('[data-cab-entry]')).find((el) => el.dataset.cabEntry === button);
    (source ?? main).focus({ preventScroll: true });
}

function wire(): void {
    if (!root) return;
    const panel = root;
    const formError = (form: 'name' | 'password', error: Error) => {
        if (root !== panel) return;
        message = { kind: 'error', text: error.message, form };
        render();
    };
    const on = (selector: string, handler: (node: HTMLElement, event: Event) => void) => root!.querySelectorAll<HTMLElement>(selector).forEach((node) => node.addEventListener('click', (event) => handler(node, event)));
    on('[data-cab-close]', closeStudentCabinet);
    on('[data-cab-exit-view]', () => {
        void exitStudentView().catch((error: Error) => { failure = { expired: false, message: error.message }; render(); });
    });
    on('[data-cab-retry]', () => { void load(); });
    on('[data-cab-login]', () => {
        // После нового входа кабинет открывается снова — и ученику, и учителю в «Моё обучение».
        const resume = hooks;
        closeStudentCabinet();
        openAccountPanel('login', () => { void openStudentCabinet(resume); });
    });
    on('[data-cab-tab]', (node) => {
        const next = node.dataset.cabTab as Tab;
        if (next === 'overview' && entry) { returnToOverview(); return; }
        if (entry) {
            missionTrack = entry.overviewTrack;
            entry = null;
            openedGroup = null;
            openedMission = null;
            history = null;
        }
        tab = next;
        message = null;
        render();
        if (root) focusCabinetNavigation(root);
    });
    on('[data-cab-entry]', (node) => {
        const button = node.dataset.cabEntry!;
        const track = node.dataset.track as AccountTrack;
        const questId = node.dataset.quest!;
        entry = { button, track, questId, recentIndex: button.startsWith('recent-') ? Number(button.slice(7)) : undefined,
            overviewTrack: missionTrack, scrollTop: panel.querySelector<HTMLElement>('#cab-main')!.scrollTop };
        tab = 'missions';
        missionTrack = track;
        openedGroup = questsFor(track).find((item) => item.id === questId)?.groupId ?? null;
        loadMissionHistory(questId);
        panel.querySelector<HTMLElement>('[data-cab-record-title]')?.focus();
    });
    on('[data-cab-entry-back]', returnToOverview);
    on('[data-cab-record-chapter]', () => {
        if (entry) entry.chapter = true;
        history = null;
        const id = openedMission;
        openedMission = null;
        render();
        Array.from(panel.querySelectorAll<HTMLElement>('[data-cab-mission]')).find((el) => el.dataset.cabMission === id)?.focus();
    });
    on('[data-cab-open]', (node) => {
        const [track, ...rest] = node.dataset.cabOpen!.split(':');
        closeStudentCabinet();
        hooks.openQuest(track as AccountTrack, rest.join(':'));
    });
    root.querySelector<HTMLSelectElement>('[data-cab-track]')?.addEventListener('change', (event) => {
        const track = (event.currentTarget as HTMLSelectElement).value as AccountTrack;
        if (!ACCOUNT_TRACKS.includes(track)) return;
        missionTrack = track;
        entry = null;
        if (!getUser()?.viewAs) {
            try { window.localStorage.setItem(TRACK_STORAGE_KEY, track); } catch { /* выбор действует до закрытия */ }
        }
        openedGroup = null;
        openedMission = null;
        history = null;
        render();
        root?.querySelector<HTMLElement>('[data-cab-track]')?.focus();
    });
    on('[data-cab-group]', (node) => {
        openedGroup = node.dataset.cabGroup!;
        openedMission = null;
        history = null;
        render();
        root?.querySelector<HTMLElement>('[data-cab-group-back]')?.focus();
    });
    on('[data-cab-group-back]', () => {
        const previous = openedGroup;
        openedGroup = null;
        openedMission = null;
        history = null;
        render();
        Array.from(root!.querySelectorAll<HTMLElement>('[data-cab-group]')).find((item) => item.dataset.cabGroup === previous)?.focus();
    });
    on('[data-cab-mission]', (node) => {
        const id = node.dataset.cabMission!;
        const focusRow = () => Array.from(root?.querySelectorAll<HTMLElement>('[data-cab-mission]') ?? []).find((item) => item.dataset.cabMission === id)?.focus();
        if (openedMission === id) { openedMission = null; history = null; render(); focusRow(); return; }
        loadMissionHistory(id);
        focusRow();
    });
    root.querySelector<HTMLElement>('[data-cab-history]')?.addEventListener('click', async (event) => {
        if ((event.target as HTMLElement).closest('[data-cab-history-retry]') && openedMission) {
            loadMissionHistory(openedMission);
            panel.querySelector<HTMLElement>('[data-cab-record-title], [data-cab-mission][aria-expanded="true"]')?.focus();
            return;
        }
        const node = (event.target as HTMLElement).closest<HTMLElement>('[data-cab-copy]');
        if (!node) return;
        const code = history?.list?.[Number(node.dataset.cabCopy)]?.code;
        if (!code) return;
        const label = node.querySelector('span')!;
        try { await window.navigator.clipboard.writeText(code); label.textContent = 'Скопировано'; }
        catch { label.textContent = 'Скопировать не удалось. Выделите код вручную.'; }
    });
    on('[data-cab-logout]', () => { closeStudentCabinet(); void logout(); });

    root.querySelector<HTMLFormElement>('[data-cab-name]')?.addEventListener('submit', (event) => {
        event.preventDefault();
        if (getUser()?.viewAs) return;
        const fullName = String(new FormData(event.target as HTMLFormElement).get('fullName') ?? '');
        void cabinetApi.rename(fullName).then((user) => {
            if (root !== panel) return;
            replaceUser(user);
            if (data) data.user = user;
            message = { kind: 'ok', text: 'Имя сохранено.', form: 'name' };
            render();
        }).catch((error: Error) => formError('name', error));
    });
    root.querySelector<HTMLFormElement>('[data-cab-password]')?.addEventListener('submit', (event) => {
        event.preventDefault();
        if (getUser()?.viewAs) return;
        const values = Object.fromEntries(new FormData(event.target as HTMLFormElement).entries()) as Record<string, string>;
        void changePassword(values.current, values.password, values.passwordRepeat).then(() => {
            if (root !== panel) return;
            if (data) data.user = { ...data.user, mustChangePassword: false };
            const current = getUser();
            if (current) replaceUser({ ...current, mustChangePassword: false });
            message = { kind: 'ok', text: 'Пароль изменён. На других устройствах придётся войти заново.', form: 'password' };
            render();
        }).catch((error: Error) => formError('password', error));
    });
}

async function load(): Promise<void> {
    const panel = root;
    failure = isSessionExpired() ? sessionFailure() : null;
    render();
    if (failure) return;
    try {
        const result = await cabinetApi.get();
        if (!panel || root !== panel || isSessionExpired()) return;
        data = result;
        missionTrack = continueTrack();
    } catch (error) {
        if (root !== panel) return;
        failure = isSessionExpired() || (error instanceof ApiError && error.status === 401)
            ? sessionFailure()
            : { expired: false, message: (error as Error).message };
    }
    render();
}

export function closeStudentCabinet(): void {
    entry = null;
    history = null;
    stopWatchingAccount?.();
    stopWatchingAccount = null;
    stopWatchingSession?.();
    stopWatchingSession = null;
    release?.();
    release = null;
    root?.remove();
    root = null;
}

export async function openStudentCabinet(next: Hooks): Promise<void> {
    closeStudentCabinet();
    stopWatchingAccount = onUserChange(closeStudentCabinet);
    hooks = next;
    tab = 'overview';
    openedGroup = null;
    openedMission = null;
    history = null;
    message = null;
    data = null;
    trackEvent('cabinet_open');
    root = document.createElement('div');
    root.className = 'cab-overlay';
    document.body.appendChild(root);
    bindCabinetNavigation(root);
    release = trapFocus(root, closeStudentCabinet);
    stopWatchingSession = onSessionExpired(() => {
        failure = sessionFailure();
        render();
        root?.querySelector<HTMLElement>('[data-cab-login]')?.focus();
    });
    const panel = root;
    await load();
    if (root === panel) {
        if (failure) root.querySelector<HTMLElement>('[data-cab-login], [data-cab-retry]')?.focus();
        else focusCabinetNavigation(root);
    }
}

/* ---------- Новая награда в окне успеха ---------- */

/**
 * После зачёта миссии: берёт свежий кабинет и показывает в окне успеха награды и звание, полученные только что.
 * Показанное запоминается, поэтому в разделе «Достижения» эти награды уже не «новые». Если кабинет в этом браузере
 * ещё не открывали, всё полученное раньше считается известным, и всплывает только то, что пришло этим зачётом.
 */
export async function announceAwards(host: HTMLElement): Promise<void> {
    if (getUser()?.viewAs) return;
    let cab: CabinetData;
    try { cab = await cabinetApi.get(); } catch { return; }
    const list = medalList(cab);
    const earned = list.filter((item) => item.earned);
    const rank = rankFor(experiencePoints(cab));
    const rankId = `rank-${rank.index}`;
    const seen = seenAwardsOrNull(cab.user.id);
    const known = earned.map((item) => item.id).concat(Array.from({ length: rank.index + 1 }, (_, index) => `rank-${index}`));
    if (!seen) { rememberAwards(cab.user.id, known); return; }
    const fresh = earned.filter((item) => !seen.has(item.id));
    // Звания запоминаются с 26.11.2026: если отметок о званиях ещё нет, нынешнее звание не новое.
    const ranksTracked = [...seen].some((id) => id.startsWith('rank-'));
    const newRank = ranksTracked && !seen.has(rankId) && rank.index > 0;
    rememberAwards(cab.user.id, [...new Set([...seen, ...known])]);
    const card = host.querySelector('.quest-success__card');
    if (!card || (!fresh.length && !newRank)) return;
    const block = document.createElement('div');
    block.className = 'quest-success__awards';
    block.setAttribute('role', 'status');
    block.innerHTML = `${newRank ? `<div class="quest-success__award">${renderRankBadge(rank.index, 48)}<div><b>Новое звание: ${esc(rank.title)}</b><span>За очки опыта: сами, своим кодом, исправляя ошибки.</span></div></div>` : ''}
        ${fresh.slice(0, 3).map((item) => `<div class="quest-success__award">${renderMedal({ tier: item.tier, glyph: item.glyph, earned: true, label: item.title, size: 48 })}<div><b>Новая награда: ${esc(item.title)}</b><span>${esc(item.text)}</span></div></div>`).join('')}`;
    card.querySelector('.quest-success__actions')?.before(block);
}
