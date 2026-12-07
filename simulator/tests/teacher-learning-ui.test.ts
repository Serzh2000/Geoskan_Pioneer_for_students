import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
// @ts-expect-error jsdom is used by the project's DOM tests without @types/jsdom.
import { JSDOM } from 'jsdom';
import { login, logout, type AccountUser, type CabinetData } from '../public/modules/learning/account.js';
import { initAccountUi } from '../public/modules/learning/account-ui.js';
import { closeStudentCabinet, openStudentCabinet } from '../public/modules/learning/student-cabinet.js';

/** «Моё обучение»: кабинет учителя и администратора, которые проходят миссии под своим аккаунтом. */
const globals = ['document', 'window', 'HTMLElement', 'HTMLInputElement', 'FormData', 'Event'];
let originals: Map<string, PropertyDescriptor | undefined>;
let dom: InstanceType<typeof JSDOM>;

const by = <T extends HTMLElement = HTMLElement>(selector: string): T => document.querySelector<T>(selector)!;
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const submit = (selector: string) => by(selector).dispatchEvent(new dom.window.SubmitEvent('submit', { bubbles: true, cancelable: true }));

beforeEach(() => {
    originals = new Map(globals.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    dom = new JSDOM('<!doctype html><div id="account-panel"><div id="account-host"></div></div>', { url: 'https://simulator.example' });
    for (const name of globals) Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
});

afterEach(() => {
    closeStudentCabinet();
    jest.restoreAllMocks();
    dom.window.close();
    originals.forEach((descriptor, name) => {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
    });
});

const mentor: AccountUser = { id: 'mentor', role: 'teacher', fullName: 'Пётр Петров', login: 'petrov', org: { id: 'org', name: 'Школа 1', isOwner: false } };
const now = Date.now();
const teacherCabinet: CabinetData = {
    user: mentor, classGroup: null,
    progress: { blocks: { 'bk-takeoff-land': { at: now - 86_400_000, by: 'student' } }, lua: {}, python: {}, sdk2: {}, bricks: {} },
    activity: { days: {}, today: '2026-11-29', current: 1, best: 1 },
    stats: { attempts: 2, solvedChecks: 1, firstTrySolved: 1, lastAttemptAt: now },
    recent: [{ at: now, track: 'blocks', questId: 'bk-takeoff-land', solved: true, titles: [], name: mentor.fullName }]
};

test('учитель открывает «Моё обучение» из панели аккаунта: свои миссии, история и достижения без чужих комментариев', async () => {
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (path) => Response.json(String(path).startsWith('/api/me/cabinet') ? teacherCabinet : { user: mentor }));
    await login('petrov', 'password');
    const openQuest = jest.fn();
    initAccountUi(by('#account-host'), { openTeacher: jest.fn(), openCabinet: () => { void openStudentCabinet({ openQuest }); }, learnAsGuest: jest.fn() });
    expect(by('[data-account="teacher"]').textContent).toBe('Кабинет учителя');
    by('[data-account="cabinet"]').click();
    await tick();
    expect(by('#cab-title').textContent).toBe('Моё обучение');
    expect(by('.cab-frame-head').textContent).toContain('Пётр Петров');
    expect(by('#cab-main').textContent).not.toContain('Комментарии учителя');
    by('[data-cab-entry]').click();
    expect(by('#cab-main').textContent).toContain('Проверка от');
    expect(by('#cab-main').textContent).not.toContain('Комментарий учителя');
    by('[data-cab-tab="overview"]').click();
    for (const tab of ['awards', 'profile']) by(`[data-cab-tab="${tab}"]`).click();
    expect(by('#cab-main').textContent).toContain('Данные аккаунта');
    expect(by('#cab-main').textContent).not.toContain('журнале учителя');
    expect(by('[data-cab-logout]')).not.toBeNull();
    by('[data-cab-tab="overview"]').click();
    by('[data-cab-open]').click();
    expect(openQuest).toHaveBeenCalledWith('blocks', 'bk-altitude');
    expect(by('.cab-overlay')).toBeNull();
    await logout();
});

test('администратор видит обучение учителя его глазами: тот же кабинет, но только просмотр', async () => {
    const viewed = { ...mentor, viewAs: { teacherName: 'Администратор' } };
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (path) => Response.json(String(path).startsWith('/api/me/cabinet') ? { ...teacherCabinet, user: viewed } : { user: viewed }));
    await login('petrov', 'password');
    await openStudentCabinet({ openQuest: jest.fn() });
    expect(by('#cab-title').textContent).toBe('Моё обучение');
    expect(by('.cab-notice').textContent).toContain('Кабинет учителя · Пётр Петров · только просмотр');
    by('[data-cab-tab="profile"]').click();
    expect(by<HTMLInputElement>('[data-cab-name] input').disabled).toBe(true);
    expect(by('[data-cab-logout]')).toBeNull();
    await logout();
    expect(by('.cab-overlay')).toBeNull();
});

test('после истёкшего входа учитель входит снова и возвращается в «Моё обучение»', async () => {
    let cabinetRequests = 0;
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = String(input).split('?')[0];
        if (url === '/api/auth/login') return Response.json({ user: mentor });
        if (url === '/api/me/cabinet') return Response.json(++cabinetRequests === 1 ? { error: 'Сессия истекла' } : teacherCabinet, { status: cabinetRequests === 1 ? 401 : 200 });
        return Response.json({});
    });
    await login('petrov', 'old-pass');
    initAccountUi(by('#account-host'), { openTeacher: jest.fn(), openCabinet: jest.fn(), learnAsGuest: jest.fn() });
    await openStudentCabinet({ openQuest: jest.fn() });
    by('[data-cab-login]').click();
    by<HTMLInputElement>('[name="login"]').value = 'petrov';
    by<HTMLInputElement>('[name="password"]').value = 'new-pass';
    submit('.account-form');
    await tick();
    expect(by('#cab-title').textContent).toBe('Моё обучение');
    expect(by('#cab-main').textContent).toContain('Продолжить миссию');
});
