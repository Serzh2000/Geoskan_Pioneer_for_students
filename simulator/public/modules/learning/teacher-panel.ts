/**
 * Кабинет учителя. Разделы:
 *  «Класс» — таблица учеников с фильтрами, сортировкой, массовыми действиями;
 *  «Таблица» — журнал ученик × миссия; «Ученик» — аккаунт, зачёты с комментарием, история попыток;
 *  «Где застревают» — сводка по проверкам с именами; «Что улучшить» — обезличенная метрика по урокам.
 * Названия миссий берутся из тех же списков, что и в режиме обучения.
 */
import {
    ACCOUNT_TRACKS, adminApi, exitStudentView, getAdminOrg, getUser, onUserChange, orgApi, setAdminOrg, teacherApi, viewAsStudent,
    type AdminOrg, type OrgData, type OrgInvite,
    type AccountTrack, type AttemptRecord, type AttemptFailure, type BulkCredentials, type CabinetData, type MetricsSummary, type Overview, type OverviewStudent,
    type QuestStats, type QuestMetrics, type StuckStudent, type FailedAttempt, type StudentDetail
} from './account.js';
import { failReasonLabel } from './check-reasons.js';
import { errorKindLabel } from './guest-session-report.js';
import { scriptErrorLabel } from '../shared/notice-messages/error-labels.js';
import { renderMedal, renderRankBadge, rankFor } from './achievement-art.js';
import { ago, downloadText, esc, fmtDate, fmtDateTime, fmtDuration, groupTheme, ICON, initials, plural, renderCalendar, TRACK_LABELS, trapFocus, completedChapters, computeAchievements, experiencePoints } from './cabinet-kit.js';
import { bindCabinetNavigation, cabinetPicker, focusCabinetNavigation, renderCabinetFrame } from './cabinet-frame.js';
import { openOwnCabinet } from './account-ui.js';
import { questGroups } from './quests.js';
import { createQuestCache, trackTotals } from './tracks.js';
import {
    countByStatus, credentialsReport, filterStudents, matrixReport, sortStudents, startOfToday, STATUS_LABELS, studentStatus, summaryReport, troubleScore, copiedShare,
    type SortKey, type StatusFilter, type StudentFilter, type StudentStatus
} from './teacher-report.js';
import { activityLine, progressStrip, shownTracks } from './teacher-roster.js';

import {
    accountAccessReport, filterSessions, sessionReport, sessionTimeline, SESSION_PAGE_SIZE,
    type AccountAccessEntry, type SessionDetail, type SessionFilters, type SessionList
} from './guest-session-report.js';

import { analysisBack, analysisMission, analysisPanel } from './admin-analytics.js';
import type { AdminAnalytics, AnalyticsProblem } from '../../../server/admin-analytics-types.js';

type View = 'analytics' | 'access' | 'sessions' | 'user-sessions' | 'class' | 'matrix' | 'student' | 'stuck' | 'improve' | 'org' | 'admin';
type Modal =
    | { kind: 'add'; mode: 'list' | 'one' }
    | { kind: 'credentials'; title: string; rows: BulkCredentials[]; skipped: { line: string; reason: string }[]; refreshError?: string }
    | { kind: 'classes' }
    | { kind: 'report'; classId: string }
    | { kind: 'rename'; id: string; fullName: string };

const questsFor = createQuestCache();
const totals = (): Record<AccountTrack, number> => trackTotals(questsFor);
const titleOf = (track: AccountTrack, id: string) => {
    const quest = questsFor(track).find((item) => item.id === id);
    return quest ? `${quest.number}. ${quest.title}` : id;
};

let root: HTMLElement | null = null;
let release: (() => void) | null = null;
let stopWatchingAccount: (() => void) | null = null;
let overview: Overview | null = null;
let view: View = 'class';
let loading = true;
let modalOpener: DOMStringMap | null = null;
let notice: { kind: 'ok' | 'error'; text: string } | null = null;
let modal: Modal | null = null;

let filter: StudentFilter = { search: '', classId: '', status: 'all' };
let sort: { key: SortKey; desc: boolean } = { key: 'name', desc: false };
let selected = new Set<string>();
let bulkDestination = '';
let bulkPending = false;

let matrixTrack: AccountTrack = 'lua';
/** Ручные раскрытия блоков в карточке ученика: ключ `${трек}:${блок}`. */
const groupOpen = new Map<string, boolean>();

let stuckTrack: AccountTrack = 'lua';
let stuckStats: QuestStats[] | null = null;
type StuckDetail = { questId: string; data?: { failures: FailedAttempt[]; stuck: StuckStudent[] }; error?: string };
let stuckDetail: StuckDetail | null = null;

let student: StudentDetail | null = null;
let studentCab: CabinetData | null = null;
let studentTrack: AccountTrack = 'lua';
type StudentSection = 'study' | 'history' | 'account';
let studentSection: StudentSection = 'study';
const STUDENT_SECTIONS: Record<StudentSection, string> = {
    study: 'Миссии', history: 'Активность и награды', account: 'Профиль и доступ'
};
type MissionReview = { track: AccountTrack; id: string; attempts: AttemptRecord[] | null; error?: string; inspectFailure: boolean };
let mission: MissionReview | null = null;
type StudentOrigin = {
    view: 'class' | 'matrix' | 'stuck'; opener: DOMStringMap; scrollTop: number; matrixLeft: number; matrixTop: number;
};
let studentOrigin: StudentOrigin | null = null;

let metrics: MetricsSummary | null | undefined;
let metricsDays = 30;
let visits: SessionList | null = null;
let visit: SessionDetail | null = null;
let visitRequest = 0;
let visitLoading = false;
let visitError = '';
let visitPage = 0;
let visitFilter: SessionFilters = { users: false };
let visitId = '';
let accessLogin = '';
let accessName = '';
let accessRows: AccountAccessEntry[] | undefined;
let accessError = '';
let accessBusy = false;

const isSessionView = (target: View) => target === 'sessions' || target === 'user-sessions';
const canInspectSessions = () => isAdmin() && !getUser()?.viewAs;
const globalReport = (target: View) => target === 'analytics' || target === 'access' || isSessionView(target);
const newAnalysis = () => ({ days: 7, query: '', userId: '', data: null as AdminAnalytics | null, error: '',
    detail: null as { problem: AnalyticsProblem; review: MissionReview } | null, scroll: 0, expanded: [] as boolean[] });
let analysis = newAnalysis();

async function loadAnalysis(days: number, query: string, userId = '') {
    if (!canInspectSessions() || view !== 'analytics') return;
    const current = analysis = { ...newAnalysis(), days, query, userId };
    render();
    try { current.data = await adminApi.analytics(days, query, userId); }
    catch (error) { current.error = (error as Error).message; }
    if (analysis === current && view === 'analytics' && canInspectSessions()) render();
}

function renderAnalysis(): string {
    const { days, query, data, error, detail } = analysis;
    if (!detail) return analysisPanel(days, query, data, error, titleOf);
    const { problem, review } = detail;
    return `${analysisBack}<section class="analysis-review">
        <h3>${esc(problem.user.fullName)} · ${analysisMission(problem, titleOf)}</h3>
        <p class="cab-muted">${esc(problem.user.login)} · ${esc(problem.user.orgName)} · Последние попытки за всё время</p>
        ${renderAttempts(review)}</section>`;
}

async function loadAnalysisAttempts(problem: AnalyticsProblem) {
    const review: MissionReview = { track: problem.track as AccountTrack, id: problem.questId, attempts: null, inspectFailure: true };
    analysis.detail = { problem, review };
    render();
    root?.querySelector<HTMLElement>('[data-act="analysis-back"]')?.focus();
    try { review.attempts = await adminApi.problemAttempts(problem); }
    catch (error) { review.error = (error as Error).message; }
    if (view === 'analytics' && canInspectSessions() && analysis.detail?.review === review) render();
}

async function analysisAction(node: HTMLElement) {
    if (!canInspectSessions()) return;
    const { act, id, index } = node.dataset;
    const { data, days, scroll, expanded } = analysis;
    if (act === 'analysis-back') {
        visitRequest++;
        view = 'analytics';
        analysis.detail = null;
        visitFilter = { users: false };
        render();
        root?.querySelectorAll('.analysis details').forEach((el, i) => el.toggleAttribute('open', expanded[i]));
        const panel = root?.querySelector<HTMLElement>('.cabt-content');
        if (panel) { panel.focus(); panel.scrollTop = scroll; }
        return;
    }
    if (view !== 'analytics') return;
    if (act === 'analysis-clear') { await loadAnalysis(days, ''); return; }
    if (!data) return;
    const person = data.matches.find(u => u.id === id) ?? data.problems.find(p => p.user.id === id)?.user;
    if (act === 'analysis-person' && person) { await loadAnalysis(days, person.login, person.id); return; }
    analysis.scroll = root?.querySelector('.cabt-content')?.scrollTop ?? 0;
    analysis.expanded = Array.from(root?.querySelectorAll('.analysis details') ?? []).map(el => el.hasAttribute('open'));
    const problem = data.problems[Number(index)];
    if (act === 'analysis-attempt' && problem) { await loadAnalysisAttempts(problem); return; }
    const slow = act === 'analysis-slow' ? data.slowStarts[Number(index)] : undefined;
    if (!slow && !(act === 'analysis-user' && person)) return;
    const owner = slow?.user ?? person;
    view = owner ? 'user-sessions' : 'sessions';
    visitFilter = { users: Boolean(owner), student: owner, fromAnalysis: true };
    visits = null;
    await loadVisits(slow?.sid);
}

async function loadVisits(id = ''): Promise<void> {
    if (!canInspectSessions() || !isSessionView(view)) return;
    const target = view;
    const panel = root;
    const request = ++visitRequest;
    const current = () => request === visitRequest && panel === root && view === target && canInspectSessions();
    visitId = id;
    visitLoading = true;
    visitError = '';
    visit = null;
    render();
    try {
        if (id) {
            const detail = await (target === 'user-sessions' ? adminApi.userSession(id) : adminApi.guestSession(id));
            if (current()) visit = detail;
        } else {
            const list = await (target === 'user-sessions' ? adminApi.userSessions() : adminApi.guestSessions());
            if (current()) { visits = list; visitPage = 0; }
        }
    } catch (error) {
        if (current()) visitError = (error as Error).message;
    } finally {
        if (current()) {
            visitLoading = false;
            render();
            if (visit) root?.querySelector<HTMLElement>('[data-guest-heading]')?.focus();
        }
    }
}

function renderVisits(): string {
    if (visitLoading) return '<div class="cab-state" role="status">Загружаем сессии…</div>';
    if (visitError) return `<div class="cab-state" role="alert"><p>${esc(visitError)}</p><button class="cab-btn" data-act="guest-refresh">Повторить</button>
        ${visitId ? '<button class="cab-link" data-act="guest-back">К списку</button>' : ''}
        ${visitFilter.student && !visitFilter.fromAnalysis ? '<button class="cab-link" data-act="session-student-back">К карточке ученика</button>' : ''}</div>`;
    if (visit) return sessionTimeline(visit, titleOf);
    return visits ? sessionReport(visits, visitPage, visitFilter) : '';
}

/** Организация учителя (команда, ссылки) и, для админа, список всех организаций. */
let orgData: OrgData | null = null;
let adminOrgs: AdminOrg[] | null = null;
let orgSearch = '';
let orgAccess = 'all';
type DirectoryOrigin = { action: 'admin-open' | 'admin-team' | 'admin-scope'; id: string; scrollTop: number };
let directoryOrigin: DirectoryOrigin | null = null;
let directoryRequest = 0;
let directoryLoad: Promise<void> | null = null;
let scopeRevision = 0;
let studentRequest = 0;
let stuckRequest = 0;
let pendingStudent: { id: string; track?: AccountTrack; mission?: string; group?: string } | null = null;
const isAdmin = () => getUser()?.role === 'admin';

/* ---------- Данные ---------- */

function say(kind: 'ok' | 'error', text: string, scroll = true): void {
    notice = { kind, text };
    render();
    // Быстрый зачёт отмечает много миссий подряд: список не должен прыгать к сообщению наверху.
    if (scroll) root?.querySelector('.cabt-notice')?.scrollIntoView({ block: 'nearest' });
}

async function guard(action: () => Promise<void>): Promise<void> {
    const panel = root;
    const scope = scopeRevision;
    try { await action(); } catch (error) {
        if (panel && root === panel && scope === scopeRevision) say('error', (error as Error).message);
    }
}

async function loadOrg(): Promise<void> {
    const revision = scopeRevision;
    const panel = root;
    await guard(async () => {
        const data = await orgApi.get();
        if (panel === root && revision === scopeRevision) { orgData = data; render(); }
    });
}

function loadAdminOrgs(): Promise<void> {
    if (directoryLoad) {
        if (view === 'admin') render();
        return directoryLoad;
    }
    const panel = root;
    const request = ++directoryRequest;
    directoryLoad = guard(async () => {
        const result = await adminApi.orgs();
        if (panel === root && request === directoryRequest) adminOrgs = result;
    }).finally(() => {
        if (panel === root && request === directoryRequest) {
            directoryLoad = null;
            render();
        }
    });
    if (view === 'admin') render();
    return directoryLoad;
}

/** Ссылка, которую учитель отправляет ученикам или коллегам: открывает сайт и показывает приглашение. */
const inviteLink = (invite: OrgInvite) => `${window.location.origin}${window.location.pathname}?join=${encodeURIComponent(invite.token)}`;

async function refresh(): Promise<void> {
    const panel = root;
    const revision = scopeRevision;
    const next = await teacherApi.overview();
    if (!panel || root !== panel || revision !== scopeRevision) return;
    overview = next;
    selected = new Set([...selected].filter((id) => next.students.some((item) => item.id === id)));
}

async function loadClass(): Promise<void> {
    const panel = root;
    const revision = scopeRevision;
    const requestedView = view;
    loading = true;
    notice = null;
    render();
    try {
        await refresh();
    } catch (error) {
        if (root === panel && revision === scopeRevision) notice = { kind: 'error', text: (error as Error).message };
    } finally {
        if (root === panel && revision === scopeRevision) {
            loading = false;
            render();
            if (view === requestedView) {
                if (overview && root) focusCabinetNavigation(root);
                else root?.querySelector<HTMLElement>('[data-act="retry-class"]')?.focus();
            }
        }
    }
}

async function switchOrganization(id: string | null, destination?: 'class' | 'org'): Promise<void> {
    setAdminOrg(id);
    const revision = ++scopeRevision;
    if (destination) view = destination;
    else if (view === 'student') view = 'class';
    overview = null;
    orgData = null;
    student = null;
    studentCab = null;
    stuckStats = null;
    stuckDetail = null;
    pendingStudent = null;
    studentOrigin = null;
    mission = null;
    metrics = undefined;
    selected.clear();
    filter = { search: '', classId: '', status: 'all' };
    bulkDestination = '';
    modal = null;
    await loadClass();
    if (!root || revision !== scopeRevision || !overview) return;
    if (view === 'org' && id !== '*') await loadOrg();
    if (view === 'stuck') await loadStuck();
    if (view === 'improve') await loadMetrics();
}

function setClassFilter(classId: string): void {
    if (classId === filter.classId) return;
    filter = { ...filter, classId };
    selected.clear();
    bulkDestination = '';
}

async function showCredentials(panel: HTMLElement | null, credentials: Extract<Modal, { kind: 'credentials' }>): Promise<void> {
    if (!panel || root !== panel) return;
    notice = null;
    modal = credentials;
    render();
    try {
        await refresh();
        // The list is already up to date in memory. Keep the open password dialog and its focus intact.
        if (root === panel && !modal) render();
    } catch (error) {
        if (root !== panel) return;
        const errorText = `Не удалось обновить список учеников. ${(error as Error).message}`;
        credentials.refreshError = errorText;
        if (modal === credentials) {
            const status = root.querySelector<HTMLElement>('[data-credentials-status]');
            if (status) status.textContent = errorText;
        }
        notice = { kind: 'error', text: errorText };
        if (!modal) render();
    }
}

const className = (classId: string | null) => overview?.classes.find((item) => item.id === classId)?.name ?? '';
const lastSeen = (item: OverviewStudent) => Math.max(item.lastActiveAt ?? 0, item.lastAttemptAt ?? 0) || null;

function focusChapter(key: string): void {
    const button = Array.from(root?.querySelectorAll<HTMLElement>('[data-act="group-toggle"]') ?? []).find(el => el.dataset.group === key);
    button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: 'nearest' });
}

