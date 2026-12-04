import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
// @ts-expect-error jsdom is used by the project's DOM tests without @types/jsdom.
import { JSDOM } from 'jsdom';
import { login, logout, teacherApi, type AccountUser, type CabinetData, type Overview, type OverviewStudent } from '../public/modules/learning/account.js';
import { initAccountUi } from '../public/modules/learning/account-ui.js';
import { closeStudentCabinet, openStudentCabinet } from '../public/modules/learning/student-cabinet.js';
import { closeTeacherPanel, openTeacherPanel } from '../public/modules/learning/teacher-panel.js';

const globals = ['document', 'window', 'HTMLElement', 'HTMLInputElement', 'HTMLSelectElement', 'FormData', 'Event'];
let originals: Map<string, PropertyDescriptor | undefined>;
let dom: InstanceType<typeof JSDOM>;

const counts = { blocks: 0, lua: 0, python: 0, sdk2: 0, bricks: 0 };
const pupil: AccountUser = { id: 'first', role: 'student', fullName: 'Иванов Иван', login: 'ivanov' };
const studentRow: OverviewStudent = {
    ...pupil, classId: 'class-a', createdAt: 0, counts, lastActiveAt: null, note: '',
    done: { blocks: [], lua: [], python: [], sdk2: [], bricks: [] },
    attemptsTotal: 0, attempts7d: 0, lastAttemptAt: null, stuck: null
};
const roster: Overview = {
    classes: [{ id: 'class-a', name: '8А', createdAt: 0 }, { id: 'class-b', name: '8Б', createdAt: 0 }],
    students: [studentRow, { ...studentRow, id: 'second', fullName: 'Петрова Мария', login: 'petrova', classId: 'class-b' }],
    activity: {}, today: '2026-11-29'
};
const credentials = [{ id: pupil.id, fullName: pupil.fullName, login: pupil.login, password: 'new-pass' }];
const studentCabinet: CabinetData = {
    user: pupil, classGroup: null,
    progress: { blocks: {}, lua: {}, python: {}, sdk2: {}, bricks: {} },
    activity: { days: {}, today: '2026-11-29', current: 0, best: 0 },
    stats: { attempts: 0, solvedChecks: 0, firstTrySolved: 0, lastAttemptAt: null },
    recent: []
};

const by = <T extends HTMLElement = HTMLElement>(selector: string): T => document.querySelector<T>(selector)!;
const action = (name: string) => by<HTMLButtonElement>(`[data-act="${name}"]`);
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const change = (selector: string, value: string) => {
    const field = by<HTMLSelectElement>(selector);
    field.value = value;
    field.dispatchEvent(new Event('change', { bubbles: true }));
};
const submit = (selector: string) => by(selector).dispatchEvent(new dom.window.SubmitEvent('submit', { bubbles: true, cancelable: true }));

beforeEach(() => {
    originals = new Map(globals.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    dom = new JSDOM('<!doctype html><div id="account-panel"><div id="account-host"></div></div>', { url: 'https://simulator.example' });
    for (const name of globals) Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
    dom.window.confirm = jest.fn(() => true);
    dom.window.HTMLElement.prototype.scrollIntoView = jest.fn();
});

afterEach(() => {
    closeTeacherPanel();
    closeStudentCabinet();
    jest.restoreAllMocks();
    dom.window.close();
    originals.forEach((descriptor, name) => {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
    });
});

test('стрелки переключают разделы учителя, а закрытие отчёта возвращает клавиатуру к кнопке отчёта', async () => {
    jest.spyOn(teacherApi, 'overview').mockResolvedValue(roster);
    await openTeacherPanel();
    const selected = () => by<HTMLButtonElement>('[data-cab-target][aria-selected="true"]');
    selected().dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(selected().dataset.view).toBe('matrix');
    expect(document.activeElement).toBe(selected());
    expect(by('[data-cab-section]').getAttribute('aria-label')).toBe('Раздел кабинета');
    expect(by('#cabt-content').getAttribute('aria-labelledby')).toBe(selected().id);

    action('report-open').focus();
    action('report-open').click();
    expect(document.activeElement).toBe(action('csv-summary'));
    document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.querySelector('.cab-modal')).toBeNull();
    expect(document.activeElement).toBe(action('report-open'));
});

test('в мобильном меню открывается управление классами и сохраняется выбранный раздел', async () => {
    Object.defineProperty(dom.window, 'matchMedia', { value: () => ({ matches: true }) });
    jest.spyOn(teacherApi, 'overview').mockResolvedValue(roster);
    await openTeacherPanel();
    change('[data-cab-section]', 'matrix');
    expect(by('#cabt-content').dataset.cabCurrent).toBe('matrix');
    by('[data-cab-section]').focus();
    change('[data-cab-section]', '@classes-open');
    expect(document.activeElement).toBe(by('[data-form="class-add"] input'));
    action('modal-close').click();
    expect(by<HTMLSelectElement>('[data-cab-section]').value).toBe('matrix');
    expect(document.activeElement).toBe(by('[data-cab-section]'));
});

