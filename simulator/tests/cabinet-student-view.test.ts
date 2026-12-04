import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
// @ts-expect-error jsdom is used by the project's DOM tests without @types/jsdom.
import { JSDOM } from 'jsdom';
import { ACCOUNT_TRACKS, cabinetApi, login, logout, type AccountTrack, type AttemptRecord, type CabinetData } from '../public/modules/learning/account.js';
import { closeStudentCabinet, openStudentCabinet } from '../public/modules/learning/student-cabinet.js';
import { buildTrackQuests } from '../public/modules/learning/tracks.js';

const trackKey = 'pioneer:learning:track:v1';
const user = { id: 'pupil', role: 'student' as const, login: 'vera', fullName: 'Вера Орлова' };
const cabinet = (): CabinetData => ({
    user, classGroup: { id: 'a', name: '9А', createdAt: 0 },
    progress: { blocks: {}, lua: {}, python: {}, sdk2: {}, bricks: {} },
    activity: { days: { '2026-12-03': 2 }, today: '2026-12-04', current: 1, best: 1 },
    stats: { attempts: 1, solvedChecks: 0, firstTrySolved: 0, lastAttemptAt: 1 },
    recent: [{ track: 'python', questId: buildTrackQuests('python')[0].id, solved: false, titles: ['Проверьте программу'], at: 1 }]
});
const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const selectTrack = (track: AccountTrack) => {
    const field = $<HTMLSelectElement>('[data-cab-track]');
    field.value = track;
    field.dispatchEvent(new window.Event('change', { bubbles: true }));
};
const tab = (id: string) => $<HTMLButtonElement>(`[data-cab-tab="${id}"]`).click();
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const globals = ['window', 'document', 'HTMLElement', 'FormData'];
let originals: Map<string, PropertyDescriptor | undefined>;
let dom: InstanceType<typeof JSDOM>;

beforeEach(() => {
    originals = new Map(globals.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
    dom = new JSDOM('<!doctype html>', { url: 'https://simulator.example' });
    for (const key of globals) Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({}));
});

afterEach(async () => {
    closeStudentCabinet();
    await logout();
    jest.restoreAllMocks();
    dom.window.close();
    for (const [key, descriptor] of originals) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
    }
});

test('единственная кнопка запуска учитывает выбор курса, его прогресс и смену выбора', async () => {
    const cab = cabinet();
    const [first, second] = buildTrackQuests('lua');
    cab.progress.lua[first.id] = { by: 'teacher', at: 1, note: 'Можно идти дальше' };
    jest.spyOn(cabinetApi, 'get').mockResolvedValue(cab);
    window.localStorage.setItem(trackKey, 'lua');
    const openQuest = jest.fn();
    await openStudentCabinet({ openQuest });
    expect(document.querySelectorAll('[data-cab-open]')).toHaveLength(1);
    expect($<HTMLButtonElement>('[data-cab-open]').dataset.cabOpen).toBe('lua:' + second.id);
    expect(document.querySelectorAll('.student-tracks progress')).toHaveLength(ACCOUNT_TRACKS.length);
    expect($<HTMLProgressElement>('progress[aria-label="Lua"]').value).toBe(1);
    expect($('.student-notes').textContent).toContain('Можно идти дальше');
    expect($('.student-checks').textContent).toContain('Проверьте программу');
    selectTrack('bricks');
    expect(window.localStorage.getItem(trackKey)).toBe('bricks');
    tab('missions');
    expect($<HTMLSelectElement>('[data-cab-track]').value).toBe('bricks');
    selectTrack('sdk2');
    tab('overview');
    $<HTMLButtonElement>('[data-cab-open]').click();
    expect(openQuest).toHaveBeenCalledWith('sdk2', buildTrackQuests('sdk2')[0].id);
});