function returnToRegister(): void {
    const origin = studentOrigin;
    view = origin?.view ?? 'class';
    studentOrigin = null;
    pendingStudent = null;
    studentRequest++;
    mission = null;
    student = null;
    studentCab = null;
    notice = null;
    render();
    if (!root) return;
    const pane = root.querySelector<HTMLElement>('.cabt-content');
    const matrix = root.querySelector<HTMLElement>('.cabt-matrixwrap');
    if (pane && origin) pane.scrollTop = origin.scrollTop;
    if (matrix && origin) { matrix.scrollLeft = origin.matrixLeft; matrix.scrollTop = origin.matrixTop; }
    const button = origin && [...root.querySelectorAll<HTMLElement>('[data-act="open-student"],[data-act="matrix-help"]')].find(el =>
        el.dataset.act === origin.opener.act && el.dataset.id === origin.opener.id && el.dataset.track === origin.opener.track &&
        el.dataset.group === origin.opener.group && el.dataset.mission === origin.opener.mission);
    if (button) button.focus({ preventScroll: true });
    else focusCabinetNavigation(root);
}

async function openStudent(id: string, track?: AccountTrack, missionId?: string, groupId?: string): Promise<void> {
    pendingStudent = { id, track, mission: missionId, group: groupId };
    const request = ++studentRequest;
    const revision = scopeRevision;
    const panel = root;
    notice = null;
    view = 'student';
    student = null;
    studentCab = null;
    mission = null;
    groupOpen.clear();
    studentSection = 'study';
    render();
    const current = () => panel === root && revision === scopeRevision && request === studentRequest && view === 'student';
    try {
        const [detail, cab] = await Promise.all([teacherApi.get(id), teacherApi.studentActivity(id)]);
        if (!current()) return;
        student = detail;
        studentCab = cab;
        const summary = overview?.students.find((item) => item.id === id);
        studentTrack = track ?? summary?.stuck?.track ?? cab.recent[0]?.track ?? (ACCOUNT_TRACKS.find((key) => detail.counts[key] > 0) ?? 'lua');
        const groups = questGroups(questsFor(studentTrack));
        const chapter = groupId ?? groups.find(group => group.quests.some(quest => quest.id === missionId))?.id;
        if (chapter) {
            for (const group of groups) groupOpen.set(`${studentTrack}:${group.id}`, group.id === chapter);
        }
        if (missionId) await openMission(studentTrack, missionId, true);
        else {
            render();
            if (chapter) focusChapter(`${studentTrack}:${chapter}`);
            else root?.querySelector<HTMLElement>('[data-student-name]')?.focus({ preventScroll: true });
        }
    } catch (error) {
        if (current()) say('error', (error as Error).message);
    }
}

async function loadMissionAttempts(review: MissionReview): Promise<void> {
    if (!student) return;
    const panel = root, scope = scopeRevision, owner = student.id;
    const current = () => panel === root && scope === scopeRevision && view === 'student' && student?.id === owner && mission === review;
    try {
        const list = await teacherApi.studentAttempts(owner, review.track, review.id);
        if (!current()) return;
        review.attempts = list;
    } catch (error) {
        if (!current()) return;
        review.error = (error as Error).message || 'Ошибка загрузки';
    }
    const list = root?.querySelector<HTMLElement>('[data-attempt-list]');
    if (list) list.innerHTML = renderAttempts(review);
}

async function openMission(track: AccountTrack, id: string, inspectFailure = false): Promise<void> {
    if (!student) return;
    const review: MissionReview = { track, id, attempts: null, inspectFailure };
    studentSection = 'study';
    mission = review;
    render();
    const heading = root?.querySelector<HTMLElement>('[data-mission-review] h4');
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: 'nearest' });
    await loadMissionAttempts(review);
}

async function loadStuck(): Promise<void> {
    const request = ++stuckRequest;
    stuckStats = null;
    stuckDetail = null;
    render();
    const revision = scopeRevision, track = stuckTrack, classId = filter.classId;
    const panel = root;
    const current = () => panel === root && revision === scopeRevision && request === stuckRequest && view === 'stuck';
    try {
        const stats = await teacherApi.attempts(track, classId);
        if (current()) { stuckStats = stats; render(); }
    } catch (error) {
        if (current()) say('error', (error as Error).message);
    }
}

async function loadMetrics(): Promise<void> {
    metrics = undefined;
    render();
    const revision = scopeRevision, days = metricsDays;
    const panel = root;
    await guard(async () => {
        const result = await teacherApi.metrics(days);
        if (panel === root && revision === scopeRevision && days === metricsDays) { metrics = result; render(); }
    });
}

function pendingSection(label: string): string {
    if (notice?.kind === 'error') return '<div class="cab-state"><button type="button" class="cab-btn cab-btn--ghost" data-act="retry-section">Повторить загрузку</button></div>';
    return `<div class="cab-state" role="status"><span class="cab-spinner" aria-hidden="true"></span><p>${label}</p></div>`;
}

/* ---------- Класс ---------- */

const STATUS_ORDER: StudentStatus[] = ['stuck', 'today', 'active', 'away', 'new'];
const SORT_FIELDS: [SortKey, string][] = [
    ['name', 'Ученик'], ['class', 'Класс'], ...ACCOUNT_TRACKS.map((track): [SortKey, string] => [track, TRACK_LABELS[track]]), ['seen', 'Активность']
];

function renderSearch(reset = false): string {
    return `<div class="cabt-search">
        <label class="cab-field"><span>Поиск</span><input class="cab-input" type="search" placeholder="Имя или логин" value="${esc(filter.search)}" data-keep="search" data-filter="search"></label>
        ${reset ? `<button type="button" class="cab-btn cab-btn--ghost cab-btn--sm" data-act="reset-search"${filter.search ? '' : ' disabled'}>Сбросить</button>` : ''}
    </div>`;
}

function journalRows(ov: Overview, search = '', classId = filter.classId): OverviewStudent[] {
    return sortStudents(filterStudents(ov.students, { classId, search, status: 'all' }), 'name', false, ov.classes);
}

/** Пометка под именем — только у того, кому нужна помощь; остальные состояния видны по фильтрам и дате входа. */
function stuckMark(item: OverviewStudent): string {
    if (studentStatus(item) !== 'stuck' || !item.stuck) return '';
    const { track, questId, fails } = item.stuck;
    return `<button type="button" class="cabt-stuckmark" data-act="open-student" data-id="${item.id}" data-track="${track}" data-mission="${esc(questId)}" title="${esc(titleOf(track, questId))}">Застрял: ${TRACK_LABELS[track]} ${esc(titleOf(track, questId).split('.')[0])}, ${fails} ${plural(fails, 'попытка', 'попытки', 'попыток')}</button>`;
}

function renderClass(ov: Overview): string {
    const candidates = filterStudents(ov.students, { ...filter, status: 'all' });
    const counts = countByStatus(candidates);
    const rows = sortStudents(filterStudents(ov.students, filter), sort.key, sort.desc, ov.classes);
    const all = rows.length > 0 && rows.every((item) => selected.has(item.id));
    const tracks = shownTracks(ov.students);
    const fields = SORT_FIELDS.filter(([key]) => (key === 'class' ? ov.classes.length > 0 : !(ACCOUNT_TRACKS as readonly string[]).includes(key) || (tracks as string[]).includes(key)));
    const th = (key: SortKey, label: string) => `<th scope="col" class="cabt-col-${key}" aria-sort="${sort.key === key ? (sort.desc ? 'descending' : 'ascending') : 'none'}"><button type="button" class="cabt-sort" data-act="sort" data-key="${key}">${label}${sort.key === key ? (sort.desc ? ICON.sortDown : ICON.sortUp) : ''}</button></th>`;
    const progress = (item: OverviewStudent) => {
        const started = tracks.filter(key => item.counts[key] || item.stuck?.track === key);
        return started.length ? started.map(key => `<div class="cabt-track-summary"><span>${TRACK_LABELS[key]}</span>${progressStrip(item, key, questsFor(key))}</div>`).join('')
            : '<span class="cab-muted">Пока нет зачётов</span>';
    };
    const bulk = selected.size ? `<div class="cabt-bulk" role="region" aria-label="Действия с выбранными учениками">
            <strong>Выбрано: ${selected.size}</strong>
            <label class="cabt-inline"><span class="cab-sr">Класс для переноса</span><select class="cab-input cab-input--sm" data-bulk-class${bulkPending ? ' disabled' : ''}><option value="">Куда перенести?</option><option value="none"${bulkDestination === 'none' ? ' selected' : ''}>Без класса</option>${ov.classes.map((item) => `<option value="${item.id}"${bulkDestination === item.id ? ' selected' : ''}>${esc(item.name)}</option>`).join('')}</select></label>
            <button type="button" class="cab-btn cab-btn--ghost cab-btn--sm" data-act="bulk-move"${!bulkDestination || bulkPending ? ' disabled' : ''}>Перенести</button>
            <button type="button" class="cab-btn cab-btn--ghost cab-btn--sm" data-act="bulk-reset"${bulkPending ? ' disabled' : ''}>${ICON.key}<span>Выдать новые пароли</span></button>
            <button type="button" class="cab-link" data-act="clear-selection">Снять выбор</button>
        </div>` : '';
    const activeFilters = Boolean(filter.search.trim() || filter.classId || filter.status !== 'all');
    const title = '<div class="cabt-pagehead"><h3 id="cabt-register-title">Ученики</h3><button type="button" class="cab-btn cab-btn--primary" data-act="add-open">' + ICON.plus + '<span>Добавить учеников</span></button></div>';
    if (!ov.students.length) return title + '<section class="cabt-blank"><h4>В журнале пока нет учеников</h4><p>Добавьте первого ученика или вставьте список класса. Для самостоятельной регистрации отправьте ссылку из раздела организации.</p></section>';
    const classLabel = filter.classId === 'none' ? 'Без класса' : className(filter.classId) || 'Все классы';
    const statusLabel = filter.status === 'all' ? `Все состояния (${candidates.length})` : `${STATUS_LABELS[filter.status]} (${counts[filter.status]})`;
    const classStudents = filterStudents(ov.students, { classId: filter.classId, search: '', status: 'all' });
    const today = startOfToday(Date.now());
    const activeToday = classStudents.filter(item => (lastSeen(item) ?? 0) >= today).length;
    const needHelp = classStudents.filter(item => item.stuck).length;
    return `<section class="cabt-register-page" aria-labelledby="cabt-register-title">${title}
        <dl class="cabt-class-summary cabt-summary-grid" aria-label="Сводка · ${esc(classLabel)}">
            <div><dt>Учеников ${filter.classId && filter.classId !== 'none' ? 'в классе' : 'в списке'}</dt><dd>${classStudents.length}</dd></div>
            <div><dt>Активны сегодня</dt><dd>${activeToday}</dd></div>
            <div${needHelp ? ' class="has-attention"' : ''}><dt>Нужна помощь</dt><dd>${needHelp}</dd></div>
        </dl>
        <div class="cabt-surface">
        <div class="cabt-roster-tools" role="group" aria-label="Поиск и фильтры учеников">
            ${renderSearch()}
            <label class="cab-field"><span>Класс</span>${cabinetPicker(`<select class="cab-input" data-filter="classId" data-keep="roster-class">
                <option value="">Все классы</option><option value="none"${filter.classId === 'none' ? ' selected' : ''}>Без класса</option>
                ${ov.classes.map((item) => `<option value="${esc(item.id)}"${filter.classId === item.id ? ' selected' : ''}>${esc(item.name)}</option>`).join('')}</select>`, classLabel)}</label>
            <label class="cab-field"><span>Состояние</span>${cabinetPicker(`<select class="cab-input" data-filter="status" data-keep="roster-status">
                <option value="all">Все состояния (${candidates.length})</option>${STATUS_ORDER.map(key => `<option value="${key}"${filter.status === key ? ' selected' : ''}>${STATUS_LABELS[key]} (${counts[key]})</option>`).join('')}</select>`, statusLabel)}</label>
        </div>
        <div class="cabt-register-meta"><span aria-live="polite">Показано ${rows.length} из ${ov.students.length}</span>
            ${activeFilters ? '<button class="cab-link" type="button" data-act="reset-filters">Сбросить фильтры</button>' : ''}
            <label class="cabt-sort-by"><span>Порядок</span><select class="cab-input cab-input--sm" data-card-sort data-keep="card-sort">
                ${fields.map(([key, label]) => [false, true].map((desc) => `<option value="${key}:${desc}"${sort.key === key && sort.desc === desc ? ' selected' : ''}>${label} ${desc ? '↓' : '↑'}</option>`).join('')).join('')}
            </select></label></div>
        ${bulk}
        ${rows.length ? `<div class="cabt-register-wrap"><table class="cabt-register"><caption class="cab-sr">Журнал учеников</caption>
            <thead><tr><th scope="col" class="cabt-check"><input type="checkbox" data-act="toggle-all" aria-label="Выбрать всех показанных"${all ? ' checked' : ''}></th>
                ${th('name', 'Ученик')}${ov.classes.length ? th('class', 'Класс') : ''}<th scope="col">Зачтённые миссии</th>${th('seen', 'Активность')}</tr></thead>
            <tbody>${rows.map((item) => `<tr class="${selected.has(item.id) ? 'is-selected' : ''}">
                <td class="cabt-check"><input type="checkbox" data-act="toggle-row" data-id="${item.id}" aria-label="Выбрать: ${esc(item.fullName)}"${selected.has(item.id) ? ' checked' : ''}></td>
                <td class="cabt-register-name"><div><button type="button" class="cabt-name" data-act="open-student" data-id="${item.id}"><span class="cab-avatar cab-avatar--sm" aria-hidden="true">${esc(initials(item.fullName))}</span><span><strong>${esc(item.fullName)}</strong><small>${esc(item.login)}</small></span></button><button type="button" class="cab-btn cab-btn--ghost cab-btn--icon cabt-rename" data-act="rename-student" data-id="${item.id}" aria-label="Изменить имя: ${esc(item.fullName)}" title="Изменить имя">${ICON.edit}</button></div>${stuckMark(item)}</td>
                ${ov.classes.length ? `<td data-label="Класс">${esc(className(item.classId) || 'Без класса')}</td>` : ''}
                <td data-label="Зачтённые миссии">${progress(item)}</td><td data-label="Активность">${lastSeen(item) ? esc(ago(lastSeen(item))) : 'Ещё не заходил'}</td></tr>`).join('')}</tbody></table></div>`
            : '<section class="cabt-blank"><h4>Ученики не найдены</h4><p>Измените поиск, класс или состояние.</p></section>'}
        </div>${activityLine(ov)}</section>`;

}

/* ---------- Таблица ученик × миссия ---------- */