test('администратор открывает кабинет учителя и возвращается с теми же правами', async () => {
    const admin = { id: 'admin', login: 'admin', fullName: 'Администратор', role: 'admin' };
    const teacher = { id: 'teacher', login: 'teacher', fullName: 'Ирина Иванова', role: 'teacher', viewAs: { teacherName: admin.fullName } };
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (path) => {
        switch (String(path).split('?')[0]) {
            case '/api/auth/login':
            case '/api/auth/view-exit': return Response.json({ user: admin });
            case '/api/admin/teachers/teacher/view': return Response.json({ user: teacher });
            case '/api/admin/orgs': return Response.json({ orgs: [] });
            case '/api/org': return Response.json({ org: { name: 'Школа Б' }, teachers: [teacher], invites: [], counts: { students: 1, teachers: 1 } });
            case '/api/teacher/overview': return Response.json(roster);
            default: return Response.json({});
        }
    });
    await login('admin', 'password');
    await openTeacherPanel();
    expect(by<HTMLButtonElement>('[data-inbox-open]').disabled).toBe(false);
    by('[data-view="org"]').click();
    await tick();
    action('view-teacher').click();
    await tick();
    expect(by('#cabt-title').textContent).toBe('Кабинет учителя');
    expect(by('.cabt-content').textContent).toContain('Ирина Иванова · только просмотр');
    expect(action('add-open').disabled).toBe(true);
    expect(by<HTMLButtonElement>('[data-inbox-open]').disabled).toBe(true);
    expect(by('[data-view="admin"]')).toBeNull();
    by('[data-view="matrix"]').click();
    expect(by('[data-view="matrix"]').getAttribute('aria-selected')).toBe('true');
    action('exit-view').click();
    await tick();
    expect(by('#cabt-title').textContent).toBe('Кабинет администратора');
    expect(action('add-open').disabled).toBe(false);
    await logout();
});

test('при просмотре ученика доступны все разделы, а переписка и изменение профиля закрыты', async () => {
    const viewed = { ...pupil, viewAs: { teacherName: 'Учитель' } };
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (path) => Response.json(
        String(path).startsWith('/api/me/cabinet') ? studentCabinet : { user: viewed }
    ));
    await login(pupil.login, 'password');
    await openStudentCabinet({ openQuest: jest.fn() });
    expect(by('[data-cab-exit-view]')).not.toBeNull();
    expect(by<HTMLButtonElement>('[data-inbox-open]').disabled).toBe(true);
    for (const tab of ['missions', 'awards', 'profile']) {
        by(`[data-cab-tab="${tab}"]`).click();
        expect(by(`[data-cab-tab="${tab}"]`).getAttribute('aria-selected')).toBe('true');
    }
    expect(by<HTMLInputElement>('[data-cab-name] input').disabled).toBe(true);
    expect(by<HTMLButtonElement>('[data-cab-password] button').disabled).toBe(true);
    expect(by('[data-cab-logout]')).toBeNull();
    await logout();
    expect(by('.cab-overlay')).toBeNull();
});

test('при смене класса выбор сбрасывается, «Без класса» нужно выбрать явно', async () => {
    jest.spyOn(teacherApi, 'overview').mockResolvedValue(roster);
    const move = jest.spyOn(teacherApi, 'moveStudents').mockResolvedValue({ moved: 1 });
    await openTeacherPanel();
    change('[data-filter="classId"]', 'class-a');
    by<HTMLInputElement>('[data-act="toggle-row"]').click();
    expect(action('bulk-move').disabled).toBe(true);
    action('bulk-move').click();
    expect(move).not.toHaveBeenCalled();
    change('[data-bulk-class]', 'class-b');
    expect(action('bulk-move').disabled).toBe(false);

    change('[data-filter="classId"]', 'class-b');
    expect(action('bulk-move')).toBeNull();
    by<HTMLInputElement>('[data-act="toggle-row"]').click();
    expect(action('bulk-move').disabled).toBe(true);
    change('[data-bulk-class]', 'none');
    action('bulk-move').click();
    await tick();
    expect(move).toHaveBeenCalledTimes(1);
    expect(move).toHaveBeenCalledWith(['second'], null);
});

