import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
// @ts-expect-error The project uses jsdom in its browser-facing tests without @types/jsdom.
import { JSDOM } from 'jsdom';
import { adminApi, getAdminOrg, getUser, login, logout, orgApi, setAdminOrg, teacherApi, type AdminOrg, type AttemptRecord, type OrgInvite, type Overview, type OverviewStudent } from '../public/modules/learning/account.js';
import { accountAccessReport, sessionTimeline, type SessionDetail } from '../public/modules/learning/guest-session-report.js';
import { analysisPanel } from '../public/modules/learning/admin-analytics.js';
import { closeTeacherPanel, openTeacherPanel } from '../public/modules/learning/teacher-panel.js';
import type { AdminAnalytics } from '../server/admin-analytics-types.js';

const classId = 'flight';
function pupil(id: string, fullName: string, group: string | null): OverviewStudent {
    return { id, role: 'student', fullName, login: id, classId: group, createdAt: 0, lastActiveAt: null, note: '',
        counts: { lua: 0, python: 0, blocks: 0, bricks: 0, sdk2: 0 }, done: { lua: [], python: [], blocks: [], bricks: [], sdk2: [] },
        attemptsTotal: 0, attempts7d: 0, lastAttemptAt: null, stuck: null };
}
const anna = pupil('anna', 'Анна', classId);
const boris = { ...pupil('boris', 'Борис', classId), stuck: { track: 'lua' as const, questId: 'q1', fails: 3, lastAt: 1 } };
const vera = pupil('vera', 'Вера', null);
const ov: Overview = { students: [anna, boris, vera], classes: [{ id: classId, name: 'Лётный класс', createdAt: 0 }], activity: {}, today: '2026-12-04' };
const orgs: AdminOrg[] = [
    { id: 'school1', name: 'Школа Север', ownerName: 'Юлия', students: 3, teachers: 1, lastActiveAt: null, createdAt: 0, isMain: true, blocked: false },
    { id: 'school2', name: 'Школа Юг', ownerName: 'Константин', students: 2, teachers: 1, lastActiveAt: null, createdAt: 0, isMain: false, blocked: true }
];
let dom: InstanceType<typeof JSDOM>;
const envKeys = ['document', 'window', 'HTMLElement', 'HTMLSelectElement', 'HTMLInputElement', 'FormData', 'Event'];
let saved: Map<string, PropertyDescriptor | undefined>;
const by = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
const names = () => [...document.querySelectorAll('[data-act="open-student"] strong')].map(el => el.textContent);
function change(selector: string, value: string, event = 'change') {
    const input = by<HTMLInputElement | HTMLSelectElement>(selector);
    input.value = value;
    input.dispatchEvent(new Event(event, { bubbles: true }));
}
beforeEach(() => {
    saved = new Map(envKeys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
    dom = new JSDOM('<!doctype html><body></body>', { url: 'https://school.example/' });
    for (const key of envKeys) Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
    dom.window.HTMLElement.prototype.scrollIntoView = jest.fn();
    setAdminOrg(null);
});
afterEach(async () => {
    closeTeacherPanel();
    await logout();
    jest.restoreAllMocks();
    dom.window.close();
    for (const [key, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
    }
});

async function open(role: 'teacher' | 'admin', overview: Overview = ov, org?: { id: string; name: string; isOwner: boolean }) {
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ user: { id: 'me', role, fullName: 'Преподаватель', login: 'me', org } }));
    jest.spyOn(adminApi, 'orgs').mockResolvedValue(orgs);
    jest.spyOn(teacherApi, 'overview').mockResolvedValue(overview);
    await login('me', 'password');
    await openTeacherPanel();
}

function mockStudent(row: OverviewStudent) {
    const progress = { blocks: {}, lua: {}, python: {}, sdk2: {}, bricks: {} };
    jest.spyOn(teacherApi, 'get').mockResolvedValue({ ...row, progress });
    jest.spyOn(teacherApi, 'studentActivity').mockResolvedValue({
        user: row, classGroup: null, progress, recent: [],
        activity: { days: {}, today: ov.today, current: 0, best: 0 },
        stats: { attempts: 0, solvedChecks: 0, firstTrySolved: 0, lastAttemptAt: null }
    });
}