function renderMatrix(ov: Overview): string {
    const quests = questsFor(matrixTrack);
    const rows = journalRows(ov, filter.search);
    const classSize = filter.search.trim() ? journalRows(ov).length : rows.length;
    const groups = questGroups(quests);
    const seg = ACCOUNT_TRACKS.map((key) => `<button type="button" role="tab" class="cab-seg__btn${key === matrixTrack ? ' is-active' : ''}" aria-selected="${key === matrixTrack}" data-act="matrix-track" data-track="${key}">${TRACK_LABELS[key]}</button>`).join('');
    const head = groups.map((group) => `<th scope="col" class="cabt-g-head"><span class="cabt-g-label">${esc(group.label)}</span><span class="cabt-g-total">${group.quests.length} ${plural(group.quests.length, 'миссия', 'миссии', 'миссий')}</span></th>`).join('');
    const body = rows.map((item) => {
        const done = new Set(item.done[matrixTrack]);
        const cells = groups.map((group) => {
            const count = group.quests.filter((quest) => done.has(quest.id)).length;
            const stuck = item.stuck?.track === matrixTrack && group.quests.some((quest) => quest.id === item.stuck!.questId);
            const percent = Math.round((count / group.quests.length) * 100);
            const state = count === group.quests.length ? 'пройден целиком' : stuck ? 'застрял' : count ? 'в процессе' : 'не начат';
            const label = esc(`${item.fullName} · ${group.label}, ${count} из ${group.quests.length}, ${state}`);
            return `<td class="cabt-g-cell${count === group.quests.length ? ' is-done' : ''}${stuck ? ' is-stuck' : ''}${count === 0 ? ' is-empty' : ''}" style="--f:${percent}%">
                <button type="button" data-act="open-student" data-id="${esc(item.id)}" data-track="${matrixTrack}" data-group="${esc(group.id)}"${stuck ? ` data-mission="${esc(item.stuck!.questId)}"` : ''} aria-label="${label}" title="${label}">${stuck ? ICON.alert : count === group.quests.length ? ICON.check : ''}<b>${count || ''}</b></button></td>`;
        }).join('');
        return `<tr><th scope="row" class="cabt-g-name"><button type="button" class="cabt-link" data-act="open-student" data-id="${item.id}" data-track="${matrixTrack}">${esc(item.fullName)}</button></th>${cells}</tr>`;
    }).join('');
    const foot = rows.length > 1 ? `<tr class="cabt-g-avg"><th scope="row" class="cabt-g-name">${rows.length < classSize ? 'По найденным' : 'Весь класс'}</th>${groups.map((group) => {
        const total = rows.length * group.quests.length;
        const count = rows.reduce((sum, item) => { const done = new Set(item.done[matrixTrack]); return sum + group.quests.filter((quest) => done.has(quest.id)).length; }, 0);
        return `<td><span>${Math.round((count / Math.max(1, total)) * 100)}%</span></td>`;
    }).join('')}</tr>` : '';
    const help = rows.flatMap(item => {
        const stuck = item.stuck;
        if (!stuck || stuck.track !== matrixTrack) return [];
        const quest = quests.find(q => q.id === stuck.questId);
        return [`<li><button type="button" data-act="matrix-help" data-id="${esc(item.id)}" data-track="${matrixTrack}" data-mission="${esc(stuck.questId)}"${quest ? ` data-group="${esc(quest.groupId)}"` : ''}>
            <strong>${esc(item.fullName)}</strong><span>${esc(quest?.title ?? stuck.questId)}</span>
            <small>${stuck.fails} ${plural(stuck.fails, 'попытка', 'попытки', 'попыток')} подряд без зачёта</small></button></li>`];
    });
    return `<section class="cabt-journal" aria-labelledby="cabt-journal-title">
        <div class="cabt-pagehead"><h3 id="cabt-journal-title">Журнал миссий</h3></div>
        <div class="cabt-journal-tools cabt-surface">
            <div class="cab-field"><span>Курс</span><div class="cab-seg" role="tablist" aria-label="Язык">${seg}</div></div>
            <label class="cab-field"><span>Класс</span><select class="cab-input" data-filter="classId" data-keep="matrix-class">
            <option value="">Все классы</option><option value="none"${filter.classId === 'none' ? ' selected' : ''}>Без класса</option>${ov.classes.map(item => `<option value="${esc(item.id)}"${filter.classId === item.id ? ' selected' : ''}>${esc(item.name)}</option>`).join('')}</select></label>${renderSearch(Boolean(filter.search))}
        </div>
        <div class="cabt-journal-layout"><div class="cabt-journal-sheet cabt-surface">
            <div class="cabt-journal-key"><span class="cabt-count" aria-live="polite">Строк: ${rows.length} из ${classSize}</span>
            <div class="cabt-legend">${[['is-done','Глава пройдена'],['is-part','Частично'],['is-stuck','Застрял'],['','Не начата']].map(([state,label]) => `<span><i class="cabt-key ${state}" aria-hidden="true"></i>${label}</span>`).join('')}</div></div>
            ${rows.length ? `<div class="cabt-tablewrap cabt-matrixwrap" role="region" aria-label="Успеваемость по главам" tabindex="0"><table class="cabt-gm" style="--chapters:${groups.length}"><caption class="cab-sr">Зачтённые миссии по главам · ${TRACK_LABELS[matrixTrack]}</caption><thead><tr><th class="cabt-g-name" scope="col">Ученик</th>${head}</tr></thead><tbody>${body}</tbody>${foot ? `<tfoot>${foot}</tfoot>` : ''}</table></div>`
                : '<section class="cabt-blank"><h4>Ученики не найдены</h4><p>Измените поиск или выберите другой класс.</p></section>'}
        </div>${help.length ? `<aside class="cabt-journal-help cabt-surface" aria-labelledby="cabt-journal-help"><header><h4 id="cabt-journal-help">Нужна помощь</h4><span>${help.length}</span></header><ul>${help.join('')}</ul></aside>` : ''}</div></section>`;
}

/* ---------- Ученик ---------- */

function renderAttempts(review: MissionReview): string {
    if (review.error) return `<div class="cabt-attempt-error" role="alert"><p>Не удалось загрузить попытки. ${esc(review.error)}</p><button type="button" class="cab-link" data-act="retry-attempts">Попробовать ещё раз</button></div>`;
    if (!review.attempts) return '<p class="cab-muted" role="status">Загружаем попытки…</p>';
    if (!review.attempts.length) return '<p class="cab-empty">Ученик ещё не запускал проверку этой миссии.</p>';
    const failed = review.inspectFailure ? review.attempts.find(attempt => !attempt.solved && !attempt.partial) : undefined;
    const renderAttempt = (attempt: AttemptRecord) => `<li class="cabt-attempt">
        <div class="cab-attempts__row"><strong class="cabt-attempt-result ${attempt.solved ? 'is-ok' : attempt.partial ? '' : 'is-failed'}">${attempt.solved ? 'Миссия зачтена' : attempt.partial ? 'Промежуточный опыт' : 'Проверка не пройдена'}</strong>
        <time class="cab-muted" datetime="${new Date(attempt.at).toISOString()}">${fmtDateTime(attempt.at)}</time></div>
        ${attempt.origin ? `<small class="cab-muted">${({ ref: 'Готовое решение', starter: 'Стартовый код', own: 'Код ученика', none: 'Пустая программа' })[attempt.origin] ?? ''}</small>` : ''}
        ${attempt.titles.length ? `<ul class="cabt-attempt-issues">${attempt.titles.map((title, index) => `<li>${esc(title)}${attempt.reasons?.[index] ? `<small>${esc(attempt.reasons[index]!)}</small>` : ''}</li>`).join('')}</ul>` : ''}
        ${attempt.code ? `<details class="cabt-attempt-code"${attempt === failed ? ' open' : ''}><summary>Код попытки</summary><pre class="cab-code-pre">${esc(attempt.code)}</pre></details>` : '<small class="cab-muted">Код этой попытки не записан.</small>'}
    </li>`;
    const list = review.attempts;
    const visible = failed && list.indexOf(failed) >= 3 ? list.indexOf(failed) + 1 : 3;
    return `<ol class="cab-attempts">${list.slice(0, visible).map(renderAttempt).join('')}</ol>${list.length > visible ? `<details class="cabt-earlier"><summary>Предыдущие попытки (${list.length - visible})</summary><ol class="cab-attempts">${list.slice(visible).map(renderAttempt).join('')}</ol></details>` : ''}`;
}

function renderStudent(): string {
    const backLabel = studentOrigin?.view === 'matrix' ? 'К журналу миссий' : studentOrigin?.view === 'stuck' ? 'К трудным миссиям' : 'К ученикам';
    const back = `<button type="button" class="cabt-student-back cab-link" data-act="student-back">${ICON.back}<span>${backLabel}</span></button>`;
    if (!student) return back + pendingSection('Загружаем ученика…');
    const s = student;
    const summary = overview?.students.find((item) => item.id === s.id);
    const quests = questsFor(studentTrack);
    const seg = ACCOUNT_TRACKS.map((key) => `<button type="button" role="tab" class="cab-seg__btn${key === studentTrack ? ' is-active' : ''}" aria-selected="${key === studentTrack}" data-act="student-track" data-track="${key}">${TRACK_LABELS[key]} <span class="cab-num">${s.counts[key]}/${totals()[key]}</span></button>`).join('');
    const trackDone = quests.filter((quest) => s.progress[studentTrack][quest.id]);
    const nextQuestItem = quests.find((quest) => !s.progress[studentTrack][quest.id]);
    const lastDoneAt = trackDone.reduce((max, quest) => Math.max(max, s.progress[studentTrack][quest.id].at), 0);
    const manualCount = trackDone.filter((quest) => s.progress[studentTrack][quest.id].by === 'teacher').length;
    const trackPercent = Math.round((trackDone.length / Math.max(1, quests.length)) * 100);
    const totalDone = ACCOUNT_TRACKS.reduce((sum, key) => sum + s.counts[key], 0);
    const lastCheck = studentCab?.recent[0];
    const stuck = summary?.stuck;
    const hasWork = totalDone > 0 || Boolean((summary?.attemptsTotal ?? 0) || studentCab?.stats.attempts || stuck || lastCheck);
    const focus = stuck ?? lastCheck;
    const hero = `<section class="cabt-shero" aria-label="Итог по языку ${TRACK_LABELS[studentTrack]}">
        <div class="cabt-shero__text">
            <h4>Зачтено ${trackDone.length} из ${quests.length}</h4><progress class="cabt-track-progress" aria-label="Зачтённые миссии, ${trackPercent}%" max="${quests.length}" value="${trackDone.length}"></progress>
            <p class="cab-muted">${!hasWork ? 'Здесь появится прогресс после первой проверки или зачёта.' : lastDoneAt ? `Самостоятельно: ${trackDone.length - manualCount} · вручную: ${manualCount} · последний зачёт ${esc(fmtDate(lastDoneAt))}` : 'По этому языку зачётов пока нет.'}</p>
        </div>
        ${nextQuestItem && nextQuestItem.id !== mission?.id ? `<button type="button" class="cab-link cabt-study-next" data-act="mission" data-track="${studentTrack}" data-mission="${esc(nextQuestItem.id)}">${hasWork ? 'Следующая миссия' : 'Первая миссия'} · ${nextQuestItem.number}. ${esc(nextQuestItem.title)}</button>` : ''}
    </section>`;

    const groups = questGroups(quests).map((group, groupIndex) => {
        const theme = groupTheme(group.label, groupIndex);
        const doneCount = group.quests.filter((quest) => s.progress[studentTrack][quest.id]).length;
        const complete = doneCount === group.quests.length;
        const hasNext = nextQuestItem ? group.quests.some((quest) => quest.id === nextQuestItem.id) : false;
        const key = `${studentTrack}:${group.id}`;
        const needsHelp = stuck?.track === studentTrack && group.quests.some(quest => quest.id === stuck.questId);
        const open = groupOpen.get(key) ?? (needsHelp || hasNext);
        const tiles = open ? `<div class="cabt-tiles">${group.quests.map((quest) => {
            const completion = s.progress[studentTrack][quest.id];
            const active = mission?.track === studentTrack && mission.id === quest.id;
            const stuck = summary?.stuck?.track === studentTrack && summary.stuck.questId === quest.id;
            const isNext = !completion && nextQuestItem?.id === quest.id;
            const sub = completion ? (completion.by === 'teacher' ? 'Засчитана вами' : `Пройдена ${fmtDate(completion.at)}`) : stuck ? `Застрял · ${summary!.stuck!.fails} ${plural(summary!.stuck!.fails, 'попытка', 'попытки', 'попыток')}` : isNext ? 'Дальше' : 'Не пройдена';
            const quick = `<button type="button" class="cabt-quick${completion ? ' is-on' : ''}" data-act="quick-mark" data-track="${studentTrack}" data-mission="${esc(quest.id)}" data-done="${completion ? '0' : '1'}" aria-label="${completion ? 'Снять зачёт' : 'Засчитать'}: ${esc(quest.title)}" title="${completion ? 'Снять зачёт' : 'Засчитать вручную'}">${ICON.check}</button>`;
            return `<div class="cabt-tilewrap"><button type="button" class="cabt-tile${completion ? ' is-done' : ''}${completion?.by === 'teacher' ? ' is-manual' : ''}${stuck ? ' is-stuck' : ''}${isNext ? ' is-next' : ''}${active ? ' is-active' : ''}" data-act="mission" data-track="${studentTrack}" data-mission="${esc(quest.id)}" aria-pressed="${active}">
                <span class="cabt-tile__mark" aria-hidden="true">${quest.number}</span>
                <span class="cabt-tile__body"><span class="cabt-tile__title">${esc(quest.title)}</span><span class="cabt-tile__sub">${esc(sub)}${completion?.note ? ' · Есть комментарий' : ''}</span></span>
                </button>${quick}</div>`;
        }).join('')}</div>` : '';
        const bulk = open ? `<details class="cabt-chapter-actions"><summary>Зачёт главы</summary><div class="cabt-sgroup__bulk">${complete ? '' : `<button type="button" class="cab-btn cab-btn--ghost cab-btn--sm" data-act="group-mark" data-group="${esc(group.id)}" data-done="1">${ICON.check}<span>Засчитать все миссии (${group.quests.length - doneCount})</span></button>`}${doneCount ? `<button type="button" class="cab-link" data-act="group-mark" data-group="${esc(group.id)}" data-done="0">Снять все зачёты</button>` : ''}</div></details>` : '';
        return `<section class="cab-group cabt-sgroup${complete ? ' is-complete' : ''}${open ? ' is-open' : ''}" data-theme="${theme.id}" style="--g-hue:${theme.hue}">
            <button type="button" class="cab-group__head cabt-sgroup__toggle" data-act="group-toggle" data-group="${esc(key)}" aria-expanded="${open}">
                <span class="cab-group__badge" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${complete ? ICON.check.replace(/<svg[^>]*>|<\/svg>/g, '') : theme.art}</svg></span>
                <span class="cab-group__titles"><strong>${esc(group.label)}</strong><span class="cab-num">${doneCount} из ${group.quests.length}${complete ? ' · глава пройдена' : needsHelp ? ' · нужна помощь' : ''}</span></span>
                <span class="cab-meter cab-group__meter" aria-hidden="true"><i style="width:${Math.round((doneCount / group.quests.length) * 100)}%"></i></span>
                <span class="cabt-sgroup__chev" aria-hidden="true"></span>
            </button>
            ${tiles}${bulk}</section>`;
    }).join('');

    let detail = '';
    if (mission && mission.track === studentTrack) {
        const quest = quests.find((item) => item.id === mission!.id);
        const completion = s.progress[studentTrack][mission.id];
        detail = `<section class="cabt-detail cabt-review" data-mission-review="${esc(mission.id)}" aria-labelledby="cabt-review-h">
            <header><div><p class="cabt-review-path">${esc(TRACK_LABELS[studentTrack])}${quest ? ` · ${esc(quest.groupLabel)}` : ''}</p><h4 id="cabt-review-h" tabindex="-1">${esc(titleOf(studentTrack, mission.id))}</h4></div>
            <span class="cab-chip ${completion ? 'cab-chip--ok' : 'cab-chip--plain'}">${completion ? `${completion.by === 'teacher' ? 'Засчитана вами' : 'Прошёл сам'} · ${fmtDate(completion.at)}` : 'Не пройдена'}</span></header>
            <div class="cabt-review-history"><h5>Попытки ученика</h5><div data-attempt-list>${renderAttempts(mission)}</div></div>
            <details class="cabt-mark-details"><summary>Ручной зачёт и комментарий</summary>
            <form class="cab-form" data-form="mark">
                <label class="cab-field"><span>Комментарий к зачёту</span><textarea class="cab-input" name="note" rows="2" maxlength="400" placeholder="Например: объяснил устно у доски. Ученик увидит это в своём кабинете.">${esc(completion?.note ?? '')}</textarea></label>
                <div class="cab-actions">
                    ${completion
                        ? `<button type="submit" class="cab-btn cab-btn--primary cab-btn--sm" data-mark="keep">Сохранить комментарий</button><button type="submit" class="cab-btn cab-btn--ghost cab-btn--sm cab-danger" data-mark="undo">Снять зачёт</button>`
                        : `<button type="submit" class="cab-btn cab-btn--primary cab-btn--sm" data-mark="done">${ICON.check}<span>Засчитать вручную</span></button>`}
                </div>
            </form></details>
        </section>`;
    }

    const status = summary ? studentStatus(summary) : 'new';
    const seen = summary ? lastSeen(summary) : s.lastActiveAt;
    return `<div class="cabt-student">
        ${back}
        <header class="cabt-student__head cabt-surface">
            <div class="cabt-student__who"><span class="cab-avatar" aria-hidden="true">${esc(initials(s.fullName))}</span>
                <div><h3 data-student-name tabindex="-1">${esc(s.fullName)}</h3><p class="cab-muted">${esc(s.login)} · ${s.classId ? esc(className(s.classId)) : 'Без класса'} · ${seen ? `активность ${esc(ago(seen))}` : 'входов ещё не было'}</p></div></div>
            <span class="cab-chip cab-chip--${status === 'stuck' ? 'danger' : status === 'away' ? 'warn' : status === 'today' ? 'ok' : 'plain'}">${STATUS_LABELS[status]}</span>
            ${canInspectSessions() ? '<button type="button" class="cab-btn cab-btn--ghost cab-btn--sm" data-act="student-sessions">Сессии ученика</button>' : ''}
            <div class="cab-seg cabt-student-nav" role="group" aria-label="Карточка ученика">
                ${(Object.entries(STUDENT_SECTIONS) as [StudentSection, string][]).map(([section, label]) =>
                    `<button type="button" class="cab-seg__btn${studentSection === section ? ' is-active' : ''}" data-act="student-section" data-section="${section}" aria-pressed="${studentSection === section}" aria-controls="cabt-student-${section}">${label}</button>`).join('')}
            </div>
        </header>
        <section class="cabt-student-section cabt-student__main" id="cabt-student-study" data-student-section="study" aria-label="Миссии"${studentSection === 'study' ? '' : ' hidden'}>
            ${focus && (mission?.id !== focus.questId || mission?.track !== focus.track) ? `<div class="cabt-study-focus${stuck ? ' is-stuck' : ''}">
                <div><strong>${stuck ? 'Нужна помощь' : 'Последняя проверка'}</strong>
                    <p class="cab-muted">${esc(titleOf(focus.track, focus.questId))} · ${TRACK_LABELS[focus.track]}${stuck ? ` · ${stuck.fails} ${plural(stuck.fails, 'попытка', 'попытки', 'попыток')} без зачёта` : lastCheck?.solved ? ' · пройдена' : ' · не пройдена'}</p></div>
                <button type="button" class="cab-btn cab-btn--${stuck ? 'primary' : 'ghost'} cab-btn--sm" data-act="mission" data-track="${focus.track}" data-mission="${esc(focus.questId)}"${stuck ? ' data-inspect-failure' : ''}>${stuck ? 'Разобрать попытки' : 'Открыть проверку'}</button>
            </div>` : !hasWork ? '<p class="cabt-study-empty">Ученик ещё не отправлял решения и не получил зачётов.</p>' : ''}
            <div class="cab-seg" role="tablist" aria-label="Язык">${seg}</div>
            ${hero}
            ${detail}
            <h4 class="cabt-chapters-title">Главы</h4>
            ${groups}
        </section>
        <section class="cabt-student-section cabt-student-settings" id="cabt-student-account" data-student-section="account" aria-label="Профиль и доступ"${studentSection === 'account' ? '' : ' hidden'}>
                <details class="cabt-profile" data-student-settings${studentSection === 'account' ? ' open' : ''}><summary>Настройки аккаунта</summary>
                <form class="cab-block cab-form" data-form="account" aria-labelledby="cabt-acc-h">
                    <h3 id="cabt-acc-h">Данные ученика</h3>
                    <p class="cab-muted">Аккаунт создан ${fmtDate(s.createdAt)}</p>
                    <label class="cab-field"><span>Имя или ник</span><input class="cab-input" name="fullName" value="${esc(s.fullName)}" required></label>
                    <label class="cab-field"><span>Логин</span><input class="cab-input" name="login" value="${esc(s.login)}" required autocomplete="off"></label>
                    <label class="cab-field"><span>Класс</span><select class="cab-input" name="classId"><option value="">Без класса</option>${(overview?.classes ?? []).map((item) => `<option value="${item.id}"${s.classId === item.id ? ' selected' : ''}>${esc(item.name)}</option>`).join('')}</select></label>
                    <label class="cab-field"><span>Заметка об ученике</span><textarea class="cab-input" name="note" rows="3" maxlength="400" placeholder="Для преподавателей организации">${esc(s.note)}</textarea></label>
                    <label class="cab-field"><span>Новый пароль ученика</span><input class="cab-input" name="password" type="password" placeholder="Оставить текущий пароль" autocomplete="new-password"><small>Заполните только для смены пароля.</small></label>
                    <button type="submit" class="cab-btn cab-btn--primary cab-btn--sm">Сохранить</button>
                </form>
                </details>
                <details class="cabt-profile cabt-profile-actions"><summary>Управление доступом</summary><div class="cab-block">
                    <button type="button" class="cab-btn cab-btn--ghost cab-btn--sm" data-act="view-as" title="Открыть обучение и кабинет глазами ученика. Пароль не нужен, ничего не сохраняется.">${ICON.eye}<span>Смотреть как ученик</span></button>
                    <button type="button" class="cab-btn cab-btn--ghost cab-btn--sm" data-act="reset-one">${ICON.key}<span>Выдать новый пароль</span></button>
                </div></details>
                <details class="cabt-profile cabt-profile-actions"><summary>Удаление аккаунта</summary><div class="cab-block cabt-danger-zone">
                    <p class="cab-muted">Прогресс и история попыток будут удалены вместе с аккаунтом.</p>
                    <button type="button" class="cab-btn cab-btn--ghost cab-btn--sm cab-danger" data-act="delete-student">Удалить аккаунт</button>
                </div></details>
        </section>
        <section class="cabt-student-section cabt-student-history" id="cabt-student-history" data-student-section="history" aria-label="Активность и награды"${studentSection === 'history' ? '' : ' hidden'}>
                ${studentCab ? `<section class="cab-block" aria-labelledby="cabt-act-h"><h3 id="cabt-act-h">Активность</h3>${hasWork ? renderCalendar(studentCab.activity.days, studentCab.activity.today) : '<p class="cab-muted">Учебной активности пока нет.</p>'}
                    <p class="cab-hint">Проверок: ${studentCab.stats.attempts}, из них прошли ${studentCab.stats.solvedChecks}. Лучшая серия: ${studentCab.activity.best} ${plural(studentCab.activity.best, 'день', 'дня', 'дней')}.</p>
                    ${lastCheck ? `<h4>Недавние проверки</h4><ul class="cabt-student-recent">${studentCab.recent.slice(0, 5).map(check =>
                        `<li><button type="button" class="cab-link" data-act="mission" data-track="${check.track}" data-mission="${esc(check.questId)}">${esc(titleOf(check.track, check.questId))}</button>
                        <span class="cab-muted">${TRACK_LABELS[check.track]} · ${check.solved ? 'Пройдена' : 'Не пройдена'} · ${fmtDate(check.at)}</span></li>`).join('')}</ul>` : ''}
                </section>` : ''}
                ${studentCab ? (() => {
                    const list = computeAchievements(studentCab, totals(), completedChapters(studentCab, questsFor));
                    const done = ACCOUNT_TRACKS.reduce((sum, key) => sum + Object.keys(studentCab!.progress[key]).length, 0);
                    const points = experiencePoints(studentCab);
                    const rank = rankFor(points);
                    const earned = list.filter((item) => item.earned);
                    const honest = studentCab.stats.honest;
                    return `<section class="cab-block cabt-awards" aria-labelledby="cabt-awd-h"><h3 id="cabt-awd-h">Звание и награды</h3>
                        <div class="cab-rank cab-rank--compact">${renderRankBadge(rank.index, 44)}<div><strong>${esc(rank.title)}</strong><span class="cab-muted">${done} ${plural(done, 'миссия', 'миссии', 'миссий')} · ${points} ${plural(points, 'очко', 'очка', 'очков')} опыта · наград ${earned.length} из ${list.length}</span></div></div>
                        ${honest ? `<p class="cab-hint">С новыми проверками: сам, без подсказки — ${honest.solvedNoHelp}; исправил свою ошибку — ${honest.solvedAfterFix}; своим кодом — ${honest.solvedOwn}; по показанному решению — ${honest.solvedWithSolution}.</p>` : ''}
                        <details class="cabt-all-awards"><summary>Все награды (${list.length})</summary><div class="cabt-medals">${list.map((item) => `<span class="cabt-medal${item.earned ? ' is-earned' : ''}" title="${esc(item.title)}: ${item.earned ? 'получено' : item.progress}">${renderMedal({ tier: item.tier, glyph: item.glyph, earned: item.earned, fraction: item.fraction, label: `${item.title}: ${item.earned ? 'получено' : item.progress}`, size: 46 })}</span>`).join('')}</div></details></section>`;
                })() : ''}
        </section>
    </div>`;
}