test.each(['bulk', 'one', 'reset'] as const)('пароли после операции %s видны до обновления списка и после его сбоя', async (operation) => {
    let rejectRefresh!: (reason: Error) => void;
    jest.spyOn(teacherApi, 'overview').mockResolvedValueOnce(roster).mockImplementationOnce(() => {
        expect(document.querySelector('.cab-modal')?.textContent).toContain('new-pass');
        return new Promise((_, reject) => { rejectRefresh = reject; });
    });
    jest.spyOn(teacherApi, 'bulkCreate').mockResolvedValue({ created: credentials, skipped: [] });
    jest.spyOn(teacherApi, 'create').mockResolvedValue({ ...studentRow, progress: studentCabinet.progress });
    jest.spyOn(teacherApi, 'resetPasswords').mockResolvedValue(credentials);
    await openTeacherPanel();
    if (operation === 'reset') {
        by<HTMLInputElement>('[data-act="toggle-row"]').click();
        action('bulk-reset').click();
    } else {
        action('add-open').click();
        if (operation === 'one') {
            by('[data-mode="one"]').click();
            by<HTMLInputElement>('[name="password"]').value = 'new-pass';
        } else {
            by<HTMLTextAreaElement>('[name="names"]').value = pupil.fullName;
        }
        submit(`[data-form="${operation}"]`);
    }
    await tick();
    expect(by('.cab-modal').textContent).toContain('ivanov');
    expect(action('csv-credentials').disabled).toBe(false);
    expect(action('print-credentials').disabled).toBe(false);

    rejectRefresh(new Error('Нет связи'));
    await tick();
    expect(by('.cab-modal').textContent).toContain('new-pass');
    expect(by('[data-credentials-status]').textContent).toContain('Не удалось обновить список учеников');
});

test('после ошибки первой загрузки учитель может загрузить класс ещё раз', async () => {
    const overview = jest.spyOn(teacherApi, 'overview').mockRejectedValueOnce(new Error('Нет связи')).mockResolvedValueOnce(roster);
    await openTeacherPanel();
    expect(document.body.textContent).toContain('Нет связи');
    expect(document.body.textContent).not.toContain('Загружаем класс…');
    expect(action('retry-class').textContent).toBe('Загрузить класс ещё раз');
    action('retry-class').click();
    await tick();
    expect(overview).toHaveBeenCalledTimes(2);
    change('[data-filter="classId"]', '');
    expect(document.body.textContent).toContain('Иванов Иван');
    expect(action('retry-class')).toBeNull();
});

test('поиск виден в таблице, а оба CSV включают весь выбранный класс', async () => {
    jest.spyOn(teacherApi, 'overview').mockResolvedValue({
        ...roster,
        students: [...roster.students, { ...studentRow, id: 'third', fullName: 'Сидоров Павел', login: 'sidorov' }]
    });
    const files: Blob[] = [];
    jest.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
        if (blob instanceof Blob) files.push(blob);
        return 'blob:report';
    });
    jest.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    dom.window.HTMLAnchorElement.prototype.click = jest.fn();
    await openTeacherPanel();
    change('[data-filter="classId"]', 'class-a');
    const search = by<HTMLInputElement>('[data-filter="search"]');
    search.value = 'Иванов';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    by('[data-view="matrix"]').click();
    expect(by<HTMLInputElement>('[data-filter="search"]').value).toBe('Иванов');
    expect(by('.cabt-count').textContent).toBe('Строк: 1 из 2');

    action('report-open').click();
    action('csv-summary').click();
    action('csv-matrix').click();
    expect(files).toHaveLength(2);
    for (const file of files) {
        const csv = await file.text();
        expect(csv).toContain('Иванов Иван');
        expect(csv).toContain('Сидоров Павел');
        expect(csv).not.toContain('Петрова Мария');
    }
    action('modal-close').click();
    action('reset-search').click();
    expect(by('.cabt-count').textContent).toBe('Строк: 2 из 2');
});

test('при истёкшем входе ученик может войти снова и сразу вернуться в кабинет', async () => {
    let cabinetRequests = 0;
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = String(input).split('?')[0];
        if (url === '/api/auth/login') return Response.json({ user: pupil });
        if (url === '/api/me/cabinet') {
            if (++cabinetRequests === 1) return Response.json({ error: 'Сессия истекла' }, { status: 401 });
            return Response.json(studentCabinet);
        }
        return Response.json({});
    });
    await login('ivanov', 'old-pass');
    initAccountUi(by('#account-host'), { openTeacher: jest.fn(), openCabinet: jest.fn(), learnAsGuest: jest.fn() });
    await openStudentCabinet({ openQuest: jest.fn() });
    expect(by('[data-cab-retry]')).toBeNull();
    expect(by('[data-cab-login]').textContent).toBe('Войти снова');
    by('[data-cab-login]').click();
    expect(by('.cab-overlay')).toBeNull();
    by<HTMLInputElement>('[name="login"]').value = 'ivanov';
    by<HTMLInputElement>('[name="password"]').value = 'new-pass';
    submit('.account-form');
    await tick();

    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/auth/login')).toHaveLength(2);
    expect(by('.cab-overlay').textContent).toContain('Начать первую миссию');
    expect(by('.cab-next__stats')).toBeNull();
    expect(by('.cab-rank')).toBeNull();
    expect(by('#cab-act-h')).toBeNull();
});