test('ячейка непроблемной главы раскрывает только её, а возврат восстанавливает фильтры, прокрутку и фокус', async () => {
    await open('teacher');
    mockStudent(anna);
    const attempts = jest.spyOn(teacherApi, 'studentAttempts').mockResolvedValue([]);
    by('[data-view="matrix"]').click();
    by('[data-act="matrix-track"][data-track="blocks"]').click();
    change('[data-filter="classId"]', classId);
    change('[data-filter="search"]', 'anna', 'input');
    const cells = [...document.querySelectorAll<HTMLButtonElement>('[data-act="open-student"][data-group][data-id="anna"]')];
    expect(cells.length).toBeGreaterThan(1);
    const cell = cells[1];
    const source = `[data-act="open-student"][data-id="anna"][data-track="blocks"][data-group="${cell.dataset.group}"]`;
    by('.cabt-matrixwrap').scrollLeft = 124;
    by('.cabt-content').scrollTop = 85;
    cell.click();
    await tick();
    const expanded = document.querySelectorAll('[data-act="group-toggle"][aria-expanded="true"]');
    expect(expanded.length).toBe(1);
    expect(expanded[0].getAttribute('data-group')).toBe(`blocks:${cell.dataset.group}`);
    expect(document.activeElement).toBe(expanded[0]);
    expect(attempts).not.toHaveBeenCalled();
    by('[data-act="student-back"]').click();
    expect(by<HTMLInputElement>('[data-filter="search"]').value).toBe('anna');
    expect(by<HTMLSelectElement>('[data-filter="classId"]').value).toBe(classId);
    expect(by('.cabt-content').scrollTop).toBe(85);
    expect(by('.cabt-matrixwrap').scrollLeft).toBe(124);
    expect(document.activeElement).toBe(by(source));
});

const needsHelp = { ...boris, stuck: { track: 'blocks' as const, questId: 'bk-altitude', fails: 3, lastAt: 1 } };

const signedIn: SessionDetail = {
    id: 'visit1', user: { id: anna.id, fullName: 'Анна Королёва', login: 'test.anna', role: 'student' },
    startedAt: 1000, authAt: 4000, authKind: 'login', lastAt: 8000, activeSeconds: 4,
    sourceHost: 'school.example', entryPath: '/uroki/lua/', ip: '192.0.2.2', region: 'Тестовый регион',
    device: { os: 'Android 13', deviceType: 'Телефон', browser: 'Chrome 132', language: 'ru-RU', viewport: '390 × 844' },
    eventCount: 6, errorCount: 0, events: [
        { seq: 1, at: 1000, name: 'session_start' }, { seq: 2, at: 2000, name: 'page_open', detail: 'course' },
        { seq: 3, at: 5000, name: 'example_open', detail: 'flight.lua' },
        { seq: 4, at: 6000, name: 'program_run' }, { seq: 5, at: 7000, name: 'heartbeat' },
        { seq: 6, at: 7200, name: 'program_ready', detail: '1200' },
        { seq: 7, at: 8000, name: 'program_stop' }
    ]
};

test('администратор находит сессии по роли, ФИО и логину, читает действия до и после входа', async () => {
    await open('admin');
    jest.spyOn(adminApi, 'userSessions').mockResolvedValue({ retentionDays: 7, sessions: [
        signedIn,
        { ...signedIn, id: 'visit2', user: { ...signedIn.user!, id: 'staff', role: 'teacher', login: 'test.teacher' } },
        { ...signedIn, id: 'visit3', user: { id: 'admin', role: 'admin', login: 'test.admin', fullName: 'Алексей' } }
    ] });
    jest.spyOn(adminApi, 'userSession').mockResolvedValue(signedIn);
    by('[data-view="user-sessions"]').click();
    await tick();
    const results = () => [...document.querySelectorAll('[data-act="guest-detail"]')].map(el => el.getAttribute('data-id'));
    expect(results()).toHaveLength(3);
    change('[data-session-role]', 'admin');
    expect(results()).toEqual(['visit3']);
    change('[data-session-role]', 'teacher');
    expect(results()).toEqual(['visit2']);
    change('[data-session-role]', '');
    change('[data-keep="session-search"]', 'КОРОЛЕВА Анна', 'input');
    expect(results()).toEqual(['visit1', 'visit2']);
    change('[data-keep="session-search"]', 'test.anna', 'input');
    expect(results()).toEqual(['visit1']);
    by('[data-act="guest-detail"]').click();
    await tick();
    expect(adminApi.userSession).toHaveBeenCalledWith('visit1');
    expect([...document.querySelectorAll('ol li strong')].map(el => el.textContent)).toEqual([
        'Начало посещения', 'Открыта страница', 'Вход в аккаунт', 'Открыт пример', 'Запуск программы', 'Подготовка программы завершена', 'Остановка программы'
    ]);
    expect(by('ol').textContent).toContain('1,2 с');
    expect(by('ol').textContent).toContain('flight.lua');
    expect(by('[data-auth-event] time').getAttribute('datetime')).toBe(new Date(4000).toISOString());
    for (const value of Object.values(signedIn.device!)) expect(by('dl').textContent).toContain(value);
    by('[data-act="guest-back"]').click();
    expect(results()).toEqual(['visit1']);
    expect(document.activeElement).toBe(by('[data-act="guest-detail"]'));
});

