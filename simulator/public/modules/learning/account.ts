import { accountRevision, announceAccountChange } from './guest-navigation.js';
import type { AccountAccessEntry, SessionDetail, SessionList } from './guest-session-report.js';
/**
 * Клиент аккаунтов: вход, регистрация, прогресс ученика и запросы кабинета учителя.
 * Сервер хранит учётные записи и зачёт миссий (server/accounts.ts); здесь только тонкая обёртка над fetch и
 * состояние «кто сейчас вошёл». Без входа всё работает как раньше: прогресс остаётся в браузере.
 */
import { authVisitFields, browserDeclinesMetrics, cancelVisitAuth, confirmVisitAuth, finishNamedVisit,
    recordGuestMetric, setDiagnosticsIdentity, setGuestMetricSink, stopDiagnostics } from './guest-diagnostics.js';

/** Организация пользователя и его роль в ней (isOwner - владелец, управляет командой). */
export type AccountOrg = { id: string; name: string; isOwner: boolean };
/** viewAs — учитель смотрит кабинет от имени этого ученика (только чтение), teacherName — кто смотрит. */
export type AccountUser = { id: string; role: 'admin' | 'teacher' | 'student'; fullName: string; login: string; mustChangePassword?: boolean; org?: AccountOrg; viewAs?: { teacherName: string };
    /** Нет согласия на нынешнюю версию политики: до принятия сервис ничего не записывает. */
    needsConsent?: boolean };
/** Учитель или админ: всё, что не ученик. */
export const isStaffUser = (value: AccountUser | null | undefined): boolean => Boolean(value && value.role !== 'student');
/** Способы обучения. sdk2 и bricks — треки для Пионера Мини 2 (Python на pioneer_sdk2 и блоки Pioneer Bricks). */
export type AccountTrack = 'blocks' | 'lua' | 'python' | 'sdk2' | 'bricks';
export const ACCOUNT_TRACKS: readonly AccountTrack[] = ['blocks', 'lua', 'python', 'sdk2', 'bricks'];
/** Названия треков для кабинетов и отчётов. */
export const TRACK_NAMES: Record<AccountTrack, string> = { blocks: 'Blockly', lua: 'Lua', python: 'Python', sdk2: 'Мини 2 · SDK2', bricks: 'Мини 2 · Bricks' };
export type ServerProgress = Record<AccountTrack, string[]>;
export type Completion = { at: number; by: 'student' | 'teacher'; note?: string };
export type StudentSummary = AccountUser & { createdAt: number; counts: Record<AccountTrack, number>; classId: string | null; lastActiveAt: number | null; note: string };
export type StudentDetail = StudentSummary & { progress: Record<AccountTrack, Record<string, Completion>> };
export type ClassInfo = { id: string; name: string; createdAt: number; count?: number; orgId?: string };
export type StuckInfo = { track: AccountTrack; questId: string; fails: number; lastAt: number };
export type OverviewStudent = StudentSummary & { done: ServerProgress; attemptsTotal: number; attempts7d: number; lastAttemptAt: number | null; stuck: StuckInfo | null };
export type Overview = { classes: ClassInfo[]; students: OverviewStudent[]; activity: Record<string, number>; today: string };
/** Какая помощь была до проверки: none — никакой, hint — подсказка, shown — показанное решение. У записей до 26.11.2026 поля нет. */
export type AttemptHelp = 'none' | 'hint' | 'shown';
export type AttemptRecord = { at: number; track: AccountTrack; questId: string; solved: boolean; partial?: boolean; titles: string[]; code: string; name?: string; help?: AttemptHelp; origin?: 'ref' | 'starter' | 'own' | 'none';
    /** Пояснения к замечаниям проверки: что именно увидела проверка (числа, состояния). У записей до 07.12.2026 поля нет. */
    reasons?: string[];
    /** Ошибка программы во время проверки. У записей до 07.12.2026 поля нет. */
    failure?: AttemptFailure };
/**
 * Ошибка программы Lua/Python в истории проверок: вид (опечатка или остановка), запись словаря объяснений (id), строка
 * и последняя строка сообщения интерпретатора. Для ошибок без объяснения — ещё обезличенный шаблон сообщения.
 */