/* ---------- Где застревают ---------- */

/** Ошибка программы из истории проверок: что объяснил словарь (или сообщение без объяснения), строка и текст интерпретатора. */
function attemptFailureLine(failure: AttemptFailure | undefined): string {
    if (!failure) return '';
    const where = failure.line ? ` (строка ${failure.line})` : '';
    return `<div class="cabt-failure__error">${esc(failure.id ? `Ошибка программы${where}: ${scriptErrorLabel(failure.id)}` : `Ошибка программы без объяснения${where}: ${failure.message}`)}</div>`;
}

function renderStuck(): string {
    const seg = ACCOUNT_TRACKS.map((key) => `<button type="button" role="tab" class="cab-seg__btn${key === stuckTrack ? ' is-active' : ''}" aria-selected="${key === stuckTrack}" data-act="stuck-track" data-track="${key}">${TRACK_LABELS[key]}</button>`).join('');
    // Сверху миссии с наибольшим числом настоящих ошибок; обязательные промежуточные опыты в счёт не идут.
    const rows = [...(stuckStats ?? [])].sort((a, b) => b.failures - a.failures || b.attempts - a.attempts);
    const table = stuckStats === null ? pendingSection('Загружаем…')
        : rows.length ? `<div class="cabt-tablewrap"><table class="cabt-table cabt-table--plain"><thead><tr><th scope="col">Миссия</th><th scope="col" title="Все запуски проверки">Проверок</th><th scope="col" title="Верные промежуточные опыты миссий из нескольких запусков: ошибкой не считаются">Опытов</th><th scope="col" title="Проверки, которые не засчитаны и не были верным промежуточным опытом">Ошибок</th><th scope="col">Решили</th><th scope="col" title="Сколько ошибок в среднем было до зачёта">Ошибок до зачёта</th><th scope="col">Частые замечания</th></tr></thead><tbody>${rows.map((row) => `
            <tr class="${stuckDetail?.questId === row.questId ? 'is-selected' : ''}"><td><button type="button" class="cabt-link" data-act="stuck-quest" data-mission="${esc(row.questId)}">${esc(titleOf(stuckTrack, row.questId))}</button></td>
            <td class="cab-num">${row.attempts}</td><td class="cab-num">${row.partial || '—'}</td><td class="cab-num">${row.failures}</td><td class="cab-num">${row.studentsSolved} из ${row.students}</td><td class="cab-num">${row.avgFailsToSolve ?? '—'}</td>
            <td>${row.topIssues.map((issue) => `${esc(issue.title)} <span class="cab-muted">×${issue.count}</span>`).join('<br>') || '—'}</td></tr>`).join('')}</tbody></table></div>`
            : '<p class="cab-empty">Проверок пока нет. Данные появятся, когда ученики с аккаунтом начнут проходить миссии.</p>';
    const detail = stuckDetail ? `<section class="cab-block cabt-detail" aria-label="Разбор миссии">
        <h3 tabindex="-1" data-stuck-heading>${esc(titleOf(stuckTrack, stuckDetail.questId))}</h3>
        ${stuckDetail.error ? `<p role="alert">Не удалось загрузить разбор. ${esc(stuckDetail.error)}</p><button type="button" class="cab-link" data-act="stuck-quest" data-mission="${esc(stuckDetail.questId)}">Попробовать ещё раз</button>` : !stuckDetail.data ? '<p class="cab-muted" role="status">Загружаем попытки…</p>' : `
        ${stuckDetail.data.stuck.length ? `<h5>Кто сейчас застрял</h5><ul class="cabt-stucklist">${stuckDetail.data.stuck.map((item) => `<li><button type="button" class="cabt-link" data-act="open-student" data-id="${item.userId}" data-track="${stuckTrack}" data-mission="${esc(stuckDetail!.questId)}">${esc(item.name)}</button> <span class="cab-muted">${item.fails} ${plural(item.fails, 'проверка', 'проверки', 'проверок')} без зачёта, последняя ${esc(ago(item.lastAt))}</span></li>`).join('')}</ul>` : '<p class="cab-muted">Сейчас на этой миссии никто не застрял.</p>'}
        <h5>Последние неудачные попытки</h5>
        ${stuckDetail.data.failures.map((item) => `<div class="cabt-failure"><div class="cab-muted">${esc(item.name)} · ${fmtDateTime(item.at)} · ${esc(item.titles.join('; ') || 'без замечаний')}</div>${attemptFailureLine(item.failure)}<pre class="cab-code-pre">${esc(item.code || '(код не передан)')}</pre></div>`).join('') || '<p class="cab-empty">Неудачных попыток нет.</p>'}`}
    </section>` : '';
    return `<section class="cabt-difficult" aria-labelledby="cabt-difficult-title">
        <div class="cabt-pagehead"><div><h3 id="cabt-difficult-title">Трудные миссии</h3><p>Выберите миссию, чтобы разобрать попытки учеников и посмотреть их код.</p></div></div>
        <div class="cabt-surface">
            <div class="cabt-journal-tools"><div class="cab-field"><span>Курс</span><div class="cab-seg" role="tablist" aria-label="Язык">${seg}</div></div>
            <label class="cab-field"><span>Класс</span><select class="cab-input" data-filter="classId" data-reload="stuck"><option value="">Все классы</option><option value="none"${filter.classId === 'none' ? ' selected' : ''}>Без класса</option>${(overview?.classes ?? []).map((item) => `<option value="${item.id}"${filter.classId === item.id ? ' selected' : ''}>${esc(item.name)}</option>`).join('')}</select></label></div>
            ${table}
        </div>${detail}
    </section>`;
}

/* ---------- Что улучшить ---------- */

/** Клетка «Почему не проходит»: самая частая причина неудачи, самая частая ошибка программы и число проверок, которые не запустились. */
function whyNotPassed(row: QuestMetrics): string {
    const top = row.failReasons?.[0];
    const script = row.scriptErrors?.[0];
    const lines = [top ? `${esc(failReasonLabel(top.reason))} · ${top.count}` : '', script ? `${esc(scriptErrorLabel(script.reason))} · ${script.count}` : '',
        row.blocked ? `не запустились · ${row.blocked}` : ''].filter(Boolean);
    return lines.length ? lines.map((line) => `<div>${line}</div>`).join('') : '—';
}

/** Ошибки программ за период: объяснённые словарём — по категориям, остальные — одной суммой (их шаблоны видит только администратор). */
function scriptErrorList(errors: Record<string, number> | undefined): string {
    const entries = Object.entries(errors ?? {}).sort((a, b) => b[1] - a[1]);
    const explained = entries.filter(([category]) => !/\.other(?:\.|$)/.test(category)).slice(0, 5);
    const other = entries.filter(([category]) => /\.other(?:\.|$)/.test(category)).reduce((sum, [, count]) => sum + count, 0);
    if (!explained.length && !other) return '';
    return `<section class="cab-block" aria-labelledby="cabt-script-h"><h3 id="cabt-script-h">Ошибки в программах</h3>
            <p class="cab-muted">Из-за чего останавливались программы учеников — на миссиях и в свободном полёте. Ошибка без понятного объяснения оставляет ученика наедине с техническим текстом.</p>
            ${explained.length ? `<ol class="cabt-worst">${explained.map(([category, count]) => `<li><div><strong>${esc(scriptErrorLabel(category))}</strong></div>
                <span class="cabt-score" title="Сколько раз программа остановилась с этой ошибкой">${count}</span></li>`).join('')}</ol>` : ''}
            ${other ? `<p class="cab-muted">Без объяснения — ${other}. Какие это ошибки, видно в аналитике администратора.</p>` : ''}
            </section>`;
}