test('из карточки открывается журнал по ID даже при смене логина, с возвратом к тому же ученику', async () => {
    await open('admin');
    mockStudent(anna);
    jest.spyOn(adminApi, 'userSessions').mockResolvedValue({ retentionDays: 7, sessions: [
        signedIn, { ...signedIn, id: 'other', user: { ...signedIn.user!, id: 'different', login: anna.login } }
    ] });
    by('[data-act="open-student"][data-id="anna"]').click();
    await tick();
    by('[data-act="student-sessions"]').click();
    await tick();
    expect(by('[data-act="admin-scope"]')).toBeNull();
    expect(by('[data-id="visit1"]')).toBeTruthy();
    expect(by('[data-id="other"]')).toBeNull();
    by('[data-act="session-student-back"]').click();
    expect(by('[data-student-name]').textContent).toBe(anna.fullName);
    expect(document.activeElement).toBe(by('[data-act="student-sessions"]'));
});

test.each(['teacher', 'admin'] as const)('учитель и просмотр от чужого имени не получают журнал (%s)', async role => {
    await open(role);
    if (role === 'admin') {
        getUser()!.viewAs = { teacherName: 'Наставник' };
        await openTeacherPanel();
    }
    mockStudent(anna);
    by('[data-act="open-student"][data-id="anna"]').click();
    await tick();
    expect(by('[data-act="student-sessions"], [data-view="sessions"], [data-view="user-sessions"], [data-view="access"]')).toBeNull();
    const request = jest.spyOn(adminApi, 'userSessions');
    const fake = document.createElement('button');
    fake.dataset.act = 'tab';
    fake.dataset.view = 'user-sessions';
    by('.cabt-content').append(fake);
    fake.click();
    expect(request).not.toHaveBeenCalled();
});

test('старые записи без времени входа, регистрация и сведения об устройстве отображаются безопасно', () => {
    const device = { ...signedIn.device!, browser: '<img src=x>', os: 'Windows 11' };
    const noLogin = sessionTimeline({ ...signedIn, authAt: undefined, device: undefined, lastAt: 10_000 });
    expect(noLogin).toContain('Вход в этой сессии не зафиксирован');
    expect(noLogin).not.toContain('data-auth-event');
    expect(noLogin).toContain('<dt>Между сохранёнными событиями</dt><dd>7 с</dd>');
    expect(noLogin).toContain('<dt>Активное время</dt><dd>4 с</dd>');
    const partialDevice = sessionTimeline({ ...signedIn, device: { ...device, language: null, viewport: undefined } });
    expect(partialDevice).toContain('<dt>Язык браузера</dt><dd>Нет данных</dd>');
    expect(partialDevice).toContain('<dt>Размер окна в CSS-пикселях</dt><dd>Нет данных</dd>');
    const register = sessionTimeline({ ...signedIn, authKind: 'register', device });
    expect(register).toContain('<strong>Регистрация</strong>');
    const history = accountAccessReport('anna', 'Анна', [{ ...signedIn, at: 4000, kind: 'login', device }], '', false);
    for (const markup of [history, register]) {
        expect(markup).toContain('Windows 11');
        expect(markup).toContain('390 × 844');
        expect(markup).toContain('&lt;img src=x&gt;');
        expect(markup).not.toContain('<img src=x>');
    }
});

test('ошибка программы в журнале действий названа по-русски, а шаблон показан только у ошибки без объяснения', () => {
    const html = sessionTimeline({ ...signedIn, events: [
        { seq: 1, at: 1000, name: 'script_error', track: 'lua', questId: 'academy-003', detail: 'lua.syntax.missingEnd' },
        { seq: 2, at: 2000, name: 'script_error', track: 'python', detail: 'py.runtime.other.importerror', template: 'ImportError: cannot import * from *' },
        { seq: 3, at: 3000, name: 'script_error', track: 'python', detail: 'py.runtime.other.importerror', template: '<script>secret</script>' }
    ] });
    expect(html).toContain('<strong>Ошибка программы</strong><small>Lua · academy-003 · Не хватает end</small>');
    expect(html).toContain('<strong>Ошибка программы</strong><small>Python · остановка без объяснения (ImportError) · шаблон: ImportError: cannot import * from *</small>');
    // Сервер такой шаблон не пропускает; на случай старого журнала текст показывается как текст.
    expect(html).not.toContain('<script>');
});

