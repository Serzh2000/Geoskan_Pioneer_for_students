import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
// @ts-expect-error The project uses jsdom in its browser-facing tests without @types/jsdom.
import { JSDOM } from 'jsdom';
import { adminApi, getAdminOrg, login, logout, orgApi, setAdminOrg, teacherApi, type AdminOrg, type Overview, type OverviewStudent } from '../public/modules/learning/account.js';
import { closeTeacherPanel, openTeacherPanel } from '../public/modules/learning/teacher-panel.js';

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

async function open(role: 'teacher' | 'admin', overview: Overview = ov) {
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ user: { id: 'me', role, fullName: 'Преподаватель', login: 'me' } }));
    jest.spyOn(adminApi, 'orgs').mockResolvedValue(orgs);
    jest.spyOn(teacherApi, 'overview').mockResolvedValue(overview);
    await login('me', 'password');
    await openTeacherPanel();
}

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