function renderImprove(): string {
    const periods = [7, 30, 90].map((days) => `<button type="button" class="cab-seg__btn${metricsDays === days ? ' is-active' : ''}" role="tab" aria-selected="${metricsDays === days}" data-act="metrics-days" data-days="${days}">${days} дн.</button>`).join('');
    let body: string;
    if (metrics === undefined) body = pendingSection('Считаем…');
    else if (metrics === null || metrics.events === 0) body = '<section class="cabt-blank"><h4>За этот период нет данных</h4><p>Здесь появится статистика после того, как ученики начнут открывать и проходить миссии.</p></section>';
    else {
        const m = metrics;
        const scored = m.quests.map((row) => ({ row, score: troubleScore(row) }));
        const worst = scored.filter((item) => item.score !== null && item.score > 0).sort((a, b) => b.score! - a.score!).slice(0, 5);
        const roles = (['guest', 'student', 'teacher'] as const).map((key) => ({ key, label: { guest: 'гости', student: 'ученики', teacher: 'учителя' }[key], count: m.roles[key] ?? 0 })).filter((item) => item.count);
        const sorted = [...scored].sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.row.opens - a.row.opens);
        const copied = m.quests.map((row) => ({ row, share: copiedShare(row) })).filter((item) => item.share !== null && item.share > 0)
            .sort((a, b) => b.share! - a.share! || b.row.passes - a.row.passes).slice(0, 5);
        const checked = m.quests.reduce((sum, row) => ({ passes: sum.passes + row.passes, shown: sum.shown + row.passShown, own: sum.own + row.passOwn, first: sum.first + row.passFirstTry }), { passes: 0, shown: 0, own: 0, first: 0 });
        // Запуски программ по языкам (виден и свободный полёт), время загрузки страницы и ошибки браузера — из всех вкладок за период.
        const runs = Object.entries(m.runs ?? {}).filter(([, count]) => count)
            .map(([track, count]) => `${TRACK_LABELS[track as AccountTrack] ?? track} — ${count}`).join(', ');
        const errors = Object.entries(m.errors ?? {}).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([label, count]) => `${errorKindLabel(label)} — ${count}`).join(', ');
        const load = m.loadMs?.count ? `Страница открывалась медиану ${fmtDuration(Math.round(m.loadMs.median / 1000))}, медленнее — до ${fmtDuration(Math.round(m.loadMs.p95 / 1000))} (95% случаев).` : '';
        body = `<dl class="cabt-summary-grid" aria-label="Активность за ${m.days} ${plural(m.days, 'день', 'дня', 'дней')}">
                <div><dt>Вкладок с работой в симуляторе</dt><dd>${m.sessions}</dd></div>
                <div><dt>Открытий карты заданий</dt><dd>${m.mapOpens}</dd></div>
                <div><dt>Открытий кабинета</dt><dd>${m.cabinetOpens}</dd></div>
            </dl>
            ${runs || errors || load || roles.length ? `<p class="cabt-improve-activity cab-muted">${[roles.length ? `Запуски по ролям: ${roles.map((item) => `${item.label} — ${item.count}`).join(', ')}.` : '', runs ? `Запуски программ: ${esc(runs)}.` : '', load, errors ? `Ошибки в браузере: ${esc(errors)}.` : ''].filter(Boolean).join(' ')}</p>` : ''}
            ${scriptErrorList(m.scriptErrors)}
            <div class="cabt-improve-grid">
            <section class="cab-block" aria-labelledby="cabt-worst-h"><h3 id="cabt-worst-h">Что стоит переписать в первую очередь</h3>
            ${worst.length ? `<ol class="cabt-worst">${worst.map(({ row, score }) => `<li><div><strong>${TRACK_LABELS[row.track]} · ${esc(titleOf(row.track, row.questId))}</strong>
                <p class="cab-muted">Открывали ${row.opens} ${plural(row.opens, 'раз', 'раза', 'раз')}, ушли без зачёта ${row.leaves}, подсказку открывали ${row.hints}. ${row.medianLeaveSeconds !== null ? `Уходят обычно через ${fmtDuration(row.medianLeaveSeconds)}.` : ''}</p></div>
                <span class="cabt-score" title="Чем выше, тем чаще миссию бросают или просят подсказку">${score}</span></li>`).join('')}</ol>` : '<p class="cab-muted">Пока ни одна миссия не выделяется: данных мало или все справляются.</p>'}
            </section>
            <section class="cab-block" aria-labelledby="cabt-copy-h"><h3 id="cabt-copy-h">Где берут готовое решение</h3>
            ${checked.passes ? `<p class="cab-muted">Зачётов по проверкам: ${checked.passes}. После «Показать решение» — ${checked.shown}, своим кодом (не эталон и не заготовка) — ${checked.own}, с первой проверки без показа решения — ${checked.first}.</p>` : ''}
            ${copied.length ? `<ol class="cabt-worst">${copied.map(({ row, share }) => `<li><div><strong>${TRACK_LABELS[row.track]} · ${esc(titleOf(row.track, row.questId))}</strong>
                <p class="cab-muted">Зачётов ${row.passes}, из них после показа решения ${row.passShown}; решение открывали ${row.solutionOpens} ${plural(row.solutionOpens, 'раз', 'раза', 'раз')}, неудачных проверок ${row.fails}.</p></div>
                <span class="cabt-score" title="Доля зачётов после «Показать решение», %">${share}%</span></li>`).join('')}</ol>` : '<p class="cab-muted">Пока не видно: нужно хотя бы три зачёта на миссии после обновления метрики.</p>'}
            </section></div>
            <section class="cab-block" aria-labelledby="cabt-all-h"><h3 id="cabt-all-h">Все миссии</h3>
            <div class="cabt-tablewrap"><table class="cabt-table cabt-table--plain"><thead><tr><th scope="col">Миссия</th><th scope="col">Открытий</th><th scope="col">Подсказки</th><th scope="col" title="Неверных ответов на вопрос перед проверкой из всех ответов">Прогноз: ошибок</th><th scope="col">Решение показано</th><th scope="col">Прошли</th><th scope="col">Своим кодом</th><th scope="col">Ушли</th><th scope="col" title="Самая частая категория первого замечания, самая частая ошибка программы и сколько проверок не запустились из-за пустой программы или нехватки блоков">Почему не проходит</th><th scope="col">Время до зачёта</th><th scope="col">Время до ухода</th><th scope="col">Трудность</th></tr></thead>
            <tbody>${sorted.map(({ row, score }) => `<tr><td>${TRACK_LABELS[row.track]} · ${esc(titleOf(row.track, row.questId))}</td><td class="cab-num">${row.opens}</td><td class="cab-num">${row.hints}</td><td class="cab-num">${row.predictRight + row.predictWrong ? `${row.predictWrong} из ${row.predictRight + row.predictWrong}` : '—'}</td><td class="cab-num">${row.solutionOpens}</td><td class="cab-num">${row.done}</td><td class="cab-num">${row.passOwn}</td><td class="cab-num">${row.leaves}</td><td>${whyNotPassed(row)}</td><td class="cab-num">${fmtDuration(row.medianDoneSeconds)}</td><td class="cab-num">${fmtDuration(row.medianLeaveSeconds)}</td><td class="cab-num">${score === null ? '<span class="cab-muted" title="Меньше трёх открытий">мало данных</span>' : score}</td></tr>`).join('')}</tbody></table></div></section>
            <p class="cab-hint">Метрика анонимна: в ней нет имён, логинов и кода, только название события, миссия, время и случайный номер вкладки; о проверке — исход, совпал ли код с эталоном или заготовкой и показывали ли решение (сам код и текст замечаний не передаются). «Почему не проходит» — категория первого замечания неудачной проверки (не взлетел, не долетел, ошибка запуска), самая частая ошибка программы и сколько раз проверка не запустилась. «Ошибки в программах» — категория ошибки Lua или Python: какая запись словаря объяснила её ученику. «Трудность» — доля тех, кто ушёл без зачёта, плюс доля открывших подсказку; для миссий, открытых меньше трёх раз, не считается.</p>`;
    }
    return `<section class="cabt-improve" aria-labelledby="cabt-improve-title"><div class="cabt-pagehead"><h3 id="cabt-improve-title">Анализ заданий</h3>
        <div class="cab-field"><span>Период</span><div class="cab-seg" role="tablist" aria-label="Период">${periods}</div></div></div>${body}</section>`;
}

/* ---------- Окна ---------- */

function renderModal(): string {
    if (!modal) return '';
    const frame = (title: string, content: string, wide = false) => `<div class="cab-modal-back" data-act="modal-backdrop"><div class="cab-modal${wide ? ' cab-modal--wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
        <header><h3>${esc(title)}</h3><button type="button" class="cab-btn cab-btn--ghost cab-btn--icon" data-act="modal-close" data-cab-modal-close aria-label="Закрыть окно">${ICON.close}</button></header>${content}</div></div>`;
    const home = isAdmin() && getAdminOrg() === '*' ? getUser()?.org : undefined;
    const destination = home ? `<p class="cab-hint">Организация для создания: <strong>${esc(home.name)}</strong></p>` : '';
    if (modal.kind === 'add') {
        const classes = (overview?.classes ?? []).filter(item => !home || item.orgId === home.id);
        const classOptions = classes.map(item => `<option value="${esc(item.id)}"${filter.classId === item.id ? ' selected' : ''}>${esc(item.name)}</option>`).join('');
        return frame('Добавить учеников', `${destination}
            <div class="cab-seg" role="tablist" aria-label="Способ">
                <button type="button" role="tab" class="cab-seg__btn${modal.mode === 'list' ? ' is-active' : ''}" aria-selected="${modal.mode === 'list'}" data-act="add-mode" data-mode="list">Списком</button>
                <button type="button" role="tab" class="cab-seg__btn${modal.mode === 'one' ? ' is-active' : ''}" aria-selected="${modal.mode === 'one'}" data-act="add-mode" data-mode="one">Одного</button></div>
            ${modal.mode === 'list' ? `<form class="cab-form" data-form="bulk">
                <label class="cab-field"><span>Имена или ники, по одному в строке</span><textarea class="cab-input" name="names" rows="8" required placeholder="Иванов Иван&#10;Петрова Мария&#10;Сидоров Алексей" data-autofocus></textarea><small>Логины (ivanov.ivan) и временные пароли придумает сервер. До 100 человек за раз. Пароли покажутся один раз: скачайте или распечатайте их.</small></label>
                <label class="cab-field"><span>Класс</span><select class="cab-input" name="classId"><option value="">Без класса</option>${classOptions}</select></label>
                <button type="submit" class="cab-btn cab-btn--primary">Создать аккаунты</button></form>`
            : `<form class="cab-form" data-form="one">
                <label class="cab-field"><span>Имя или ник</span><input class="cab-input" name="fullName" required data-autofocus></label>
                <label class="cab-field"><span>Логин</span><input class="cab-input" name="login" required autocomplete="off"><small>Латинские буквы, цифры, точка, дефис, подчёркивание; от 3 символов</small></label>
                <label class="cab-field"><span>Пароль</span><input class="cab-input" name="password" required autocomplete="new-password"><small>Не короче 6 символов</small></label>
                <label class="cab-field"><span>Класс</span><select class="cab-input" name="classId"><option value="">Без класса</option>${classOptions}</select></label>
                <button type="submit" class="cab-btn cab-btn--primary">Создать</button></form>`}`);
    }
    if (modal.kind === 'rename') {
        return frame('Изменить имя', `<form class="cab-form" data-form="rename" data-id="${modal.id}">
            <label class="cab-field"><span>Имя или ник ученика</span><input class="cab-input" name="fullName" value="${esc(modal.fullName)}" required maxlength="100" autocomplete="off" data-autofocus><small>Фамилия и имя полностью. Логин и пароль не меняются, прогресс и история сохраняются.</small></label>
            <div class="cab-form__row"><button type="submit" class="cab-btn cab-btn--primary">Сохранить</button><button type="button" class="cab-btn cab-btn--ghost" data-act="modal-close">Отмена</button></div></form>`);
    }
    if (modal.kind === 'credentials') {
        return frame(modal.title, `
            <p class="cab-lead">Пароли показываются только сейчас, потом их нельзя будет узнать: на сервере хранится лишь хеш. Ученик должен сменить временный пароль при первом входе.</p>
            <div class="cabt-tablewrap"><table class="cabt-table cabt-table--plain"><thead><tr><th scope="col">Имя</th><th scope="col">Логин</th><th scope="col">Пароль</th></tr></thead><tbody>${modal.rows.map((row) => `<tr><td>${esc(row.fullName)}</td><td><code>${esc(row.login)}</code></td><td><code>${esc(row.password)}</code></td></tr>`).join('')}</tbody></table></div>
            ${modal.skipped.length ? `<div class="cab-notice cab-notice--warn" role="status"><span>Не созданы: ${modal.skipped.map((item) => `«${esc(item.line)}» — ${esc(item.reason)}`).join('; ')}</span></div>` : ''}
            <div class="cab-actions"><button type="button" class="cab-btn cab-btn--primary" data-act="csv-credentials" data-autofocus>${ICON.download}<span>Скачать CSV</span></button><button type="button" class="cab-btn cab-btn--ghost" data-act="print-credentials">${ICON.print}<span>Распечатать листки</span></button></div>
            <p class="cab-hint" role="status" data-credentials-status>${esc(modal.refreshError ?? '')}</p>`, true);
    }
    if (modal.kind === 'classes') {
        const list = overview?.classes ?? [];
        return frame('Классы', `
            ${list.length ? `<ul class="cabt-classes">${list.map((item) => `<li><form class="cabt-classrow" data-form="class-rename" data-id="${item.id}"><label class="cab-sr" for="cls-${item.id}">Название класса</label><input id="cls-${item.id}" class="cab-input cab-input--sm" name="name" value="${esc(item.name)}" required maxlength="40"><span class="cab-muted">${item.count ?? 0} ${plural(item.count ?? 0, 'ученик', 'ученика', 'учеников')}</span><button type="submit" class="cab-btn cab-btn--ghost cab-btn--sm">Переименовать</button><button type="button" class="cab-btn cab-btn--ghost cab-btn--sm cab-danger" data-act="class-delete" data-id="${item.id}">Удалить</button></form></li>`).join('')}</ul>` : '<p class="cab-empty">Классов пока нет. Создайте первый: например «8А» или «Кружок, пятница».</p>'}
            <form class="cab-form cabt-classnew" data-form="class-add">${destination}<label class="cab-field"><span>Новый класс</span><input class="cab-input" name="name" required maxlength="40" placeholder="8А" data-autofocus></label><button type="submit" class="cab-btn cab-btn--primary">${ICON.plus}<span>Создать класс</span></button></form>
            <p class="cab-hint">Удаление класса не удаляет учеников: они остаются без класса.</p>`);
    }
    const reportClass = modal.classId;
    const rowCount = overview ? journalRows(overview, '', reportClass).length : 0;
    return frame('Отчёты CSV', `
        <label class="cab-field"><span>Кого включить в отчёт</span><select class="cab-input" data-report-class data-keep="report-class">
            <option value="">Все классы</option><option value="none"${reportClass === 'none' ? ' selected' : ''}>Без класса</option>
            ${(overview?.classes ?? []).map(item => `<option value="${esc(item.id)}"${reportClass === item.id ? ' selected' : ''}>${esc(item.name)}</option>`).join('')}</select></label>
        <p class="cab-hint" role="status">В отчёте ${rowCount} ${plural(rowCount, 'ученик', 'ученика', 'учеников')}. Файл можно открыть в Excel или Google Таблицах.</p>
        <div class="cabt-reports">
            <button type="button" class="cab-btn cab-btn--primary" data-act="csv-summary">${ICON.download}<span>Скачать сводку по всем языкам</span></button>
            <h4>Журнал по миссиям</h4>
            ${ACCOUNT_TRACKS.map((key) => `<button type="button" class="cab-btn cab-btn--ghost" data-act="csv-matrix" data-track="${key}">${ICON.download}<span>${TRACK_LABELS[key]}</span></button>`).join('')}
        </div>`);

}

/* ---------- Каркас ---------- */

const TABS: Array<{ id: View; label: string }> = [
    { id: 'class', label: 'Ученики' }, { id: 'matrix', label: 'Журнал миссий' }, { id: 'stuck', label: 'Трудные миссии' }, { id: 'improve', label: 'Анализ заданий' },
    { id: 'org', label: 'Команда и ссылки' }
];
/** Вкладки: у админа ещё «Организации» (все, кого он видит). */
function tabsFor(): Array<{ id: View; label: string }> {
    if (!isAdmin()) return TABS;
    const tabs: Array<{ id: View; label: string }> = [...TABS, { id: 'admin', label: 'Организации' }];
    if (canInspectSessions()) tabs.push(
        { id: 'analytics', label: 'Аналитика' },
        { id: 'sessions', label: 'Анонимные сессии' }, { id: 'user-sessions', label: 'Сессии пользователей' }, { id: 'access', label: 'Входы в аккаунт' }
    );
    return tabs;
}