test('аналитика подписывает ошибки программ по-русски, а без объяснения показывает обезличенный шаблон', () => {
    const pupil = { id: 'anna', login: 'test.anna', fullName: 'Анна Королёва', role: 'student' as const, orgId: 'main', orgName: 'Основная' };
    const data: AdminAnalytics = {
        days: 7, visitDays: 7, matchCount: 0, matches: [],
        attempts: { total: 2, solved: 0, partial: 0, failed: 2, stalled: 0, launchErrors: 2, referenceFailed: 0 },
        visits: { guests: 0, users: 0, activeSeconds: 0, errors: 0, browsers: [], sources: [], errorKinds: [], loadMs: null },
        python: { count: 0, medianMs: null, p95Ms: null, slowCount: 0, slowThresholdMs: 10_000 },
        crawlers: 0, problemCount: 1, slowStarts: [],
        problems: [{ user: pupil, track: 'python', questId: 'academy-003', lastAt: 5000, solvedLater: false, failed: 2, stalled: 0,
            launchErrors: 2, referenceFailed: 0, scriptErrors: [{ label: 'py.runtime.nameError', count: 1 }, { label: 'ImportError: cannot import * from *', count: 1 }] }],
        scriptErrors: {
            journal: [{ label: 'lua.syntax.missingName', count: 12 }, { label: 'py.runtime.other.importerror', count: 2 }],
            checkLog: [{ label: 'py.runtime.nameError', count: 1 }, { label: 'ImportError: cannot import * from *', count: 1 }],
            unexplained: [{ label: 'ImportError: cannot import * from *', journal: 2, checkLog: 1 }]
        }
    };
    const html = analysisPanel(7, '', data, '', () => 'Красная маска');
    const text = html.replace(/\s+/g, ' ');
    expect(text).toContain('<h4>Ошибки в программах</h4>');
    expect(text).toContain('<span>Lua — Не хватает имени</span>');
    expect(text).toContain('<span>Python — Имя не найдено</span>');
    expect(text).toContain('<span>Python — остановка без объяснения (ImportError)</span>');
    expect(text).toContain('<h4>Без объяснения · 3</h4> <p>Словарь не узнаёт эти сообщения: ученик видит только технический текст. Имена и числа заменены знаками.</p>');
    expect(text).toContain('<code>ImportError: cannot import * from *</code></span> <small class="cab-muted">журнал 2 · проверки 1</small> <strong>3</strong>');
    expect(text).toContain('Ошибка программы: Python — Имя не найдено · 1');
    // В строке ученика — самая частая его ошибка; без записи в словаре показывается шаблон сообщения.
    const unexplainedFirst = { ...data, problems: [{ ...data.problems[0], scriptErrors: [...data.problems[0].scriptErrors].reverse() }] };
    expect(analysisPanel(7, '', unexplainedFirst, '', () => 'Красная маска')).toContain('Ошибка без объяснения: ImportError: cannot import * from * · 1');
    // У сервера прошлой версии такого блока нет.
    const legacy = { ...data, scriptErrors: undefined } as unknown as AdminAnalytics;
    expect(analysisPanel(7, '', legacy, '', () => '')).not.toContain('Ошибки в программах');
});
const failed: AttemptRecord = { at: 100000, track: 'blocks', questId: 'bk-altitude', solved: false, titles: ['Высота ниже задания', 'Посадка не выполнена', 'Нет завершения'], code: '<пример>' };

test('панель помощи журнала учитывает курс, класс и поиск и возвращает к той же попытке', async () => {
    await open('teacher', { ...ov, students: [anna, needsHelp, vera] });
    mockStudent(needsHelp);
    const attempts = jest.spyOn(teacherApi, 'studentAttempts').mockResolvedValue([failed]);
    const source = '[data-act="matrix-help"][data-id="boris"]';
    by('[data-view="matrix"]').click();
    by('[data-act="matrix-track"][data-track="lua"]').click();
    expect(by(source)).toBeNull();
    by('[data-act="matrix-track"][data-track="blocks"]').click();
    change('[data-filter="classId"]', 'none');
    expect(by(source)).toBeNull();
    change('[data-filter="classId"]', classId);
    change('[data-filter="search"]', 'anna', 'input');
    expect(by(source)).toBeNull();
    change('[data-filter="search"]', 'boris', 'input');
    expect(by(source).textContent).toContain('3 попытки подряд');
    by(source).click();
    await tick();
    expect(attempts).toHaveBeenCalledWith('boris', 'blocks', 'bk-altitude');
    by('[data-act="student-back"]').click();
    expect(by<HTMLInputElement>('[data-filter="search"]').value).toBe('boris');
    expect(document.activeElement).toBe(by(source));
});

test('новая карточка объясняет пустой прогресс и отделяет доступ от миссий', async () => {
    await open('teacher');
    mockStudent(anna);
    by('[data-act="open-student"][data-id="anna"]').click();
    await tick();
    expect(by('#cabt-student-study').hidden).toBe(false);
    expect(by('.cabt-study-empty').textContent).toContain('ещё не отправлял решения');
    expect(by('.cabt-study-next').textContent).toContain('Первая миссия');
    expect(by('#cabt-student-history').hidden).toBe(true);
    expect(by('#cabt-student-account').hidden).toBe(true);
    const account = by('[data-act="student-section"][data-section="account"]');
    account.click();
    expect(account.getAttribute('aria-pressed')).toBe('true');
    expect(by('#cabt-student-study').hidden).toBe(true);
    expect(by('#cabt-student-account').hidden).toBe(false);
    expect(by<HTMLDetailsElement>('[data-student-settings]').open).toBe(true);
    expect(by('[data-act="delete-student"]').closest('details')?.open).toBe(false);
});