test('завершённый выбранный курс остаётся виден, другой можно начать со страницы обзора', async () => {
    const cab = cabinet();
    for (const quest of buildTrackQuests('blocks')) cab.progress.blocks[quest.id] = { by: 'student', at: 1 };
    jest.spyOn(cabinetApi, 'get').mockResolvedValue(cab);
    window.localStorage.setItem(trackKey, 'blocks');
    await openStudentCabinet({ openQuest: jest.fn() });
    expect(document.querySelector('[data-cab-open]')).toBeNull();
    expect($('.student-next h2').textContent).toBe('Курс пройден');
    selectTrack('lua');
    expect($<HTMLButtonElement>('[data-cab-open]').dataset.cabOpen).toBe('lua:' + buildTrackQuests('lua')[0].id);
    for (const track of ACCOUNT_TRACKS) {
        for (const quest of buildTrackQuests(track)) cab.progress[track][quest.id] = { by: 'student', at: 1 };
    }
    await openStudentCabinet({ openQuest: jest.fn() });
    expect($('.student-next h2').textContent).toBe('Все миссии пройдены');
    expect(document.querySelector('[data-cab-open]')).toBeNull();
});

test('поздний ответ проверки не подменяет историю другой миссии и её права на запуск', async () => {
    const cab = cabinet();
    jest.spyOn(cabinetApi, 'get').mockResolvedValue(cab);
    const [first, second] = buildTrackQuests('python');
    let finishFirst!: (data: AttemptRecord[]) => void;
    const attempts = jest.spyOn(cabinetApi, 'attempts')
        .mockImplementationOnce(() => new Promise((resolve) => { finishFirst = resolve; }))
        .mockResolvedValueOnce([{ ...cab.recent[0], questId: second.id, code: 'second()' }]);
    await openStudentCabinet({ openQuest: jest.fn() });
    tab('missions');
    expect($<HTMLSelectElement>('[data-cab-track]').value).toBe('python');
    $<HTMLButtonElement>('[data-cab-group]').click();
    $<HTMLButtonElement>(`[data-cab-mission="${first.id}"]`).click();
    expect(document.querySelector('[data-cab-open]')).not.toBeNull();
    $<HTMLButtonElement>(`[data-cab-mission="${second.id}"]`).click();
    expect(document.querySelector('[data-cab-open]')).toBeNull();
    await tick();
    finishFirst([{ ...cab.recent[0], code: 'first()' }]);
    await tick();
    expect(attempts).toHaveBeenCalledTimes(2);
    expect($('[data-cab-history] pre').textContent).toBe('second()');
    $<HTMLButtonElement>('[data-cab-group-back]').click();
    expect(document.activeElement?.hasAttribute('data-cab-group')).toBe(true);
});

test('просмотр учителем показывает курс ученика и сохраняет локальные настройки учителя', async () => {
    const viewed = { ...user, viewAs: { teacherName: 'Учитель' } };
    jest.mocked(globalThis.fetch).mockImplementation(async () => Response.json({ user: viewed }));
    await login(user.login, 'password');
    const cab = cabinet();
    cab.progress.python[cab.recent[0].questId] = { by: 'student', at: 1 };
    jest.spyOn(cabinetApi, 'get').mockResolvedValue(cab);
    window.localStorage.setItem(trackKey, 'bricks');
    await openStudentCabinet({ openQuest: jest.fn() });
    expect($<HTMLSelectElement>('[data-cab-track]').value).toBe('python');
    selectTrack('sdk2');
    tab('awards');
    expect(window.localStorage.getItem(trackKey)).toBe('bricks');
    expect(window.localStorage.getItem('pioneer:learning:awards-seen:v1:pupil')).toBeNull();
    expect($('.student-rank').textContent).toContain('опыта');
    expect($('.student-awards').textContent).toContain('Полученные награды');
    tab('profile');
    expect($<HTMLInputElement>('[name="fullName"]').disabled).toBe(true);
    expect($('.student-account').textContent).toContain('9А');
});