const INVITE_STATE: Record<OrgInvite['state'], string> = { ok: 'Действует', expired: 'Срок вышел', revoked: 'Отозвана', 'used-up': 'Использована' };

function renderInviteList(invites: OrgInvite[], kind: 'student' | 'teacher'): string {
    const list = invites.filter((invite) => invite.kind === kind);
    const active = list.filter((invite) => invite.state === 'ok');
    const inactive = list.filter((invite) => invite.state !== 'ok');
    const metadata = (invite: OrgInvite) => `до ${fmtDate(invite.expiresAt)} · входов ${invite.uses}${invite.maxUses ? ` из ${invite.maxUses}` : ''} · ${esc(invite.createdBy || 'учитель')}`;
    return `${active.length ? `<ul class="cabo-invites" aria-label="Действующие ссылки">${active.map((invite) => `<li class="cabo-invite">
        <div class="cabo-invite__link"><input class="cab-input" readonly value="${esc(inviteLink(invite))}" aria-label="Ссылка-приглашение" data-select-all>
            <button type="button" class="cab-btn cab-btn--ghost cab-btn--sm" data-act="invite-copy" data-id="${esc(invite.id)}" data-keep="invite-copy-${esc(invite.id)}">${ICON.copy}<span>Скопировать</span></button></div>
        <div class="cabo-invite__meta"><span class="cab-muted">${metadata(invite)}</span>
            <button type="button" class="cab-link cab-danger" data-act="invite-revoke" data-id="${esc(invite.id)}">Отозвать</button></div>
        </li>`).join('')}</ul>` : '<p class="cab-muted">Нет действующих ссылок.</p>'}
        ${inactive.length ? `<details class="cabo-disclosure cabo-invite-history"><summary>История ссылок (${inactive.length})</summary>
        <ul class="cabo-invites">${inactive.map((invite) => `<li class="cabo-invite__meta"><span class="cab-chip cab-chip--plain">${INVITE_STATE[invite.state]}</span>
        <span class="cab-muted">${metadata(invite)}</span></li>`).join('')}</ul></details>` : ''}`;
}

function inviteForm(kind: 'student' | 'teacher'): string {
    return `<details class="cabo-disclosure cabo-invite-create"><summary data-keep="invite-create-${kind}">${ICON.plus}<span>${kind === 'student' ? 'Создать ссылку для учеников' : 'Пригласить коллегу'}</span></summary>
    <form class="cabo-invite-form" data-form="invite-create" data-kind="${kind}">
        <p class="cab-muted">${kind === 'student' ? 'Ученик присоединится к организации. Назначить класс можно в списке учеников.' : 'У коллеги будет доступ к журналу всех классов организации.'}</p>
        <label class="cab-field"><span>Срок действия</span><select class="cab-input" name="days"><option value="7">7 дней</option><option value="30" selected>30 дней</option><option value="90">90 дней</option><option value="365">Год</option></select></label>
        <label class="cab-field"><span>Сколько человек может воспользоваться</span><input class="cab-input" name="maxUses" type="number" min="1" max="1000" placeholder="Без ограничения"></label>
        <button type="submit" class="cab-btn cab-btn--primary">Создать ссылку</button>
    </form></details>`;
}

function renderClassShortcuts(): string {
    if (!overview) return '';
    const { classes, students } = overview;
    const classId = classes.some(item => item.id === filter.classId) || filter.classId === 'none' ? filter.classId : '';
    return `<section class="cabo-lesson" aria-labelledby="cabo-lesson-h">
        <div><h3 id="cabo-lesson-h">Классы и журнал</h3>
            ${classes.length ? '' : '<p class="cab-muted">Классов пока нет.</p>'}</div>
        <div class="cabo-lesson__actions">
            ${classes.length ? `<label class="cab-field"><span>Класс</span><select class="cab-input" data-org-class>
                <option value="">Все классы</option>
                ${classes.map(item => `<option value="${esc(item.id)}"${item.id === classId ? ' selected' : ''}>${esc(item.name)}</option>`).join('')}
                ${classId === 'none' || students.some(item => !item.classId) ? `<option value="none"${classId === 'none' ? ' selected' : ''}>Без класса</option>` : ''}
            </select></label>` : ''}
            <button type="button" class="cab-btn cab-btn--ghost" data-act="org-class" data-destination="class">Ученики</button>
            <button type="button" class="cab-btn cab-btn--primary" data-act="org-class" data-destination="matrix">Журнал миссий ${ICON.arrowRight}</button>
        </div>
    </section>`;
}

function renderOrg(): string {
    if (isAdmin() && getAdminOrg() === '*') return '<div class="cabt-pagehead"><h3>Команда организации</h3></div><section class="cabt-blank"><h4>Выберите организацию</h4><p>Переключите организацию в меню кабинета, чтобы открыть её преподавателей и приглашения.</p></section>';
    if (!orgData) return pendingSection('Загружаем организацию…');
    const { org, teachers, invites } = orgData;
    const admin = isAdmin();
    const canWrite = !getUser()?.viewAs;
    const canManage = canWrite && org.canManageTeam;
    const rename = canManage
        ? `<details class="cabo-disclosure cabo-manage"><summary>Изменить название</summary><form class="cab-form cabo-rename" data-form="org-rename"><label class="cab-field"><span>Название организации</span><input class="cab-input" name="name" value="${esc(org.name)}" required maxlength="60"></label>
            <button type="submit" class="cab-btn cab-btn--primary cab-btn--sm">Сохранить</button></form></details>`
        : '';
    const team = teachers.map((teacher) => {
        const actions = [
            admin && teacher.role === 'teacher' && !org.blocked ? `<button type="button" class="cab-btn cab-btn--ghost cab-btn--sm" data-act="view-teacher" data-id="${esc(teacher.id)}">${ICON.eye}<span>Смотреть как учитель</span></button>` : '',
            admin && teacher.role === 'teacher' ? `<button type="button" class="cab-btn cab-btn--ghost cab-btn--sm" data-act="teacher-reset" data-id="${esc(teacher.id)}">${ICON.key}<span>Новый пароль</span></button>` : '',
            canManage && !teacher.isOwner && teacher.role === 'teacher' ? `<button type="button" class="cab-btn cab-btn--ghost cab-btn--sm cab-danger" data-act="teacher-remove" data-id="${esc(teacher.id)}">Убрать из команды</button>` : ''
        ].join('');
        return `<li class="cabo-teacher">
        <span class="cab-avatar cab-avatar--sm" aria-hidden="true">${esc(initials(teacher.fullName))}</span>
        <span class="cabo-teacher__who"><strong>${esc(teacher.fullName)}</strong><small>Логин ${esc(teacher.login)} · был ${esc(ago(teacher.lastActiveAt))}</small></span>
        ${teacher.isOwner ? '<span class="cab-chip cab-chip--ok">Владелец</span>' : teacher.role === 'admin' ? '<span class="cab-chip cab-chip--plain">Админ</span>' : ''}
        ${actions ? `<details class="cabo-disclosure cabo-teacher-actions"><summary aria-label="Действия для ${esc(teacher.fullName)}">Действия</summary><div>${actions}</div></details>` : ''}
    </li>`;
    }).join('');
    return `<section class="cabo-workspace" aria-labelledby="cabo-workspace-title"><div class="cabt-pagehead cabo-heading"><div><h3 id="cabo-workspace-title">${esc(org.name)}</h3>${org.blocked ? '<p class="cabo-org-blocked">Вход для учителей закрыт</p>' : ''}</div>${rename}</div>
        ${renderClassShortcuts()}
        <div class="cabo-workspace__columns">
        <section class="cabo-section cabo-student-invites cabt-surface" aria-labelledby="cabo-students-h">
            <header><h3 id="cabo-students-h">Ссылки для учеников</h3></header>
            ${canWrite ? renderInviteList(invites, 'student') + inviteForm('student') : '<p class="cab-muted">Ссылки доступны учителю в его аккаунте.</p>'}
        </section>
        <section class="cabo-section cabo-team-section cabt-surface" aria-labelledby="cabo-team-h">
            <header><h3 id="cabo-team-h" tabindex="-1">Преподаватели</h3><span>${teachers.length}</span></header>
            ${team ? `<ul class="cabo-team">${team}</ul>` : '<p class="cab-muted">В команде пока нет преподавателей.</p>'}
            ${canManage ? `<div class="cabo-colleague-invites"><h4>Ссылки для коллег</h4>${renderInviteList(invites, 'teacher')}${inviteForm('teacher')}</div>` : ''}
        </section>
    </div></section>`;
}

function organizationRow(org: AdminOrg): string {
    const name = esc(org.name);
    const id = esc(org.id);
    const main = org.isMain && !/^основная(?: организация)?$/iu.test(org.name.trim());
    const state = org.blocked ? '<span class="cabo-org-blocked">Вход для учителей закрыт</span>'
        : main ? '<span class="cabo-org-kind">Основная организация</span>' : '';
    const activity = org.lastActiveAt
        ? `<span class="cabo-org-recent-label">Последняя активность</span> <time datetime="${new Date(org.lastActiveAt).toISOString()}" title="${esc(fmtDateTime(org.lastActiveAt))}">${esc(ago(org.lastActiveAt))}</time>`
        : 'Активности пока нет';
    return `<li class="cabo-org-row">
        <div class="cabo-org-identity"><h4>${name}</h4>${state}
            <p>${org.ownerName ? `Владелец · ${esc(org.ownerName)}` : 'Владелец не указан'}</p></div>
        <p class="cabo-org-members"><button type="button" class="cabo-org-team" data-act="admin-team" data-id="${id}" aria-label="Преподаватели организации «${name}»"><b>${org.teachers}</b> ${plural(org.teachers, 'учитель', 'учителя', 'учителей')}</button><span><b>${org.students}</b> ${plural(org.students, 'ученик', 'ученика', 'учеников')}</span></p>
        <p class="cabo-org-recent">${activity}</p>
        <button type="button" class="cabo-org-journal" data-act="admin-open" data-id="${id}" aria-label="Открыть журнал организации «${name}»">Журнал ${ICON.arrowRight}</button>
        ${org.isMain ? '' : `<details class="cabo-org-menu" name="org-management"><summary aria-label="Управление организацией «${name}»" title="Управление организацией">${ICON.more}</summary>
            <div><button type="button" class="cab-btn cab-btn--ghost cab-btn--sm" data-act="admin-block" data-id="${id}" data-blocked="${org.blocked ? '0' : '1'}">${org.blocked ? 'Разблокировать' : 'Заблокировать'}</button>
            <button type="button" class="cab-btn cab-btn--ghost cab-btn--sm cab-danger" data-act="admin-delete" data-id="${id}">Удалить</button></div></details>`}
    </li>`;
}

const searchText = (value: string) => value.toLocaleLowerCase('ru').replace(/ё/g, 'е').trim();

function renderAdmin(): string {
    if (!adminOrgs) return pendingSection('Загружаем организации…');
    const terms = searchText(orgSearch).split(/\s+/u);
    const matches = adminOrgs.filter(org => {
        const text = searchText(`${org.name} ${org.ownerName}`);
        return terms.every(term => text.includes(term)) && (orgAccess === 'all' || org.blocked === (orgAccess === 'blocked'));
    });
    const rows = matches.map(organizationRow).join('');
    return `<section class="cabo-directory" aria-busy="${Boolean(directoryLoad)}" aria-labelledby="cabo-directory-title">
        <div class="cabt-pagehead"><h3 id="cabo-directory-title">Организации</h3></div>
        <div class="cabt-surface">
        <div class="cabt-roster-tools"><label class="cab-field"><span>Поиск</span><input type="search" class="cab-input" placeholder="Название или владелец" data-filter="org-search" data-keep="org-search" value="${esc(orgSearch)}"></label>
        <label class="cab-field"><span>Доступ</span><select class="cab-input" data-filter="org-access" data-keep="org-access">${[['all', 'Все организации'], ['active', 'Действующие'], ['blocked', 'Заблокированные']].map(([key, label]) => `<option value="${key}"${orgAccess === key ? ' selected' : ''}>${label}</option>`).join('')}</select></label></div>
        <div class="cabt-register-meta"><span aria-live="polite">Показано ${matches.length} из ${adminOrgs.length}</span>
        ${orgSearch || orgAccess !== 'all' ? '<button type="button" class="cab-link" data-act="reset-org-filters">Сбросить фильтры</button>' : ''}</div>
        ${rows ? `<div class="cabo-org-labels" aria-hidden="true"><span>Организация</span><span>Участники</span><span>Последняя активность</span></div><ul class="cabo-org-list" aria-label="Список организаций">${rows}</ul>`
            : `<section class="cabt-blank"><h4>${adminOrgs.length ? 'Организации не найдены' : 'Пока нет организаций'}</h4><p>${adminOrgs.length ? 'Измените запрос или выберите другой доступ.' : 'Здесь появятся организации, созданные учителями при регистрации.'}</p></section>`}
        </div>
    </section>`;

}

/** Админ выбирает, чьих учеников смотрит: «Все» или одну организацию. */
function selectedOrganization(): { id: string; name: string } | undefined {
    const current = getAdminOrg();
    if (current === '*') return { id: '*', name: 'Все организации' };
    const home = getUser()?.org;
    if (!adminOrgs && current && current !== home?.id) return undefined;
    return adminOrgs?.find(org => org.id === (current ?? home?.id)) ?? home ?? adminOrgs?.find(org => org.isMain);
}

function renderAdminScope(): string {
    if (!isAdmin() || !adminOrgs || globalReport(view)) return '';
    const selected = selectedOrganization();
    const options = [`<option value="*"${selected?.id === '*' ? ' selected' : ''}>Все организации</option>`, ...adminOrgs.map((org) => `<option value="${esc(org.id)}"${selected?.id === org.id ? ' selected' : ''}>${esc(org.name)}</option>`)].join('');
    const picker = cabinetPicker(`<select class="cab-input cab-input--sm" data-keep="admin-scope" data-act="admin-scope" aria-label="Организация">${options}</select>`, selected?.name ?? 'Все организации');
    return `<label class="cabo-scope"><span>Организация</span>${picker}</label>`;
}

function scopeContext(): string {
    const org = isAdmin() && selectedOrganization();
    if (!org || globalReport(view) || view === 'admin' || view === 'improve') return '';
    const back = directoryOrigin ? '<button type="button" class="cab-link" data-act="admin-directory-back">К списку организаций</button>' : '';
    if (view === 'org') return back ? `<nav class="cabo-context" aria-label="Организации">${back}</nav>` : '';
    return `<div class="cabo-context">${back}<span class="cabo-scope-name">${esc(org.name)}</span></div>`;
}

function rememberDirectory(action: DirectoryOrigin['action'], id: string): void {
    directoryOrigin = { action, id, scrollTop: root?.querySelector('.cabt-content')?.scrollTop ?? 0 };
}

function focusDirectoryControl(action: string, id?: string): void {
    const source = [...(root?.querySelectorAll<HTMLElement>(`[data-act="${action}"]`) ?? [])].find(item =>
        action === 'admin-scope' || item.dataset.id === id);
    (source ?? root?.querySelector<HTMLElement>('[data-filter="org-search"]'))?.focus({ preventScroll: true });
}