test('карточка открывает недавнюю проверку правильного языка и сохраняет черновик при смене раздела', async () => {
    await open('teacher');
    mockStudent(anna);
    const cabinet = await teacherApi.studentActivity(anna.id);
    cabinet.recent.push(failed);
    cabinet.stats.attempts = 1;
    const attempts = jest.spyOn(teacherApi, 'studentAttempts').mockResolvedValue([failed]);
    by('[data-act="open-student"][data-id="anna"]').click();
    await tick();
    expect(by('.cabt-study-focus').textContent).toContain('Последняя проверка');
    expect(by('[data-act="student-track"][data-track="blocks"]').getAttribute('aria-selected')).toBe('true');
    by('[data-act="student-track"][data-track="lua"]').click();
    by('[data-act="student-section"][data-section="history"]').click();
    by('.cabt-student-recent button').click();
    await tick();
    expect(attempts).toHaveBeenCalledWith('anna', 'blocks', failed.questId);
    expect(by('#cabt-student-study').hidden).toBe(false);
    expect(by('[data-act="student-track"][data-track="blocks"]').getAttribute('aria-selected')).toBe('true');
    by<HTMLDetailsElement>('.cabt-mark-details').open = true;
    const draft = by<HTMLTextAreaElement>('[data-form="mark"] textarea');
    draft.value = 'Разобрать высоту';
    by('[data-act="student-section"][data-section="account"]').click();
    by('[data-act="student-section"][data-section="study"]').click();
    expect(by('[data-form="mark"] textarea')).toBe(draft);
    expect(draft.value).toBe('Разобрать высоту');
});

test('проблемная ячейка ведёт к коду попытки; ошибка и повтор не сбрасывают комментарий и раскрывают всю историю', async () => {
    await open('teacher', { ...ov, students: [needsHelp] });
    mockStudent(needsHelp);
    let rejectFirst!: (error: Error) => void;
    const attempts = jest.spyOn(teacherApi, 'studentAttempts')
        .mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectFirst = reject; }))
        .mockResolvedValueOnce(Array.from({ length: 17 }, (_, i) => ({ ...failed, at: failed.at - i })));
    by('[data-view="matrix"]').click();
    by('[data-act="matrix-track"][data-track="blocks"]').click();
    by('[data-act="open-student"][data-group][data-mission="bk-altitude"]').click();
    await tick();
    expect(attempts).toHaveBeenCalledWith('boris', 'blocks', 'bk-altitude');
    expect(document.activeElement).toBe(by('[data-mission-review="bk-altitude"] h4'));
    expect(by('[data-attempt-list] [role="status"]')).not.toBeNull();
    by<HTMLDetailsElement>('.cabt-mark-details').open = true;
    const draft = by<HTMLTextAreaElement>('[data-form="mark"] textarea');
    draft.value = 'Обсудить на уроке';
    draft.focus();
    rejectFirst(new Error('Нет связи'));
    await tick();
    expect(by('[data-attempt-list] [role="alert"]').textContent).toContain('Нет связи');
    expect(document.activeElement).toBe(draft);
    by('[data-act="retry-attempts"]').click();
    await tick();
    expect(by('[data-attempt-list] details[open] pre').textContent).toBe('<пример>');
    expect(by('[data-attempt-list]').textContent).toContain('Нет завершения');
    expect(by('[data-attempt-list]').querySelectorAll('.cabt-attempt')).toHaveLength(17);
    expect(by('[data-attempt-list] summary')).not.toBeNull();
    expect(by<HTMLTextAreaElement>('[data-form="mark"] textarea').value).toBe('Обсудить на уроке');
    expect(by<HTMLDetailsElement>('.cabt-mark-details').open).toBe(true);
    expect(by<HTMLDetailsElement>('[data-student-settings]').open).toBe(false);
    by('[data-act="student-back"]').click();
    expect(document.activeElement).toBe(by('[data-act="open-student"][data-group][data-mission="bk-altitude"]'));
});

test('из трудных миссий открывается выбранная проверка, а возврат сохраняет класс и раскрытый разбор', async () => {
    await open('teacher', { ...ov, students: [needsHelp] });
    mockStudent(needsHelp);
    const stats = jest.spyOn(teacherApi, 'attempts').mockResolvedValue([{ track: 'blocks', questId: 'bk-altitude', attempts: 3,
        solved: 0, partial: 0, failures: 3, students: 1, studentsSolved: 0, avgAttemptsToSolve: null, avgFailsToSolve: null, topIssues: [] }]);
    const details = jest.spyOn(teacherApi, 'failures').mockRejectedValueOnce(new Error('Нет сети')).mockResolvedValueOnce({
        stuck: [{ userId: 'boris', name: 'Борис', ...needsHelp.stuck }], failures: []
    });
    jest.spyOn(teacherApi, 'studentAttempts').mockResolvedValue([]);
    change('[data-filter="classId"]', classId);
    by('[data-view="stuck"]').click();
    await tick();
    by('[data-act="stuck-track"][data-track="blocks"]').click();
    await tick();
    by('[data-act="stuck-quest"]').click();
    await tick();
    expect(by('.cabt-detail [role="alert"]').textContent).toContain('Нет сети');
    by('.cabt-detail [data-act="stuck-quest"]').click();
    await tick();
    expect(details).toHaveBeenLastCalledWith('blocks', 'bk-altitude', classId);
    expect(stats).toHaveBeenLastCalledWith('blocks', classId);
    const source = '[data-act="open-student"][data-id="boris"][data-mission="bk-altitude"]';
    by(source).click();
    await tick();
    expect(by('[data-mission-review="bk-altitude"]')).not.toBeNull();
    expect(by('[data-attempt-list]').textContent).toContain('ещё не запускал');
    by('[data-act="student-back"]').click();
    expect(document.activeElement).toBe(by(source));
    expect(by<HTMLSelectElement>('[data-filter="classId"]').value).toBe(classId);
    expect(details).toHaveBeenCalledTimes(2);
});