test('полученные награды помечаются просмотренными без потери ранее открытых званий', async () => {
    const cab = cabinet();
    cab.progress.lua[buildTrackQuests('lua')[0].id] = { at: 1, by: 'student' };
    jest.spyOn(cabinetApi, 'get').mockResolvedValue(cab);
    const key = 'pioneer:learning:awards-seen:v1:pupil';
    window.localStorage.setItem(key, JSON.stringify(['rank-1']));
    await openStudentCabinet({ openQuest: jest.fn() });
    tab('awards');
    expect($('.student-awards').textContent).toContain('Новая награда');
    expect(JSON.parse(window.localStorage.getItem(key)!)).toContain('rank-1');
    tab('overview');
    tab('awards');
    expect($('.student-awards').textContent).not.toContain('Новая награда');
    expect($('.student-awards').textContent).toContain('Первый полёт');
});

test('повторное открытие профиля не получает результат сохранения из предыдущего кабинета', async () => {
    const cab = cabinet();
    const other = { ...cabinet(), user: { ...user, id: 'other', fullName: 'Другой ученик' } };
    jest.spyOn(cabinetApi, 'get').mockResolvedValueOnce(cab).mockResolvedValueOnce(other);
    let saved!: (result: typeof user) => void;
    const rename = jest.spyOn(cabinetApi, 'rename').mockImplementation(() => new Promise(resolve => { saved = resolve; }));
    await openStudentCabinet({ openQuest: jest.fn() });
    tab('profile');
    $<HTMLInputElement>('[name="fullName"]').value = 'Вера Сергеева';
    $('[data-cab-name]').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    expect(rename).toHaveBeenCalledWith('Вера Сергеева');
    await openStudentCabinet({ openQuest: jest.fn() });
    tab('profile');
    saved({ ...user, fullName: 'Вера Сергеева' });
    await tick();
    expect($<HTMLInputElement>('[name="fullName"]').value).toBe('Другой ученик');
    expect(document.body.textContent).not.toContain('Имя сохранено');
});

test('строка проверки открывает её код, замечания и нужную главу, затем возвращает фокус и выбранный курс', async () => {
    const cab = cabinet();
    const quest = buildTrackQuests('lua')[2];
    const a = { at: 7000, track: 'lua' as const, questId: quest.id, titles: ['Первое замечание', 'Второе замечание'], solved: false };
    const b = { ...a, titles: ['Ещё одна проверка'] };
    cab.recent = [b, a];
    jest.spyOn(cabinetApi, 'get').mockResolvedValue(cab);
    const attempts = jest.spyOn(cabinetApi, 'attempts').mockResolvedValue([{ ...b, code: 'другой код' }, { ...a, code: 'print("<выбрано>")' }]);
    window.localStorage.setItem(trackKey, 'bricks');
    await openStudentCabinet({ openQuest: jest.fn() });
    $('#cab-main').scrollTop = 120;
    $('[data-cab-entry="recent-1"]').click();
    await tick();
    expect(attempts).toHaveBeenCalledWith('lua', quest.id);
    expect(document.activeElement?.hasAttribute('data-cab-record-title')).toBe(true);
    expect($('.student-record').textContent).toContain(quest.groupLabel);
    expect($('.student-feedback').textContent).toContain('Второе замечание');
    expect($('[data-cab-history] pre').textContent).toBe('print("<выбрано>")');
    const copy = jest.fn(async (_text: string) => undefined);
    Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: copy } });
    $('[data-cab-copy]').click();
    await tick();
    expect(copy).toHaveBeenCalledWith('print("<выбрано>")');
    expect($('[data-cab-copy]').textContent).toContain('Скопировано');
    expect(document.querySelector('[data-cab-open]')).toBeNull();
    $('[data-cab-entry-back]').click();
    expect($('#cab-main').scrollTop).toBe(120);
    expect(document.activeElement?.getAttribute('data-cab-entry')).toBe('recent-1');
    expect($<HTMLSelectElement>('[data-cab-track]').value).toBe('bricks');
    $('[data-cab-entry="recent-0"]').click();
    await tick();
    expect($('[data-cab-history] pre').textContent).toBe('другой код');
    copy.mockRejectedValueOnce(new Error('Нет разрешения'));
    $('[data-cab-copy]').click();
    await tick();
    expect($('[data-cab-copy]').textContent).toContain('Выделите код вручную');
    $('[data-cab-record-chapter]').click();
    expect($('.student-heading h2').textContent).toBe(quest.groupLabel);
    expect(document.activeElement?.getAttribute('data-cab-mission')).toBe(quest.id);
    $('[data-cab-entry-back]').click();
    expect(document.activeElement?.getAttribute('data-cab-entry')).toBe('recent-0');
    expect($<HTMLSelectElement>('[data-cab-track]').value).toBe('bricks');
});