export type AttemptFailure = { language: 'lua' | 'python'; kind: 'syntax' | 'runtime'; id: string | null; line: number | null; message: string; template?: string | null };
/** Честные зачёты: по первому зачёту каждой миссии, только у проверок, где записана помощь. */
export type HonestStats = { solvedNoHelp: number; firstTryClean: number; solvedAfterFix: number; solvedOwn: number; solvedWithSolution: number };
export type CabinetData = {
    user: AccountUser;
    classGroup: ClassInfo | null;
    progress: Record<AccountTrack, Record<string, Completion>>;
    activity: { days: Record<string, number>; today: string; current: number; best: number };
    stats: { attempts: number; solvedChecks: number; firstTrySolved: number; lastAttemptAt: number | null; honest?: HonestStats };
    recent: Omit<AttemptRecord, 'code'>[];
};
export type QuestMetrics = {
    track: AccountTrack; questId: string; opens: number; sessions: number; hints: number; done: number; leaves: number;
    medianDoneSeconds: number | null; medianLeaveSeconds: number | null;
    solutionOpens: number; checks: number; fails: number; passes: number; passShown: number; passOwn: number; passFirstTry: number; predictRight: number; predictWrong: number;
    /** Проверки, которые даже не запустились: пустая программа, не хватает обязательных блоков, в заготовке остались пропуски. */
    blocked: number;
    /** Почему чаще всего не проходит: метка из закрытого списка (nolift — не взлетел, route — не долетел, …) и сколько раз. */
    failReasons: { reason: string; count: number }[];
    /** Самые частые ошибки программ на миссии: категория (запись словаря объяснений или класс исключения) и сколько раз. У метрики до 07.12.2026 поля нет. */
    scriptErrors?: { reason: string; count: number }[];
};
export type MetricsSummary = {
    days: number; events: number; sessions: number; roles: Record<string, number>; features: Record<string, number>; tracks: Record<string, number>;
    mapOpens: number; cabinetOpens: number; sessionsByDay: Record<string, number>; quests: QuestMetrics[];
    /** Запуски и остановки программ по языкам, включая свободный полёт. */
    runs: Record<string, number>; stops: Record<string, number>;
    /** Ошибки браузера по виду и категории (runtime.webgl — исключение, связанное с WebGL): сколько раз. */
    errors: Record<string, number>;
    /** Ошибки программ Lua/Python по категориям — с открытыми миссиями и в свободном полёте. У метрики до 07.12.2026 поля нет. */
    scriptErrors?: Record<string, number>;
    /** Время от начала навигации до готовой страницы: замеров, медиана и 95-й процентиль в миллисекундах. */
    loadMs: { count: number; median: number; p95: number } | null;
};
export type BulkCredentials = { id: string; fullName: string; login: string; password: string };

export type ConsentForm = { consentPd: boolean; acceptTerms: boolean; confirmConsents?: boolean };
export type RegisterForm = { fullName: string; login: string; loginRepeat: string; password: string; passwordRepeat: string; invite?: string } & ConsentForm;
export type TeacherRegisterForm = RegisterForm & { orgName?: string; captchaToken?: string; captchaAnswer?: string; website?: string };
export type InviteState = 'ok' | 'expired' | 'revoked' | 'used-up';
export type InviteInfo = { kind: 'student' | 'teacher'; orgName: string; state: InviteState; message: string };
export type OrgInvite = { id: string; token: string; kind: 'student' | 'teacher'; createdAt: number; expiresAt: number; maxUses: number | null; uses: number; state: InviteState; createdBy: string };
export type OrgData = {
    org: { id: string; name: string; isMain: boolean; blocked: boolean; createdAt: number; ownerId: string; canManageTeam: boolean };
    teachers: Array<{ id: string; fullName: string; login: string; role: 'admin' | 'teacher'; isOwner: boolean; lastActiveAt: number | null }>;
    invites: OrgInvite[];
    counts: { students: number; teachers: number };
};
export type AdminOrg = { id: string; name: string; isMain: boolean; blocked: boolean; createdAt: number; ownerName: string; teachers: number; students: number; lastActiveAt: number | null };

export class ApiError extends Error {
    constructor(public status: number, message: string) { super(message); }
}