test('устаревший ответ с кодом ученика не появляется после смены организации', async () => {
    await open('admin', { ...ov, students: [needsHelp] });
    mockStudent(needsHelp);
    let finish!: (rows: AttemptRecord[]) => void;
    jest.spyOn(teacherApi, 'studentAttempts').mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    by('[data-act="open-student"][data-mission="bk-altitude"]').click();
    await tick();
    jest.mocked(teacherApi.overview).mockResolvedValueOnce({ ...ov, students: [anna] });
    change('[data-act="admin-scope"]', 'school2');
    await tick();
    finish([failed]);
    await tick();
    expect(names()).toEqual(['Анна']);
    expect(by('[data-attempt-list]')).toBeNull();
    expect(by('.cabt-content').textContent).not.toContain(failed.code);
});

test('учитель фильтрует класс и состояние, ищет по логину, сбрасывает выбор и возвращает весь журнал', async () => {
    await open('teacher');
    expect(names()).toEqual(['Анна', 'Борис', 'Вера']);
    expect(by('[data-view="admin"]')).toBeNull();
    change('[data-filter="classId"]', classId);
    expect(by('[data-filter="status"] option[value="all"]').textContent).toContain('(2)');
    by('[data-act="toggle-row"]').click();
    change('[data-filter="status"]', 'stuck');
    expect(by('[data-act="bulk-move"]')).toBeNull();
    expect(names()).toEqual(['Борис']);
    change('[data-filter="search"]', 'boris', 'input');
    expect(names()).toEqual(['Борис']);
    change('[data-filter="search"]', 'anna', 'input');
    expect(names()).toEqual([]);
    expect(by('.cabt-blank').textContent).toContain('Ученики не найдены');
    by('[data-act="reset-filters"]').click();
    expect(names()).toEqual(['Анна', 'Борис', 'Вера']);
    expect(document.activeElement).toBe(by('[data-filter="search"]'));
    change('[data-card-sort]', 'name:true');
    expect(names()).toEqual(['Вера', 'Борис', 'Анна']);
});

test('пустой журнал позволяет открыть добавление учеников', async () => {
    await open('teacher', { ...ov, students: [] });
    expect(by('.cabt-blank').textContent).toContain('В журнале пока нет учеников');
    by('[data-act="add-open"]').click();
    expect(by('[data-form="bulk"]')).not.toBeNull();
});

test('выбор класса в отчёте определяет строки скачанного CSV и сохраняет фильтры журнала', async () => {
    await open('teacher');
    change('[data-filter="classId"]', classId);
    by('[data-act="report-open"]').click();
    expect(by<HTMLSelectElement>('[data-report-class]').value).toBe(classId);
    change('[data-report-class]', 'none');
    const files: Blob[] = [];
    jest.spyOn(URL, 'createObjectURL').mockImplementation(value => { files.push(value as Blob); return 'blob:report'; });
    jest.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    dom.window.HTMLAnchorElement.prototype.click = jest.fn();
    by('[data-act="csv-summary"]').click();
    const csv = await files[0].text();
    expect(csv).toContain('Вера');
    expect(csv).not.toContain('Борис');
    by('[data-act="modal-close"]').click();
    expect(names()).toEqual(['Анна', 'Борис']);
});

test('администратор находит школу по владельцу и доступу, открывает нужный журнал', async () => {
    await open('admin');
    by('[data-view="admin"]').click();
    await tick();
    change('[data-filter="org-search"]', 'кОнСтаН', 'input');
    expect(by('.cabo-org-list').textContent).toContain('Школа Юг');
    expect(by('.cabo-org-list').textContent).not.toContain('Школа Север');
    change('[data-filter="org-access"]', 'active');
    expect(by('.cabt-blank').textContent).toContain('Организации не найдены');
    by('[data-act="reset-org-filters"]').click();
    expect(by('[data-act="admin-delete"][data-id="school1"]')).toBeNull();
    expect(by('[data-act="admin-delete"][data-id="school2"]')).not.toBeNull();
    by('[data-act="admin-open"][data-id="school2"]').click();
    await tick();
    expect(getAdminOrg()).toBe('school2');
    expect(by('[data-view="class"]').getAttribute('aria-selected')).toBe('true');
});