function render(): void {
    if (!root) return;
    const keep = document.activeElement as HTMLElement | null;
    const hadModal = Boolean(root.querySelector('.cab-modal'));
    if (modal && !hadModal) modalOpener = keep ? { ...keep.dataset } : null;
    const keepKey = keep?.dataset?.keep;
    const selection = keep instanceof HTMLInputElement ? [keep.selectionStart, keep.selectionEnd] as const : null;
    const previousContent = root.querySelector<HTMLElement>('.cabt-content');
    const scroll = previousContent?.dataset.cabCurrent === view ? previousContent.scrollTop : 0;
    const keepNav = keep?.matches('[data-cab-section], [data-cab-target]');

    let content: string;
    if (view === 'access') content = canInspectSessions() ? accountAccessReport(accessLogin, accessName, accessRows, accessError, accessBusy) : '';
    else if (view === 'analytics') content = canInspectSessions() ? renderAnalysis() : '';
    else if (isSessionView(view)) content = canInspectSessions() ? (visitFilter.fromAnalysis ? analysisBack : '') + renderVisits() : '';
    else if (view === 'admin') content = renderAdmin();
    else if (loading) content = '<div class="cab-state" role="status"><span class="cab-spinner" aria-hidden="true"></span><p>Загружаем класс…</p></div>';
    else if (!overview) content = '<div class="cab-state"><button type="button" class="cab-btn cab-btn--primary" data-act="retry-class">Загрузить класс ещё раз</button></div>';
    else if (view === 'class') content = renderClass(overview);
    else if (view === 'matrix') content = renderMatrix(overview);
    else if (view === 'student') content = renderStudent();
    else if (view === 'stuck') content = renderStuck();
    else if (view === 'org') content = renderOrg();
    else content = renderImprove();

    const tabs = [...tabsFor(), ...(view === 'student' ? [{ id: 'student' as View, label: student ? student.fullName : 'Ученик' }] : [])];
    const user = getUser();
    const preview = user?.viewAs ? `<div class="cab-notice cabt-notice" role="status"><span>Кабинет учителя · ${esc(user.fullName)} · только просмотр</span><button type="button" class="cab-link" data-act="exit-view">Вернуться к себе</button></div>` : '';
    const update = notice ? `<div class="cab-notice cab-notice--${notice.kind} cabt-notice" role="${notice.kind === 'error' ? 'alert' : 'status'}"><span>${esc(notice.text)}</span><button type="button" class="cab-link" data-act="dismiss">Скрыть</button></div>` : '';
    const sectionIcons: Record<View, string> = {
        class: ICON.users, matrix: ICON.grid, stuck: ICON.alert, improve: ICON.chart, analytics: ICON.chart,
        access: ICON.user, sessions: ICON.chart, 'user-sessions': ICON.users, org: ICON.user, admin: ICON.list, student: ICON.user
    };
    root.innerHTML = renderCabinetFrame({
        staff: true, title: isAdmin() ? 'Кабинет администратора' : 'Кабинет учителя',
        identity: [user?.fullName ?? '', isAdmin() ? '' : user?.org?.name ?? ''],
        sections: tabs.map(item => ({ ...item, icon: sectionIcons[item.id] })), active: view,
        scope: renderAdminScope(), busy: !overview, inert: Boolean(modal), body: preview + update + scopeContext() + content
    }) + renderModal();
    if (getUser()?.viewAs) {
        const writeActions = ['toggle-all', 'toggle-row', 'add-open', 'rename-student', 'view-as', 'class-delete',
            'quick-mark', 'group-mark', 'reset-one', 'delete-student', 'teacher-remove', 'invite-revoke'];
        const selectors = ['form input', 'form textarea', 'form select', 'form button[type="submit"]',
            ...writeActions.map((action) => `[data-act="${action}"]`)];
        root.querySelectorAll<HTMLInputElement | HTMLButtonElement>(selectors.join(',')).forEach((control) => {
            control.disabled = true;
        });
    }
    const fresh = root.querySelector<HTMLElement>('.cabt-content');
    if (fresh) fresh.scrollTop = scroll;
    if (view === 'admin' && (keep?.dataset.act === 'admin-team' || keep?.dataset.act === 'admin-open')) {
        focusDirectoryControl(keep.dataset.act, keep.dataset.id);
    }
    if (keepNav && !modal) focusCabinetNavigation(root);
    if (keepKey) {
        const again = root.querySelector<HTMLElement>(`[data-keep="${keepKey}"]`);
        again?.focus();
        if (again instanceof HTMLInputElement && selection && selection[0] !== null && selection[1] !== null) {
            again.setSelectionRange(selection[0], selection[1]);
        }
    }
    if (modal) {
        const initial = root.querySelector<HTMLElement>('[data-autofocus], .cab-modal [data-act="csv-summary"]');
        (initial ?? root.querySelector<HTMLElement>('[data-cab-modal-close]'))?.focus();
    } else if (hadModal) {
        const opener = modalOpener;
        const button = opener?.act && [...root.querySelectorAll<HTMLButtonElement>('button[data-act]')]
            .find(node => node.dataset.act === opener.act && node.dataset.id === opener.id);
        if (button && !button.disabled) button.focus();
        else focusCabinetNavigation(root);
        modalOpener = null;
    }
}

/* ---------- События ---------- */

const formValues = (form: HTMLFormElement) => Object.fromEntries(new FormData(form).entries()) as Record<string, string>;

function download(name: string, text: string): void { downloadText(name, text); }

function printCredentials(rows: BulkCredentials[]): void {
    const popup = window.open('', '_blank', 'width=800,height=700');
    if (!popup) { say('error', 'Браузер заблокировал окно печати. Разрешите всплывающие окна или скачайте CSV.'); return; }
    const slips = rows.map((row) => `<div class="slip"><b>${esc(row.fullName)}</b><div>Сайт: simulator.sakoryagin.ru</div><div>Логин: <code>${esc(row.login)}</code></div><div>Пароль: <code>${esc(row.password)}</code></div><small>Пароль временный: смените его при первом входе.</small></div>`).join('');
    popup.document.write(`<!doctype html><meta charset="utf-8"><title>Логины и пароли</title><style>body{font:14px system-ui,sans-serif;margin:16px}.grid{display:grid;grid-template-columns:repeat(2,1fr);gap:0}.slip{border:1px dashed #888;padding:12px 14px;break-inside:avoid;display:grid;gap:4px}code{font:600 15px ui-monospace,monospace}small{color:#555}</style><div class="grid">${slips}</div>`);
    popup.document.close();
    popup.focus();
    popup.print();
}

async function handleAction(node: HTMLElement): Promise<void> {
    const act = node.dataset.act!;
    const id = node.dataset.id ?? '';
    if (act.startsWith('analysis-')) { await analysisAction(node); return; }
    switch (act) {
        case 'close': closeTeacherPanel(); return;
        case 'retry-section':
            notice = null;
            render();
            if (view === 'student' && pendingStudent) await openStudent(pendingStudent.id, pendingStudent.track, pendingStudent.mission, pendingStudent.group);
            if (view === 'stuck') await loadStuck();
            if (view === 'improve') await loadMetrics();
            if (view === 'org') await loadOrg();
            if (view === 'admin') await loadAdminOrgs();
            return;
        case 'retry-class': await loadClass(); return;
        case 'dismiss': notice = null; render(); return;
        case 'tab': {
            const next = node.dataset.view as View;
            if (globalReport(next) && !canInspectSessions()) return;
            visitRequest++;
            accessBusy = false; accessError = ''; accessName = ''; accessRows = undefined; accessLogin = '';
            notice = null;
            view = next;
            if (next === 'analytics') { directoryOrigin = null; await loadAnalysis(analysis.days, analysis.query, analysis.userId); return; }
            if (next === 'admin' || next === 'improve') directoryOrigin = null;
            if (isSessionView(next)) {
                directoryOrigin = null;
                visits = null;
                visitFilter = { users: next === 'user-sessions' };
                await loadVisits(); return;
            }
            if (next === 'stuck') { await loadStuck(); return; }
            if (next === 'improve') { await loadMetrics(); return; }
            if (next === 'org') { orgData = null; render(); if (getAdminOrg() !== '*') await loadOrg(); return; }
            if (next === 'admin') { await loadAdminOrgs(); return; }
            render();
            return;
        }
        case 'student-sessions':
            if (view !== 'student' || !student || !canInspectSessions()) return;
            view = 'user-sessions';
            notice = null;
            visits = null;
            visitFilter = { users: true, student };
            await loadVisits();
            return;
        case 'session-all':
            visitFilter = { users: true };
            visitPage = 0;
            render();
            root?.querySelector<HTMLInputElement>('[data-keep="session-search"]')?.focus();
            return;
        case 'session-student-back':
            if (!student || visitFilter.student?.id !== student.id || !canInspectSessions()) return;
            visitRequest++;
            view = 'student';
            render();
            root?.querySelector<HTMLButtonElement>('[data-act="student-sessions"]')?.focus();
            return;
        case 'guest-detail': await loadVisits(id); return;
        case 'guest-refresh': await loadVisits(visitId); return;
        case 'guest-back': {
            if (!visits) { await loadVisits(); return; }
            const previous = visitId;
            visitRequest++; visitLoading = false; visitError = ''; visit = null; visitId = ''; render();
            [...(root?.querySelectorAll<HTMLElement>('[data-act="guest-detail"]') ?? [])].find(button => button.dataset.id === previous)?.focus();
            return;
        }
        case 'guest-errors': visitFilter.errorsOnly = (node as HTMLInputElement).checked; visitPage = 0; render(); return;
        case 'guest-prev': visitPage = Math.max(0, visitPage - 1); render(); return;
        case 'guest-next': {
            const total = visits && filterSessions(visits.sessions, visitFilter).length;
            if (total && (visitPage + 1) * SESSION_PAGE_SIZE < total) visitPage++;
            render(); return;
        }
        case 'org-class': {
            const target = node.dataset.destination;
            if (view !== 'org' || (target !== 'class' && target !== 'matrix')) return;
            setClassFilter(root?.querySelector<HTMLSelectElement>('[data-org-class]')?.value ?? '');
            filter = { ...filter, search: '', status: 'all' };
            selected.clear();
            bulkDestination = '';
            notice = null;
            view = target;
            render();
            root?.querySelector<HTMLElement>('[data-filter="classId"]')?.focus();
            return;
        }
        case 'invite-copy': {
            const invite = orgData?.invites.find((item) => item.id === id);
            if (invite?.state !== 'ok' || getUser()?.viewAs) return;
            const link = inviteLink(invite);
            try { await navigator.clipboard.writeText(link); say('ok', 'Ссылка скопирована. Отправьте её в мессенджере или напишите на доске.', false); }
            catch { window.prompt('Скопируйте ссылку (Ctrl+C):', link); }
            return;
        }
        case 'invite-revoke': {
            if (!window.confirm('Отозвать ссылку? По ней больше нельзя будет зарегистрироваться. Уже зарегистрированные останутся.')) return;
            await guard(async () => { await orgApi.revokeInvite(id); orgData = await orgApi.get(); say('ok', 'Ссылка отозвана.', false); });
            return;
        }
        case 'teacher-remove': {
            const teacher = orgData?.teachers.find((item) => item.id === id);
            if (!teacher || !window.confirm(`Убрать «${teacher.fullName}» из команды? Аккаунт останется, но у него будет своя пустая организация без ваших учеников.`)) return;
            await guard(async () => { await orgApi.removeTeacher(id); orgData = await orgApi.get(); say('ok', 'Учитель убран из команды.', false); });
            return;
        }
        case 'view-teacher': {
            await guard(async () => { await adminApi.viewAsTeacher(id); await openTeacherPanel(); });
            return;
        }
        case 'exit-view': {
            await guard(async () => { await exitStudentView(); if (isAdmin()) await openTeacherPanel(); });
            return;
        }
        case 'teacher-reset': {
            const teacher = orgData?.teachers.find((item) => item.id === id);
            if (!teacher || !window.confirm(`Выдать «${teacher.fullName}» новый пароль? Старый перестанет работать.`)) return;
            await guard(async () => {
                const result = await adminApi.resetTeacherPassword(id);
                modal = { kind: 'credentials', title: 'Новый пароль учителя', rows: [{ id, fullName: result.fullName, login: result.login, password: result.password }], skipped: [] };
                render();
            });
            return;
        }
        case 'admin-team':
        case 'admin-open': {
            rememberDirectory(act, id);
            const origin = directoryOrigin;
            await switchOrganization(id, act === 'admin-team' ? 'org' : 'class');
            if (act === 'admin-team' && view === 'org' && origin === directoryOrigin) root?.querySelector<HTMLElement>('#cabo-team-h')?.focus();
            return;
        }
        case 'admin-directory-back': {
            const origin = directoryOrigin;
            if (!origin) return;
            directoryOrigin = null;
            notice = null;
            view = 'admin';
            render();
            focusDirectoryControl(origin.action, origin.id);
            const content = root?.querySelector<HTMLElement>('.cabt-content');
            if (content) content.scrollTop = origin.scrollTop;
            return;
        }
        case 'admin-block': {
            const block = node.dataset.blocked === '1';
            if (block && !window.confirm('Заблокировать организацию? Её учителя не смогут войти. Ученики продолжат учиться.')) return;
            await guard(async () => { await adminApi.update(id, { blocked: block }); adminOrgs = await adminApi.orgs(); say('ok', block ? 'Организация заблокирована.' : 'Организация разблокирована.', false); });
            return;
        }
        case 'admin-delete': {
            const org = adminOrgs?.find((item) => item.id === id);
            if (!org || !window.confirm(`Удалить организацию «${org.name}»? Её ${org.students} ${plural(org.students, 'ученик', 'ученика', 'учеников')} перейдут в «Основную» без класса, а ${org.teachers} ${plural(org.teachers, 'учитель', 'учителя', 'учителей')} и классы будут удалены. Это нельзя отменить.`)) return;
            await guard(async () => {
                const result = await adminApi.remove(id);
                if (getAdminOrg() === id) await switchOrganization(null);
                else await refresh();
                adminOrgs = await adminApi.orgs();
                say('ok', `Организация удалена. В «Основную» перенесено учеников: ${result.movedStudents}.`, false);
            });
            return;
        }
        case 'reset-org-filters':
            orgSearch = '';
            orgAccess = 'all';
            render();
            root?.querySelector<HTMLElement>('[data-filter="org-search"]')?.focus();
            return;
        case 'reset-filters':
            filter = { search: '', classId: '', status: 'all' };
            selected.clear();
            bulkDestination = '';
            render();
            root?.querySelector<HTMLElement>('[data-filter="search"]')?.focus();
            return;
        case 'sort': {
            const key = node.dataset.key as SortKey;
            sort = { key, desc: sort.key === key ? !sort.desc : key === 'seen' };
            render();
            return;
        }
        case 'toggle-row':
            if ((node as HTMLInputElement).checked) selected.add(id); else selected.delete(id);
            if (!selected.size) bulkDestination = '';
            render();
            return;
        case 'toggle-all': {
            const shown = filterStudents(overview!.students, filter);
            if ((node as HTMLInputElement).checked) shown.forEach((item) => selected.add(item.id)); else shown.forEach((item) => selected.delete(item.id));
            if (!selected.size) bulkDestination = '';
            render();
            return;
        }
        case 'clear-selection': selected.clear(); bulkDestination = ''; render(); return;
        case 'reset-search': filter = { ...filter, search: '' }; render(); root?.querySelector<HTMLElement>('[data-filter="search"]')?.focus(); return;
        case 'matrix-help':
        case 'open-student': {
            if (view === 'class' || view === 'matrix' || view === 'stuck') {
                const matrix = root?.querySelector<HTMLElement>('.cabt-matrixwrap');
                studentOrigin = { view, opener: { ...node.dataset }, scrollTop: root?.querySelector('.cabt-content')?.scrollTop ?? 0,
                    matrixLeft: matrix?.scrollLeft ?? 0, matrixTop: matrix?.scrollTop ?? 0 };
            }
            await openStudent(id, node.dataset.track as AccountTrack | undefined, node.dataset.mission, node.dataset.group);
            return;
        }
        case 'student-back': returnToRegister(); return;
        case 'group-toggle': {
            const key = node.dataset.group!;
            groupOpen.set(key, node.getAttribute('aria-expanded') !== 'true');
            render();
            focusChapter(key);
            return;
        }
        case 'matrix-track': matrixTrack = node.dataset.track as AccountTrack; render(); return;
        case 'stuck-track': stuckTrack = node.dataset.track as AccountTrack; await loadStuck(); return;
        case 'stuck-quest': {
            const questId = node.dataset.mission!;
            const panel = root;
            const scope = scopeRevision;
            const request = ++stuckRequest;
            const selected: StuckDetail = { questId };
            stuckDetail = selected;
            render();
            const heading = root?.querySelector<HTMLElement>('[data-stuck-heading]');
            heading?.focus({ preventScroll: true });
            heading?.scrollIntoView({ block: 'nearest' });
            try {
                selected.data = await teacherApi.failures(stuckTrack, questId, filter.classId);
            } catch (error) {
                selected.error = (error as Error).message || 'Ошибка загрузки';
            }
            if (panel === root && scope === scopeRevision && request === stuckRequest && view === 'stuck') {
                const focused = heading === document.activeElement;
                render();
                if (focused) root?.querySelector<HTMLElement>('[data-stuck-heading]')?.focus({ preventScroll: true });
            }
            return;
        }
        case 'student-section': {
            studentSection = node.dataset.section as StudentSection;
            root?.querySelectorAll<HTMLElement>('[data-student-section]').forEach(section => {
                section.hidden = section.dataset.studentSection !== studentSection;
            });
            root?.querySelectorAll<HTMLElement>('[data-act="student-section"]').forEach(button => {
                const active = button === node;
                button.classList.toggle('is-active', active);
                button.setAttribute('aria-pressed', String(active));
            });
            if (studentSection === 'account') {
                const settings = root?.querySelector<HTMLDetailsElement>('[data-student-settings]');
                if (settings) settings.open = true;
            }
            return;
        }
        case 'student-track':
            studentTrack = node.dataset.track as AccountTrack;
            mission = null;
            render();
            root?.querySelector<HTMLElement>('[data-act="student-track"][aria-selected="true"]')?.focus({ preventScroll: true });
            return;
        case 'mission': {
            const track = node.dataset.track as AccountTrack;
            const id = node.dataset.mission!;
            studentTrack = track;
            const quest = questsFor(track).find(item => item.id === id);
            if (quest) groupOpen.set(`${track}:${quest.groupId}`, true);
            await openMission(track, id, node.hasAttribute('data-inspect-failure'));
            return;
        }
        case 'retry-attempts': {
            if (view === 'analytics' && canInspectSessions() && analysis.detail) { await loadAnalysisAttempts(analysis.detail.problem); return; }
            if (!mission?.error) return;
            delete mission.error;
            const list = root?.querySelector<HTMLElement>('[data-attempt-list]');
            if (list) list.innerHTML = renderAttempts(mission);
            root?.querySelector<HTMLElement>('[data-mission-review] h4')?.focus({ preventScroll: true });
            await loadMissionAttempts(mission);
            return;
        }
        case 'metrics-days': metricsDays = Number(node.dataset.days); await loadMetrics(); return;
        case 'add-open': modal = { kind: 'add', mode: 'list' }; render(); return;
        case 'add-mode': if (modal?.kind === 'add') { modal = { kind: 'add', mode: node.dataset.mode as 'list' | 'one' }; render(); } return;
        case 'rename-student': {
            const target = overview?.students.find((item) => item.id === id) ?? (student?.id === id ? student : null);
            if (!target) return;
            modal = { kind: 'rename', id, fullName: target.fullName };
            render();
            return;
        }
        case 'classes-open': modal = { kind: 'classes' }; render(); return;
        case 'report-open': modal = { kind: 'report', classId: filter.classId }; render(); return;
        case 'modal-close': modal = null; render(); return;
        case 'modal-backdrop': return;
        case 'bulk-move': {
            if (bulkPending || !selected.size || !bulkDestination) return;
            const classId = bulkDestination === 'none' ? null : bulkDestination;
            const ids = [...selected];
            const panel = root;
            bulkPending = true;
            render();
            await guard(async () => {
                try {
                    const { moved } = await teacherApi.moveStudents(ids, classId);
                    if (root !== panel) return;
                    ids.forEach((item) => selected.delete(item));
                    bulkDestination = '';
                    await refresh();
                    if (root === panel) say('ok', `Перенесено: ${moved}. Теперь они ${classId ? `в классе ${className(classId)}` : 'без класса'}.`);
                } finally {
                    if (root === panel) { bulkPending = false; render(); }
                }
            });
            return;
        }
        case 'bulk-reset': {
            if (bulkPending || !selected.size) return;
            if (!window.confirm(`Выдать новые пароли ${selected.size} ${plural(selected.size, 'ученику', 'ученикам', 'ученикам')}? Старые перестанут работать, ученики выйдут из аккаунтов.`)) return;
            const panel = root;
            const ids = [...selected];
            bulkPending = true;
            render();
            await guard(async () => {
                try {
                    const rows = await teacherApi.resetPasswords(ids);
                    if (root !== panel) return;
                    ids.forEach((item) => selected.delete(item));
                    bulkDestination = '';
                    await showCredentials(panel, { kind: 'credentials', title: 'Новые пароли', rows, skipped: [] });
                } finally {
                    if (root === panel) {
                        bulkPending = false;
                        if (!modal) render();
                    }
                }
            });
            return;
        }
        case 'view-as': {
            if (!student) return;
            const target = student;
            await guard(async () => {
                await viewAsStudent(target.id);
                closeTeacherPanel();
                openOwnCabinet();
            });
            return;
        }
        case 'quick-mark': {
            if (!student) return;
            const target = student;
            const track = node.dataset.track as AccountTrack;
            const questId = node.dataset.mission!;
            const done = node.dataset.done === '1';
            await guard(async () => {
                student = await teacherApi.setDone(target.id, track, questId, done);
                await refresh();
                say('ok', done ? 'Миссия засчитана.' : 'Зачёт снят.', false);
            });
            return;
        }
        case 'group-mark': {
            if (!student) return;
            const target = student;
            const done = node.dataset.done === '1';
            const group = questGroups(questsFor(studentTrack)).find((item) => item.id === node.dataset.group);
            if (!group) return;
            const todo = group.quests.filter((quest) => Boolean(target.progress[studentTrack][quest.id]) !== done);
            if (!todo.length) return;
            const label = done ? `Засчитать ${todo.length} ${plural(todo.length, 'миссию', 'миссии', 'миссий')} блока «${group.label}»?` : `Снять зачёт с ${todo.length} ${plural(todo.length, 'миссии', 'миссий', 'миссий')} блока «${group.label}»?`;
            if (!window.confirm(label)) return;
            await guard(async () => {
                for (const quest of todo) student = await teacherApi.setDone(target.id, studentTrack, quest.id, done);
                await refresh();
                say('ok', done ? `Засчитано миссий: ${todo.length}.` : `Снято зачётов: ${todo.length}.`, false);
            });
            return;
        }
        case 'reset-one': {
            if (!student || !window.confirm(`Выдать «${student.fullName}» новый пароль? Старый перестанет работать.`)) return;
            const target = student;
            const panel = root;
            (node as HTMLButtonElement).disabled = true;
            await guard(async () => {
                const rows = await teacherApi.resetPasswords([target.id]);
                await showCredentials(panel, { kind: 'credentials', title: 'Новый пароль', rows, skipped: [] });
            });
            return;
        }
        case 'delete-student': {
            if (!student || !window.confirm(`Удалить аккаунт «${student.fullName}» вместе с прогрессом и историей? Это нельзя отменить.`)) return;
            const target = student;
            await guard(async () => {
                await teacherApi.remove(target.id);
                student = null;
                view = 'class';
                await refresh();
                say('ok', `Аккаунт «${target.fullName}» удалён.`);
            });
            return;
        }
        case 'class-delete': {
            const group = overview?.classes.find((item) => item.id === id);
            if (!group || !window.confirm(`Удалить класс «${group.name}»? Ученики останутся, но без класса.`)) return;
            await guard(async () => {
                await teacherApi.deleteClass(id);
                if (filter.classId === id) setClassFilter('');
                await refresh();
                render();
            });
            return;
        }
        case 'csv-credentials': if (modal?.kind === 'credentials') download('logins-passwords.csv', credentialsReport(modal.rows)); return;
        case 'print-credentials': if (modal?.kind === 'credentials') printCredentials(modal.rows); return;
        case 'csv-summary': {
            if (modal?.kind !== 'report' || !overview) return;
            const rows = journalRows(overview, '', modal.classId);
            download('itogi-klassa.csv', summaryReport(rows, overview!.classes, totals(), titleOf));
            return;
        }
        case 'csv-matrix': {
            const track = node.dataset.track as AccountTrack;
            if (modal?.kind !== 'report' || !overview) return;
            const rows = journalRows(overview, '', modal.classId);
            download(`zhurnal-${track}.csv`, matrixReport(rows, overview!.classes, track, questsFor(track)));
            return;
        }
        default: return;
    }
}