let user: AccountUser | null = null;
let identityVersion = 0;
let verifiedRevision: string | undefined;
/** Организация, с которой работает админ: id, «*» (все сразу) или null (своя). Учителям не нужна: сервер знает их организацию. */
let adminOrg: string | null = null;
export const getAdminOrg = (): string | null => adminOrg;
export function setAdminOrg(value: string | null): void { adminOrg = value; }
/** Сервер больше не узнаёт сессию (два часа без запросов): пользователь остаётся «текущим», но входить нужно заново. */
let expired = false;
const listeners = new Set<(user: AccountUser | null) => void>();
const expiredListeners = new Set<() => void>();

export const isSessionExpired = () => expired;
export function onSessionExpired(listener: () => void): () => void {
    expiredListeners.add(listener);
    return () => expiredListeners.delete(listener);
}

function markExpired(): void {
    if (!user || expired) return;
    expired = true;
    stopDiagnostics();
    expiredListeners.forEach((listener) => listener());
}

async function call<T>(method: string, url: string, body?: unknown, org = adminOrg): Promise<T> {
    const requester = user?.id;
    let response: Response;
    try {
        // Страница называет серверу того, под кем она работает: если cookie уже чужая (в другой вкладке вошёл другой
        // человек), сервер откажет, а не запишет зачёт не тому.
        const headers: Record<string, string> = {};
        if (body !== undefined) headers['Content-Type'] = 'application/json';
        if (user && !url.startsWith('/api/auth/login') && !url.startsWith('/api/auth/register')) headers['X-Pioneer-User'] = user.id;
        if (user?.role === 'admin' && org) headers['X-Pioneer-Org'] = org;
        response = await fetch(url, {
            method,
            credentials: 'same-origin',
            headers: Object.keys(headers).length ? headers : undefined,
            body: body === undefined ? undefined : JSON.stringify(body)
        });
    } catch {
        throw new ApiError(0, 'Нет связи с сервером. Проверьте подключение и попробуйте ещё раз.');
    }
    const data = await response.json().catch(() => ({}));
    if (requester !== user?.id && !url.startsWith('/api/auth/')) throw new ApiError(409, 'Изменился активный аккаунт.');
    if (!response.ok) {
        // 401 на запросе прогресса или кабинета при «текущем» пользователе: вход закончился. Ошибки входа и регистрации сюда не относятся.
        if (response.status === 401 && !url.startsWith('/api/auth/')) markExpired();
        throw new ApiError(response.status, data?.error || `Ошибка сервера (${response.status}).`);
    }
    return data as T;
}

export { call as accountRequest };

let lastAuthKind: 'login' | 'register' | 'restore' = 'restore';
export const getLastAuthKind = () => lastAuthKind;
export const getUser = () => user;