test('администратор возвращается к найденной команде с теми же фильтрами, прокруткой и фокусом', async () => {
    await open('admin');
    const school = { ...orgs[1], name: 'Центр «Полёт» <Юг>' };
    jest.mocked(adminApi.orgs).mockResolvedValue([orgs[0], school]);
    jest.spyOn(orgApi, 'get').mockResolvedValue({
        org: { ...school, canManageTeam: true, ownerId: 'staff' }, teachers: [], invites: [],
        counts: { teachers: 0, students: 2 }
    });
    by('[data-view="admin"]').click();
    await tick();
    change('[data-filter="org-search"]', ' константин   полет ', 'input');
    change('[data-filter="org-access"]', 'blocked');
    expect(document.querySelectorAll('.cabo-org-row')).toHaveLength(1);
    expect(by('.cabo-org-blocked').textContent).toContain('учителей');
    by('.cabt-content').scrollTop = 70;
    by('[data-act="admin-team"]').click();
    await tick();
    expect(document.activeElement).toBe(by('#cabo-team-h'));
    expect(by('.cabo-scope [data-cab-picked]').textContent).toBe(school.name);
    by('[data-act="admin-directory-back"]').click();
    expect(document.activeElement).toBe(by('[data-act="admin-team"][data-id="school2"]'));
    expect(by('.cabt-content').scrollTop).toBe(70);
    expect(by<HTMLInputElement>('[data-filter="org-search"]').value).toBe(' константин   полет ');
    expect(by<HTMLSelectElement>('[data-filter="org-access"]').value).toBe('blocked');
});

test('учитель открывает журнал выбранного класса и видит рабочие ссылки перед историей', async () => {
    const active: OrgInvite = { id: 'active', token: 'join-code', kind: 'student', createdAt: 1,
        expiresAt: Date.UTC(2027, 0, 1), maxUses: 20, uses: 3, state: 'ok', createdBy: 'Преподаватель' };
    jest.spyOn(orgApi, 'get').mockResolvedValue({
        org: { ...orgs[0], canManageTeam: false, ownerId: 'other' }, teachers: [],
        invites: [{ ...active, id: 'past', state: 'revoked' }, active, { ...active, id: 'colleague', kind: 'teacher' }],
        counts: { teachers: 1, students: 3 }
    });
    await open('teacher');
    change('[data-filter="search"]', 'vera', 'input');
    by('[data-view="org"]').click();
    await tick();
    expect(by<HTMLInputElement>('.cabo-invite__link input').value).toBe('https://school.example/?join=join-code');
    expect(by('[data-act="invite-copy"]').dataset.id).toBe('active');
    expect(document.querySelectorAll('[data-act="invite-copy"]')).toHaveLength(1);
    expect(by<HTMLDetailsElement>('.cabo-invite-history').open).toBe(false);
    expect(by<HTMLDetailsElement>('.cabo-invite-create').open).toBe(false);
    expect(by('[data-form="invite-create"][data-kind="teacher"]')).toBeNull();
    expect(by('[data-form="org-rename"]')).toBeNull();
    change('[data-org-class]', classId);
    by('[data-act="org-class"][data-destination="matrix"]').click();
    expect(by('[data-view="matrix"]').getAttribute('aria-selected')).toBe('true');
    expect(by<HTMLSelectElement>('[data-filter="classId"]').value).toBe(classId);
    expect(by<HTMLInputElement>('[data-filter="search"]').value).toBe('');
});

test('владелец создаёт ссылку с настройками и сразу переходит к её копированию', async () => {
    jest.spyOn(orgApi, 'get').mockResolvedValue({
        org: { ...orgs[0], canManageTeam: true, ownerId: 'me' }, teachers: [], invites: [],
        counts: { teachers: 1, students: 3 }
    });
    const invite: OrgInvite = { id: 'new', token: 'new-code', kind: 'teacher', createdAt: 1,
        expiresAt: Date.UTC(2027, 0, 1), maxUses: 2, uses: 0, state: 'ok', createdBy: 'Преподаватель' };
    const create = jest.spyOn(orgApi, 'createInvite').mockResolvedValue(invite);
    await open('teacher');
    by('[data-view="org"]').click();
    await tick();
    const form = '[data-form="invite-create"][data-kind="teacher"]';
    by<HTMLDetailsElement>('.cabo-colleague-invites .cabo-invite-create').open = true;
    change(`${form} [name="days"]`, '7');
    change(`${form} [name="maxUses"]`, '2', 'input');
    by(`${form} button[type="submit"]`).click();
    await tick();
    expect(create).toHaveBeenCalledWith('teacher', { days: 7, maxUses: 2 });
    expect(document.activeElement).toBe(by('[data-act="invite-copy"][data-id="new"]'));
});