async function handleSubmit(form: HTMLFormElement, submitter: HTMLElement | null): Promise<void> {
    const values = formValues(form);
    switch (form.dataset.form) {
        case 'analytics': {
            const q = values.q.trim();
            await loadAnalysis(Number(values.days), q, q === analysis.query ? analysis.userId : '');
            return;
        }
        case 'access-history': {
            if (!canInspectSessions() || view !== 'access') return;
            const query = values.login.trim();
            if (!query) return;
            const panel = root, request = ++visitRequest;
            const current = () => panel === root && request === visitRequest && view === 'access' && canInspectSessions();
            accessLogin = query; accessName = ''; accessRows = undefined; accessError = ''; accessBusy = true; render();
            try {
                const { fullName, entries } = await adminApi.accessHistory(query);
                if (current()) {
                    accessName = fullName;
                    accessRows = entries;
                }
            } catch (error) {
                if (current()) accessError = (error as Error).message;
            } finally {
                if (current()) { accessBusy = false; render(); }
            }
            return;
        }
        case 'org-rename': {
            await guard(async () => { orgData = await orgApi.rename(values.name); say('ok', 'Название сохранено.', false); });
            return;
        }
        case 'invite-create': {
            const kind = form.dataset.kind === 'teacher' ? 'teacher' : 'student';
            const panel = root;
            const revision = scopeRevision;
            await guard(async () => {
                const created = await orgApi.createInvite(kind, { days: Number(values.days) || 30, maxUses: values.maxUses ? Number(values.maxUses) : null });
                if (panel !== root || revision !== scopeRevision || !orgData) return;
                orgData = { ...orgData, invites: [created, ...orgData.invites] };
                say('ok', 'Ссылка создана. Скопируйте её кнопкой рядом.', false);
                if (view === 'org') [...(root?.querySelectorAll<HTMLButtonElement>('[data-act="invite-copy"]') ?? [])]
                    .find(button => button.dataset.id === created.id)?.focus();
            });
            return;
        }
        case 'bulk': {
            const panel = root;
            await guard(async () => {
                const result = await teacherApi.bulkCreate(values.names, values.classId || null);
                await showCredentials(panel, { kind: 'credentials', title: `Создано: ${result.created.length}`, rows: result.created, skipped: result.skipped });
            });
            return;
        }
        case 'one': {
            const panel = root;
            await guard(async () => {
                const created = await teacherApi.create({ fullName: values.fullName, login: values.login, password: values.password, classId: values.classId || null });
                await showCredentials(panel, { kind: 'credentials', title: 'Аккаунт создан', rows: [{ id: created.id, fullName: created.fullName, login: created.login, password: values.password }], skipped: [] });
            });
            return;
        }
        case 'class-add': await guard(async () => { await teacherApi.createClass(values.name); await refresh(); render(); }); return;
        case 'class-rename': await guard(async () => { await teacherApi.renameClass(form.dataset.id!, values.name); await refresh(); say('ok', 'Название сохранено.'); }); return;
        case 'rename': {
            const id = form.dataset.id!;
            await guard(async () => {
                const updated = await teacherApi.update(id, { fullName: values.fullName });
                if (student?.id === id) student = updated;
                modal = null;
                await refresh();
                say('ok', `Имя изменено: ${updated.fullName}.`);
            });
            return;
        }
        case 'account': {
            if (!student) return;
            const id = student.id;
            await guard(async () => {
                student = await teacherApi.update(id, { fullName: values.fullName, login: values.login, classId: values.classId || null, note: values.note, password: values.password || undefined });
                await refresh();
                say('ok', values.password ? 'Сохранено. Пароль изменён, ученик выйдет из аккаунта на других устройствах.' : 'Сохранено.');
            });
            return;
        }
        case 'mark': {
            if (!student || !mission) return;
            const target = student;
            const { track, id } = mission;
            const action = submitter?.dataset.mark;
            await guard(async () => {
                student = await teacherApi.setDone(target.id, track, id, action !== 'undo', values.note);
                await refresh();
                say('ok', action === 'undo' ? 'Зачёт снят.' : action === 'keep' ? 'Комментарий сохранён.' : 'Миссия засчитана.');
            });
            return;
        }
        default: return;
    }
}

function onClick(event: Event): void {
    const target = (event.target as HTMLElement).closest<HTMLElement>('[data-act]');
    if (!target || target.tagName === 'INPUT') return;
    if (target.dataset.act === 'modal-backdrop' && event.target !== target) return;
    if (target.dataset.act === 'modal-backdrop') { modal = null; render(); return; }
    void handleAction(target);
}

function onChange(event: Event): void {
    const node = event.target as HTMLElement;
    if (node instanceof HTMLSelectElement && node.dataset.act === 'admin-scope') {
        if (view === 'admin') {
            rememberDirectory('admin-scope', node.value);
            void switchOrganization(node.value, 'class');
        } else {
            directoryOrigin = null;
            void switchOrganization(node.value);
        }
        return;
    }
    if (node instanceof HTMLInputElement && node.dataset.act) { void handleAction(node); return; }
    if (!(node instanceof HTMLSelectElement)) return;
    if (node.hasAttribute('data-session-role')) {
        visitFilter.role = node.value;
        visitPage = 0;
        render();
    } else if (node.hasAttribute('data-report-class') && modal?.kind === 'report') {
        modal.classId = node.value;
        render();
    } else if (node.hasAttribute('data-bulk-class')) {
        bulkDestination = node.value;
        root!.querySelector<HTMLButtonElement>('[data-act="bulk-move"]')!.disabled = !bulkDestination || bulkPending;
    } else if (node.hasAttribute('data-card-sort')) {
        const [key, desc] = node.value.split(':');
        sort = { key: key as SortKey, desc: desc === 'true' };
        render();
    } else if (node.dataset.filter === 'org-access') {
        orgAccess = node.value;
        render();
    } else if (node.dataset.filter === 'status') {
        filter = { ...filter, status: node.value as StatusFilter };
        selected.clear();
        bulkDestination = '';
        render();
    } else if (node.dataset.filter === 'classId') {
        setClassFilter(node.value);
        if (node.dataset.reload === 'stuck') void loadStuck();
        else render();
    }
}

function onInput(event: Event): void {
    const node = event.target as HTMLInputElement;
    if (node.dataset.keep === 'session-search') {
        visitFilter.search = node.value;
        visitPage = 0;
        render();
        return;
    }
    if (node.dataset.filter === 'org-search') {
        orgSearch = node.value;
        render();
        return;
    }
    if (node.dataset.filter !== 'search') return;
    filter = { ...filter, search: node.value };
    selected.clear();
    bulkDestination = '';
    render();
}

function onSubmit(event: Event): void {
    const form = event.target as HTMLFormElement;
    if (!form.dataset.form) return;
    event.preventDefault();
    if (getUser()?.viewAs) return;
    const submitter = (event as SubmitEvent).submitter as HTMLElement | null;
    if (form.dataset.form !== 'bulk' && form.dataset.form !== 'one') {
        void handleSubmit(form, submitter);
        return;
    }
    const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (!button || button.disabled) return;
    button.disabled = true;
    void handleSubmit(form, submitter).finally(() => { button.disabled = false; });
}

export function closeTeacherPanel(): void {
    analysis = newAnalysis();
    accessLogin = ''; accessName = ''; accessRows = undefined; accessError = ''; accessBusy = false;
    visitRequest++; visits = null; visit = null; visitId = ''; visitError = '';
    visitFilter = { users: false };
    directoryOrigin = null;
    studentOrigin = null;
    pendingStudent = null;
    mission = null;
    stopWatchingAccount?.();
    stopWatchingAccount = null;
    release?.();
    release = null;
    root?.remove();
    root = null;
}

export async function openTeacherPanel(): Promise<void> {
    closeTeacherPanel();
    stopWatchingAccount = onUserChange(closeTeacherPanel);
    root = document.createElement('div');
    root.className = 'cab-overlay';
    document.body.appendChild(root);
    root.addEventListener('click', onClick);
    root.addEventListener('change', onChange);
    root.addEventListener('input', onInput);
    root.addEventListener('submit', onSubmit);
    bindCabinetNavigation(root);
    release = trapFocus(root, closeTeacherPanel);
    view = 'class';
    filter = { search: '', classId: '', status: 'all' };
    sort = { key: 'name', desc: false };
    groupOpen.clear();
    stuckStats = null;
    stuckDetail = null;
    metrics = undefined;
    student = null;
    studentCab = null;
    mission = null;
    modal = null;
    notice = null;
    overview = null;
    selected = new Set();
    bulkDestination = '';
    bulkPending = false;
    orgData = null;
    adminOrgs = null;
    directoryLoad = null;
    orgSearch = '';
    orgAccess = 'all';
    scopeRevision++;
    if (isAdmin()) void loadAdminOrgs();
    await loadClass();
}