export function onUserChange(listener: (user: AccountUser | null) => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

function setUser(next: AccountUser | null, confirmed = true, cookieChange = true): void {
    // Повторный вход после истёкшей сессии тоже событие: накопленные зачёты нужно отправить.
    const changed = next?.id !== user?.id || (expired && next !== null);
    identityVersion++;
    if (cookieChange) {
        stopDiagnostics();
        announceAccountChange();
    }
    const revision = accountRevision();
    if (changed || (verifiedRevision !== undefined && verifiedRevision !== revision)) {
        metricQueue.length = 0;
        metricSid = '';
        try { window.sessionStorage.removeItem('pioneer:metrics:sid'); } catch { /* unavailable */ }
    }
    verifiedRevision = revision;
    user = next;
    expired = false;
    if (confirmed) setDiagnosticsIdentity(next);
    else stopDiagnostics();
    if (changed) listeners.forEach((listener) => listener(user));
}

const profileListeners = new Set<(user: AccountUser | null) => void>();
export function onProfileChange(listener: (user: AccountUser | null) => void): () => void {
    profileListeners.add(listener);
    return () => profileListeners.delete(listener);
}

/** Имя или флаг пароля изменились у того же пользователя: экраны обновляются, но обучение не перезапускается. */
export function replaceUser(next: AccountUser): void {
    if (user?.id !== next.id) return;
    if (next.viewAs || next.needsConsent) setDiagnosticsIdentity(next);
    user = next;
    profileListeners.forEach((listener) => listener(user));
}

let localDemo = false;
export const isLocalDemo = (): boolean => localDemo;

/** Проверка сессии при запуске: сервера может не быть (локальная сборка) — тогда работаем как гость. */
export async function restoreSession(): Promise<AccountUser | null> {
    const version = identityVersion;
    const revision = accountRevision();
    localDemo = false;
    try {
        const result = await call<{ user: AccountUser | null; localDemo?: boolean }>('GET', '/api/auth/me');
        if (version !== identityVersion || revision !== accountRevision()) return user;
        localDemo = result.localDemo === true;
        setUser(result.user ?? null, result.user !== undefined, false);
    } catch {
        if (version !== identityVersion || revision !== accountRevision()) return user;
        setUser(null, false, false);
    }
    trackEvent('session_start', { detail: user?.role ?? 'guest' });
    return user;
}

/**
 * Пока ученик работает, раз в несколько минут спрашиваем сервер «я ещё вошёл?»: сам этот запрос продлевает вход
 * на два часа. Если сервер уже не узнаёт сессию, показываем просьбу войти заново, не сбрасывая прогресс на экране.
 */
const KEEP_ALIVE_EVERY_MS = 5 * 60 * 1000;
let lastPing = 0;

export async function checkSession(): Promise<void> {
    if (!user || expired) return;
    const checkedUser = user;
    lastPing = Date.now();
    try {
        const result = await call<{ user: AccountUser | null }>('GET', '/api/auth/me');
        // Сессия закончилась или в этом браузере уже вошёл другой человек: входить нужно заново.
        if (user === checkedUser && (result.user?.id !== checkedUser.id || Boolean(result.user?.viewAs) !== Boolean(user.viewAs))) markExpired();
    } catch {
        // Нет связи: решение отложено до следующей проверки.
    }
}

export function startKeepAlive(): void {
    const touch = () => { if (user && !expired && Date.now() - lastPing > KEEP_ALIVE_EVERY_MS) void checkSession(); };
    // Вернулись во вкладку: вход мог смениться в соседней, проверяем сразу, а не через пять минут.
    const recheck = () => { if (user && !expired && !document.hidden) void checkSession(); };
    ['pointerdown', 'keydown'].forEach((name) => window.addEventListener(name, touch, { passive: true, capture: true }));
    document.addEventListener('visibilitychange', recheck);
    window.addEventListener('focus', recheck);
}

async function authenticate(kind: 'login' | 'register' | 'register-teacher' | 'consent', form: object): Promise<AccountUser> {
    const consent = kind === 'consent';
    const version = ++identityVersion;
    const revision = accountRevision();
    const fields = authVisitFields(consent ? user?.id : undefined);
    try {
        const result = await call<{ user: AccountUser; visitLinked?: boolean }>('POST', '/api/auth/' + kind, { ...form, ...fields });
        if (version !== identityVersion || revision !== accountRevision() || (consent && result.user.id !== user?.id)) {
            throw new ApiError(409, 'Изменился активный аккаунт. Обновите страницу.');
        }
        confirmVisitAuth(result.user, fields.visit, result.visitLinked === true, consent);
        if (consent) {
            setDiagnosticsIdentity(result.user);
            replaceUser(result.user);
        } else {
            if (result.user.id !== user?.id) adminOrg = null;
            lastAuthKind = kind === 'login' ? 'login' : 'register';
            setUser(result.user, true, false);
        }
        return result.user;
    } catch (error) {
        if (version === identityVersion) cancelVisitAuth(fields.visit);
        throw error;
    }
}

export const login = (loginName: string, password: string) => authenticate('login', { login: loginName, password });
export const register = (form: RegisterForm) => authenticate('register', form);
export const registerTeacher = (form: TeacherRegisterForm) => authenticate('register-teacher', form);

/** Принять политику и условия (для тех, кто пришёл раньше или при смене версии). */
export const acceptConsent = (form: ConsentForm) => authenticate('consent', form);

/** Вопрос «не бот» для регистрации учителя: текст и подписанный токен. */
export const fetchCaptcha = (): Promise<{ token: string; question: string }> => call('GET', '/api/auth/captcha');

/** Что за ссылка-приглашение (без входа): чья организация, для кого и действует ли. */
export const fetchInvite = (token: string): Promise<InviteInfo> => call('GET', `/api/invites/${encodeURIComponent(token)}`);

/** Ученик с аккаунтом переходит в организацию по ссылке (после его согласия в окне). */
export async function joinOrganization(invite: string): Promise<AccountUser> {
    const result = await call<{ user: AccountUser }>('POST', '/api/auth/join', { invite });
    replaceUser(result.user);
    return result.user;
}

/** Ученик удаляет свой аккаунт: сервер просит логин и пароль. На этом компьютере стираются и его локальный прогресс и черновики. */
export async function deleteMyAccount(confirm: string, password: string): Promise<void> {
    const id = user?.id;
    await call('POST', '/api/auth/delete-account', { confirm, password });
    try {
        if (id) {
            const marker = `:u:${id}`;
            Object.keys(window.localStorage).filter((key) => key.startsWith('pioneer:') && key.includes(marker)).forEach((key) => window.localStorage.removeItem(key));
        }
    } catch { /* хранилище недоступно: на сервере всё уже удалено */ }
    adminOrg = null;
    setUser(null);
}

export async function logout(): Promise<void> {
    // Logging out of a shared view may restore the teacher cookie. Wait for identity confirmation in that case.
    const wasViewing = Boolean(user?.viewAs);
    const version = ++identityVersion;
    const revision = accountRevision();
    await finishNamedVisit();
    if (version !== identityVersion || revision !== accountRevision()) return;
    const confirmed = await call('POST', '/api/auth/logout').then(() => true, () => false);
    if (version !== identityVersion || revision !== accountRevision()) return;
    adminOrg = null;
    setUser(null, confirmed && !wasViewing, confirmed);
}

/** Учитель открывает обучение и кабинет ученика его глазами, не зная пароля. Менять в этом режиме ничего нельзя. */
export async function viewAsStudent(id: string): Promise<AccountUser> {
    const { user: next } = await call<{ user: AccountUser }>('POST', `/api/teacher/students/${encodeURIComponent(id)}/view`);
    setUser(next);
    return next;
}

/** Выход из режима просмотра обратно в аккаунт учителя. */
export async function exitStudentView(): Promise<void> {
    const { user: next } = await call<{ user: AccountUser | null }>('POST', '/api/auth/view-exit');
    setUser(next);
}

export async function changePassword(current: string, password: string, passwordRepeat: string): Promise<void> {
    await call('POST', '/api/auth/password', { current, password, passwordRepeat });
}

export const fetchProgress = async (): Promise<ServerProgress> => (await call<{ progress: ServerProgress }>('GET', '/api/progress')).progress;

/** Результат одной проверки для журнала учителя; ошибки отправки не должны мешать ученику. */
export const reportAttempt = async (attempt: { track: AccountTrack; questId: string; solved: boolean; titles: string[]; code: string; partial?: boolean; help?: AttemptHelp; origin?: AttemptRecord['origin']; reasons?: string[]; failure?: AttemptFailure }): Promise<void> => {
    try { await call('POST', '/api/learning/attempt', attempt); } catch { /* журнал не критичен */ }
};

export type QuestStats = { track: AccountTrack; questId: string; attempts: number; solved: number; partial: number; failures: number; students: number; studentsSolved: number; avgAttemptsToSolve: number | null; avgFailsToSolve: number | null; topIssues: { title: string; count: number }[] };
export type FailedAttempt = { at: number; name: string; titles: string[]; code: string; failure?: AttemptFailure };
export type StuckStudent = { userId: string; name: string; fails: number; lastAt: number };

export const reportCompleted = async (track: AccountTrack, questId: string): Promise<void> => {
    await call('POST', '/api/progress/complete', { track, questId });
};

export const tzOffset = () => new Date().getTimezoneOffset();

/** Личный кабинет ученика. */
export const cabinetApi = {
    get: () => call<CabinetData>('GET', `/api/me/cabinet?tz=${tzOffset()}`),
    attempts: async (track?: AccountTrack, questId?: string) => {
        const query = new URLSearchParams();
        if (track) query.set('track', track);
        if (questId) query.set('questId', questId);
        return (await call<{ attempts: AttemptRecord[] }>('GET', `/api/me/attempts?${query}`)).attempts;
    },
    rename: async (fullName: string) => (await call<{ user: AccountUser }>('PATCH', '/api/auth/profile', { fullName })).user
};

export const teacherApi = {
    overview: () => call<Overview>('GET', `/api/teacher/overview?tz=${tzOffset()}`),
    metrics: async (days: number) => (await call<{ summary: MetricsSummary | null }>('GET', `/api/teacher/metrics?days=${days}`)).summary,
    attempts: async (track: AccountTrack, classId = '') => (await call<{ stats: QuestStats[] }>('GET', `/api/teacher/attempts?track=${track}${classId ? `&classId=${encodeURIComponent(classId)}` : ''}`)).stats,
    failures: (track: AccountTrack, questId: string, classId = '') => call<{ failures: FailedAttempt[]; stuck: StuckStudent[] }>('GET', `/api/teacher/attempts/${encodeURIComponent(questId)}?track=${track}${classId ? `&classId=${encodeURIComponent(classId)}` : ''}`),
    list: async () => (await call<{ students: StudentSummary[] }>('GET', '/api/teacher/students')).students,
    get: async (id: string) => (await call<{ student: StudentDetail }>('GET', `/api/teacher/students/${id}`)).student,
    create: async (body: { fullName: string; login: string; password: string; classId?: string | null }) => (await call<{ student: StudentDetail }>('POST', '/api/teacher/students', body)).student,
    update: async (id: string, body: { fullName?: string; login?: string; password?: string; classId?: string | null; note?: string }) => (await call<{ student: StudentDetail }>('PATCH', `/api/teacher/students/${id}`, body)).student,
    remove: async (id: string) => { await call('DELETE', `/api/teacher/students/${id}`); },
    setDone: async (id: string, track: AccountTrack, questId: string, done: boolean, note?: string) =>
        (await call<{ student: StudentDetail }>('PUT', `/api/teacher/students/${id}/progress`, { track, questId, done, note })).student,
    studentAttempts: async (id: string, track?: AccountTrack, questId?: string) => {
        const query = new URLSearchParams();
        if (track) query.set('track', track);
        if (questId) query.set('questId', questId);
        return (await call<{ attempts: AttemptRecord[] }>('GET', `/api/teacher/students/${id}/attempts?${query}`)).attempts;
    },
    studentActivity: (id: string) => call<CabinetData>('GET', `/api/teacher/students/${id}/activity?tz=${tzOffset()}`),
    createClass: async (name: string) => (await call<{ classGroup: ClassInfo }>('POST', '/api/teacher/classes', { name })).classGroup,
    renameClass: async (id: string, name: string) => (await call<{ classGroup: ClassInfo }>('PATCH', `/api/teacher/classes/${id}`, { name })).classGroup,
    deleteClass: async (id: string) => { await call('DELETE', `/api/teacher/classes/${id}`); },
    bulkCreate: (names: string, classId: string | null) => call<{ created: BulkCredentials[]; skipped: { line: string; reason: string }[] }>('POST', '/api/teacher/students/bulk', { names, classId }),
    moveStudents: (ids: string[], classId: string | null) => call<{ moved: number }>('POST', '/api/teacher/students/batch', { ids, action: 'move', classId }),
    resetPasswords: async (ids: string[]) => (await call<{ passwords: BulkCredentials[] }>('POST', '/api/teacher/students/batch', { ids, action: 'reset' })).passwords
};

/** Организация учителя: команда и ссылки-приглашения. */
export const orgApi = {
    get: () => call<OrgData>('GET', '/api/org'),
    rename: (name: string) => call<OrgData>('PATCH', '/api/org', { name }),
    createInvite: async (kind: 'student' | 'teacher', options: { days?: number; maxUses?: number | null } = {}) =>
        (await call<{ invite: OrgInvite }>('POST', '/api/org/invites', { kind, ...options })).invite,
    revokeInvite: async (id: string) => { await call('DELETE', `/api/org/invites/${encodeURIComponent(id)}`); },
    removeTeacher: async (id: string) => { await call('DELETE', `/api/org/teachers/${encodeURIComponent(id)}`); }
};

/** Администратор: все организации. */
export const adminApi = {
    analytics: (days: number, q: string, userId: string) => {
        const params = new URLSearchParams({ days: String(days), q });
        if (userId) params.set('userId', userId);
        return call<import('../../../server/admin-analytics-types.js').AdminAnalytics>('GET', '/api/admin/analytics?' + params);
    },
    problemAttempts: async (problem: import('../../../server/admin-analytics-types.js').AnalyticsProblem) => {
        const query = new URLSearchParams({ track: problem.track, questId: problem.questId });
        return (await call<{ attempts: AttemptRecord[] }>('GET',
            `/api/teacher/students/${encodeURIComponent(problem.user.id)}/attempts?${query}`, undefined, problem.user.orgId)).attempts;
    },
    accessHistory: (loginName: string) => call<{ fullName: string; entries: AccountAccessEntry[] }>('GET',
        '/api/admin/access-history?login=' + encodeURIComponent(loginName)),
    guestSessions: () => call<SessionList>('GET', '/api/admin/guest-sessions'),
    guestSession: async (id: string) => (await call<{ session: SessionDetail }>('GET', `/api/admin/guest-sessions/${encodeURIComponent(id)}`)).session,
    userSessions: () => call<SessionList>('GET', '/api/admin/user-sessions'),
    userSession: async (id: string) => (await call<{ session: SessionDetail }>('GET', `/api/admin/user-sessions/${encodeURIComponent(id)}`)).session,
    viewAsTeacher: async (id: string) => {
        const { user: next } = await call<{ user: AccountUser }>('POST', `/api/admin/teachers/${encodeURIComponent(id)}/view`);
        setUser(next);
    },
    orgs: async () => (await call<{ orgs: AdminOrg[] }>('GET', '/api/admin/orgs')).orgs,
    update: async (id: string, body: { name?: string; blocked?: boolean }) => { await call('PATCH', `/api/admin/orgs/${encodeURIComponent(id)}`, body); },
    remove: (id: string) => call<{ movedStudents: number; removedTeachers: number }>('DELETE', `/api/admin/orgs/${encodeURIComponent(id)}`),
    resetTeacherPassword: (id: string) => call<{ password: string; login: string; fullName: string }>('POST', `/api/admin/teachers/${encodeURIComponent(id)}/reset-password`)
};

/* ---------- Анонимная метрика ---------- */

/**
 * Что делают в симуляторе: открыли миссию, попросили подсказку, ушли. Без имён, логинов и кода: случайный номер вкладки
 * и название события. Нужна, чтобы видеть, какие уроки улучшать. Ошибки отправки никому не мешают.
 */
type MetricPayload = { name: string; track?: string; questId?: string; value?: number; detail?: string };
const metricQueue: MetricPayload[] = [];
let metricTimer = 0;
let metricSid = '';

function sessionTabId(): string {
    if (metricSid) return metricSid;
    try {
        metricSid = sessionStorage.getItem('pioneer:metrics:sid') || '';
        if (!metricSid) {
            metricSid = (crypto.randomUUID?.() ?? `${Date.now()}${Math.random()}`).replace(/[^A-Za-z0-9]/g, '').slice(0, 32);
            sessionStorage.setItem('pioneer:metrics:sid', metricSid);
        }
    } catch {
        metricSid = metricSid || `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    }
    return metricSid;
}

export function flushMetrics(useBeacon = false): void {
    window.clearTimeout(metricTimer);
    metricTimer = 0;
    if (expired || user?.viewAs || user?.needsConsent || browserDeclinesMetrics()
        || (verifiedRevision !== undefined && verifiedRevision !== accountRevision())) metricQueue.length = 0;
    if (!metricQueue.length) return;
    const body = JSON.stringify({ sid: sessionTabId(), events: metricQueue.splice(0, 30) });
    try {
        if (useBeacon && navigator.sendBeacon) navigator.sendBeacon('/api/metrics', new Blob([body], { type: 'application/json' }));
        else void fetch('/api/metrics', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => undefined);
    } catch { /* метрика не критична */ }
}

/** Ставит событие в очередь метрики; уйдёт через 4 секунды, при 20 событиях или при уходе со страницы. */
function queueMetric(name: string, extra: Omit<MetricPayload, 'name'> = {}): void {
    metricQueue.push({ name, ...extra });
    if (metricQueue.length >= 20) flushMetrics();
    else if (!metricTimer) metricTimer = window.setTimeout(() => flushMetrics(), 4000);
}

/**
 * События журнала посещений, которые живут дольше его семи дней: запуски и остановки программ (виден свободный полёт),
 * открытые разделы, готовность страницы и ошибки браузера. Очередь сбрасывается, если метрика недоступна (см. flushMetrics).
 */
setGuestMetricSink(queueMetric);

export function trackEvent(name: string, extra: Omit<MetricPayload, 'name'> = {}): void {
    if (expired || user?.viewAs || user?.needsConsent || browserDeclinesMetrics()) return;
    recordGuestMetric(name, extra);
    queueMetric(name, extra);
}

if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', () => flushMetrics(true));
    document.addEventListener('visibilitychange', () => { if (document.hidden) flushMetrics(true); });
}