test('выбранная организация, общий журнал и место создания аккаунтов согласованы с областью сервера', async () => {
    const home = { id: 'school2', name: 'Школа Юг', isOwner: false };
    await open('admin', { ...ov, classes: [
        { id: 'south', name: 'Южный класс', orgId: home.id, createdAt: 0 },
        { id: 'north', name: 'Северный класс', orgId: 'school1', createdAt: 0 }
    ] }, home);
    expect(by<HTMLSelectElement>('[data-act="admin-scope"]').value).toBe(home.id);
    expect(by('.cabo-scope-name').textContent).toBe(home.name);
    by('[data-view="admin"]').click();
    await tick();
    change('[data-act="admin-scope"]', '*');
    await tick();
    expect(by('.cabo-scope [data-cab-picked]').textContent).toBe('Все организации');
    expect(by('.cabo-scope-name').textContent).toBe('Все организации');
    expect(by('[data-filter="classId"] option[value="north"]')).not.toBeNull();
    by('[data-act="add-open"]').click();
    expect(by('.cab-modal .cab-hint').textContent).toContain(home.name);
    expect(by('.cab-modal option[value="north"]')).toBeNull();
    expect(by('.cab-modal option[value="south"]')).not.toBeNull();
    by('[data-act="add-mode"][data-mode="one"]').click();
    expect(by('.cab-modal option[value="north"]')).toBeNull();
    by('[data-act="modal-close"]').click();
    by('[data-act="classes-open"]').click();
    expect(by('[data-form="class-add"] .cab-hint').textContent).toContain(home.name);
    by('[data-act="modal-close"]').click();
    by('[data-act="admin-directory-back"]').click();
    expect(document.activeElement).toBe(by('[data-act="admin-scope"]'));
});

test('возврат в справочник до получения журнала сохраняет место после позднего ответа', async () => {
    await open('admin');
    by('[data-view="admin"]').click();
    await tick();
    let resolve!: (rows: Overview) => void;
    jest.mocked(teacherApi.overview).mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    by('[data-act="admin-open"][data-id="school2"]').click();
    by('[data-act="admin-directory-back"]').click();
    expect(document.activeElement).toBe(by('[data-act="admin-open"][data-id="school2"]'));
    resolve(ov);
    await tick();
    expect(document.activeElement).toBe(by('[data-act="admin-open"][data-id="school2"]'));
});

test('название основной организации показывается один раз, а Escape закрывает только меню управления', async () => {
    await open('admin');
    jest.mocked(adminApi.orgs).mockResolvedValue([
        { ...orgs[0], name: 'Основная', teachers: 3, students: 18 },
        { ...orgs[1], lastActiveAt: Date.UTC(2026, 10, 28) }
    ]);
    by('[data-view="admin"]').click();
    await tick();
    const [main, second] = document.querySelectorAll('.cabo-org-row');
    expect(main.querySelector('h4')?.textContent).toBe('Основная');
    expect(main.querySelector('.cabo-org-kind, details')).toBeNull();
    expect(main.textContent).toContain('3 учителя');
    expect(main.textContent).toContain('18 учеников');
    expect(main.querySelector('.cabo-org-recent')?.textContent).toBe('Активности пока нет');
    expect(second.querySelector('time')?.dateTime).toBe('2026-11-28T00:00:00.000Z');
    const menu = second.querySelector('details')!;
    menu.open = true;
    menu.querySelector('button')!.focus();
    document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(menu.open).toBe(false);
    expect(document.activeElement).toBe(menu.querySelector('summary'));
    expect(by('.cabo-org-list')).not.toBeNull();
});

test('быстрая смена школы не возвращает устаревший журнал и действия над выбранными учениками', async () => {
    await open('admin');
    by('[data-act="toggle-row"]').click();
    let first!: (data: Overview) => void;
    jest.mocked(teacherApi.overview).mockImplementationOnce(() => new Promise(resolve => { first = resolve; }))
        .mockResolvedValueOnce({ ...ov, students: [vera] });
    change('[data-act="admin-scope"]', 'school1');
    change('[data-act="admin-scope"]', 'school2');
    await tick();
    first({ ...ov, students: [anna] });
    await tick();
    expect(names()).toEqual(['Вера']);
    expect(by('[data-act="bulk-move"]')).toBeNull();
});

test('после сбоя раздел организации предлагает загрузить данные вновь', async () => {
    await open('teacher');
    jest.spyOn(orgApi, 'get').mockRejectedValueOnce(new Error('Нет связи')).mockResolvedValueOnce({
        org: { id: 'school1', name: 'Школа Север', createdAt: 0, ownerId: 'me', isMain: true, blocked: false, canManageTeam: false },
        teachers: [], invites: [], counts: { students: 1, teachers: 1 }
    });
    by('[data-view="org"]').click();
    await tick();
    expect(by('.cabt-content').textContent).toContain('Нет связи');
    expect(by('.cabt-content .cab-spinner')).toBeNull();
    by('[data-act="retry-section"]').click();
    await tick();
    expect(by('.cabt-pagehead').textContent).toBe('Школа Север');
    expect(by('[data-act="retry-section"]')).toBeNull();
});