test('сохранённый комментарий к удалённой миссии читается даже при сбое истории и пустом повторном ответе', async () => {
    const cab = cabinet();
    cab.progress.python['old-v1'] = { by: 'teacher', at: 3, note: 'Обратите внимание на условие.' };
    jest.spyOn(cabinetApi, 'get').mockResolvedValue(cab);
    const attempts = jest.spyOn(cabinetApi, 'attempts').mockRejectedValueOnce(new Error('Нет связи')).mockResolvedValue([]);
    await openStudentCabinet({ openQuest: jest.fn() });
    $('[data-cab-entry="note-0"]').click();
    await tick();
    expect($('.student-record__note').textContent).toBe('Обратите внимание на условие.');
    expect($('.student-record').textContent).toContain('прежней версии');
    expect(document.querySelector('[data-cab-open]')).toBeNull();
    expect(document.querySelector('[data-cab-record-chapter]')).toBeNull();
    $('[data-cab-history-retry]').click();
    await tick();
    expect(attempts).toHaveBeenCalledTimes(2);
    expect($('[data-cab-history]').textContent).toContain('проверок ещё не было');
    tab('overview');
    expect(document.activeElement?.getAttribute('data-cab-entry')).toBe('note-0');
});

test('удалённая попытка, несохранённый код и неоднозначная копия записи не подменяются посторонним кодом', async () => {
    const cab = cabinet();
    jest.spyOn(cabinetApi, 'get').mockResolvedValue(cab);
    const recent = cab.recent[0];
    const attempts = jest.spyOn(cabinetApi, 'attempts');
    attempts.mockResolvedValueOnce([{ ...recent, at: 0, code: 'old()' }]);
    attempts.mockResolvedValueOnce([{ ...recent, code: '' }]);
    attempts.mockResolvedValueOnce([{ ...recent, code: 'a()' }, { ...recent, code: 'b()' }]);
    await openStudentCabinet({ openQuest: jest.fn() });
    for (const expected of ['нет подробностей', 'не сохранён', 'нет подробностей']) {
        $('[data-cab-entry="recent-0"]').click();
        await tick();
        expect($('.student-feedback').textContent).toContain(recent.titles[0]);
        expect($('[data-cab-history]').textContent).toContain(expected);
        expect(document.querySelector('[data-cab-history] pre')).toBeNull();
        $('[data-cab-entry-back]').click();
    }
});

test('смена курса и смена кабинета во время загрузки отменяют старое представление попытки', async () => {
    const cab = cabinet();
    jest.spyOn(cabinetApi, 'get').mockResolvedValue(cab);
    const pending: Array<(list: AttemptRecord[]) => void> = [];
    const attempts = jest.spyOn(cabinetApi, 'attempts').mockImplementation(() => new Promise(resolve => pending.push(resolve)));
    await openStudentCabinet({ openQuest: jest.fn() });
    $('[data-cab-entry="recent-0"]').click();
    selectTrack('blocks');
    expect($('.student-groups')).not.toBeNull();
    pending[0]([{ ...cab.recent[0], code: 'old track' }]);
    await tick();
    expect(document.querySelector('[data-cab-history]')).toBeNull();
    tab('overview');
    $('[data-cab-entry="recent-0"]').click();
    await openStudentCabinet({ openQuest: jest.fn() });
    $('[data-cab-entry="recent-0"]').click();
    pending[2]([{ ...cab.recent[0], code: 'new cabinet' }]);
    pending[1]([{ ...cab.recent[0], code: 'previous cabinet' }]);
    await tick();
    expect(attempts).toHaveBeenCalledTimes(3);
    expect($('[data-cab-history] pre').textContent).toBe('new cabinet');
});
