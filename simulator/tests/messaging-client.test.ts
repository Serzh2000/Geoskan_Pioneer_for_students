import { jest } from '@jest/globals';
// @ts-expect-error The other DOM suites use the runtime jsdom package without declaration files.
import { JSDOM } from 'jsdom';
import type { AccountUser } from '../public/modules/learning/account.js';

let user: AccountUser | null;
let changed: () => void;
const request = jest.fn<(method: string, path: string, body?: unknown) => Promise<unknown>>();
jest.unstable_mockModule('../public/modules/learning/account.js', () => ({
    accountRequest: request, getUser: () => user, isSessionExpired: () => false,
    onUserChange: (fn: () => void) => { changed = fn; }, onProfileChange: () => {}, onSessionExpired: () => {}
}));
const { initMessages } = await import('../public/modules/learning/messages.js');
const thread = { id: 't1', title: 'Переписка', kind: 'student', unread: 0, canReply: true };
const pupil = { id: 'pupil-2', name: 'Анна Медведева' };
const teacher = { id: 'teacher', name: 'Никита Павлов' };
const inbox = { unread: 0, threads: [thread], classes: [{ id: 'c1', name: 'Орбита' }], students: [pupil], teachers: [teacher], reports: [] };
const message = { id: 'm1', authorName: 'Ученик', text: 'Вопрос по программе', createdAt: 1, attachments: [] };
const administrator = { name: 'Корягин Сергей Андреевич', threadId: null as string | null };
const personal = { ...thread, id: 'personal', title: administrator.name, kind: 'administrator', peerIsAdministrator: true };
const contact = () => dialog().querySelector<HTMLButtonElement>('.inbox-contact')!;
const tick = () => new Promise(resolve => setImmediate(resolve));
const originals = new Map<string, PropertyDescriptor | undefined>();
let dom: InstanceType<typeof JSDOM>;
const dialog = () => document.querySelector('dialog')!;
const launch = () => document.getElementById('inbox-button')!.click();

beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['setImmediate'] });
    dom = new JSDOM('<button id="inbox-button"><span class="inbox-badge"></span></button>', { pretendToBeVisual: true });
    for (const key of ['window', 'document', 'Element', 'Option']) {
        originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
        Object.defineProperty(globalThis, key, { value: key === 'window' ? dom.window : dom.window[key], configurable: true });
    }
    dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    dom.window.HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new dom.window.Event('close')); };
    user = { id: 'pupil', role: 'student', fullName: 'Ученик', login: 'pupil' };
    request.mockReset();
    request.mockImplementation(async (_method, path) => path.endsWith('/unread') ? { unread: 1 } : path.endsWith('/t1') ? { thread, messages: [message] } : inbox);
    initMessages();
});
afterEach(() => {
    dom.window.close();
    jest.useRealTimers();
    for (const [key, descriptor] of originals) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
    }
});

test('the minute poll updates the badge, pauses in a hidden tab and catches up on return', async () => {
    await tick();
    const badge = document.querySelector<HTMLElement>('#inbox-button .inbox-badge')!;
    request.mockClear();
    request.mockResolvedValueOnce({ unread: 3 });
    await jest.advanceTimersByTimeAsync(59_999);
    expect(request).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(request.mock.calls).toEqual([['GET', '/api/messages/unread']]);
    expect(badge.textContent).toBe('3');

    const hidden = jest.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    await jest.advanceTimersByTimeAsync(60_000);
    expect(request).toHaveBeenCalledTimes(1);
    hidden.mockReturnValue(false);
    request.mockResolvedValueOnce({ unread: 0 });
    document.dispatchEvent(new dom.window.Event('visibilitychange'));
    await tick();
    expect(request.mock.calls).toHaveLength(2);
    expect(badge.hidden).toBe(true);
});

test('closed mailbox requests only the count; refreshing an open conversation preserves an unsent reply', async () => {
    await tick();
    expect(request.mock.calls.map(call => call[1])).toEqual(['/api/messages/unread']);
    launch();
    await tick();
    dialog().querySelector<HTMLButtonElement>('.inbox-row')!.click();
    await tick();
    const draft = dialog().querySelector('textarea')!;
    draft.value = 'Незаконченный ответ';
    window.dispatchEvent(new dom.window.Event('focus'));
    await tick();
    expect(dialog().querySelector('textarea')).toBe(draft);
    expect(draft.value).toBe('Незаконченный ответ');
});

test('уведомление открывает непрочитанный общий вопрос вместо уже прочитанного личного диалога', async () => {
    const recent = { ...thread, unread: 1 };
    let read = false;
    request.mockImplementation(async (method, path) => {
        if (path.endsWith('/unread')) return { unread: read ? 0 : 1 };
        if (method === 'POST' && path.endsWith('/t1/read')) { read = true; return {}; }
        if (path.endsWith('/t1')) return { thread: recent, messages: [message] };
        if (path.endsWith('/personal')) return { thread: personal, messages: [] };
        return { ...inbox, threads: [{ ...recent, unread: read ? 0 : 1 }, personal], unread: read ? 0 : 1 };
    });
    await tick();
    window.dispatchEvent(new dom.window.Event('focus'));
    await tick();
    const launchButton = document.getElementById('inbox-button')!;
    expect(launchButton.getAttribute('aria-label')).toBe('Сообщения, непрочитанных 1');
    launch();
    await tick();
    expect(dialog().querySelector('.inbox-history')?.textContent).toContain(message.text);
    expect(request).toHaveBeenCalledWith('POST', '/api/messages/threads/t1/read', { messageId: message.id });
    expect(launchButton.getAttribute('aria-label')).toBe('Сообщения');
});

test('a late private response cannot reopen a mailbox after switching into a read-only profile', async () => {
    await tick();
    launch();
    await tick();
    let finish!: (value: unknown) => void;
    request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    dialog().querySelector<HTMLButtonElement>('.inbox-row')!.click();
    user = { ...user!, viewAs: { teacherName: 'Учитель' } };
    changed();
    finish({ thread, messages: [message] });
    await tick();
    expect(dialog().open).toBe(false);
    expect(dialog().textContent).not.toContain(message.text);
    expect(document.getElementById('inbox-button')!.hidden).toBe(true);
    expect(request.mock.calls.some(call => call[1].endsWith('/read'))).toBe(false);
});

test('closing the inbox refreshes the badge even when a thread request is still in flight', async () => {
    await tick();
    launch();
    await tick();
    let finish!: (value: unknown) => void;
    request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    dialog().querySelector<HTMLButtonElement>('.inbox-row')!.click();
    request.mockResolvedValueOnce({ unread: 2 });
    dialog().close();
    finish({ thread, messages: [message] });
    await tick();
    expect(document.querySelector('#inbox-button .inbox-badge')!.textContent).toBe('2');
    expect(dialog().textContent).not.toContain(message.text);
});

test('личное сообщение отправляется показанному сервером администратору без выбора канала или идентификатора получателя', async () => {
    let created = false;
    request.mockImplementation(async (method, path) => {
        if (method === 'POST') { created = true; return { threadId: personal.id }; }
        if (path.endsWith('/personal')) return { thread: personal, messages: [] };
        return { ...inbox, administrator: { ...administrator, threadId: created ? personal.id : null }, threads: created ? [personal] : [] };
    });
    launch();
    await tick();
    expect(contact().textContent).toContain(administrator.name);
    expect(contact().querySelector('img')?.getAttribute('src')).toBe('/images/sergey-koryagin.webp');
    contact().click();
    expect(dialog().querySelector('h3')?.textContent).toBe(administrator.name);
    const form = dialog().querySelector('form')!;
    expect(form.querySelector('select')).toBeNull();
    expect(form.querySelector('input[type=file]')).not.toBeNull();
    form.querySelector('textarea')!.value = 'Вопрос по симулятору';
    form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    await tick();
    expect(request.mock.calls.filter(([method]) => method === 'POST')).toEqual([
        ['POST', '/api/messages/threads', { kind: 'administrator', text: 'Вопрос по симулятору', attachments: [] }]
    ]);
    expect(dialog().querySelector('textarea')?.getAttribute('aria-label')).toBe('Ответ');
});

test('кнопка открывает существующую личную переписку и отмечает портретом только подтверждённого автора', async () => {
    const details = [ { ...message, authorName: administrator.name, authorIsAdministrator: false },
        { ...message, id: 'reply', authorName: administrator.name, authorIsAdministrator: true } ];
    request.mockImplementation(async (_method, path) => path.endsWith('/personal')
        ? { thread: personal, messages: details }
        : { ...inbox, administrator: { ...administrator, threadId: personal.id }, threads: [personal, thread] });
    launch();
    await tick();
    expect(dialog().querySelectorAll('.inbox-row')).toHaveLength(1);
    contact().click();
    await tick();
    expect(contact().getAttribute('aria-current')).toBe('true');
    expect(dialog().querySelector('.inbox-conversation-head img')).not.toBeNull();
    expect([...dialog().querySelectorAll('.inbox-item')].map(item => Boolean(item.querySelector('img')))).toEqual([false, true]);
    expect(request.mock.calls.filter(([method]) => method === 'POST')).toHaveLength(0);
});

test('отзыв доступа очищает личный черновик и сохраняет обычные каналы', async () => {
    request.mockResolvedValue({ ...inbox, administrator });
    launch();
    await tick();
    contact().click();
    dialog().querySelector('textarea')!.value = 'Личный черновик';
    request.mockResolvedValue({ ...inbox, administrator: null });
    window.dispatchEvent(new dom.window.Event('focus'));
    await tick();
    expect(contact().hidden).toBe(true);
    expect(contact().textContent).toBe('');
    expect(dialog().querySelector('textarea')).toBeNull();
    dialog().querySelector<HTMLButtonElement>('.inbox-side > button')!.click();
    dialog().querySelector<HTMLButtonElement>('.inbox-person')!.click();
    expect([...dialog().querySelectorAll<HTMLSelectElement>('select')].flatMap(s => [...s.options].map(o => o.value))).not.toContain('administrator');
    expect(dialog().querySelector('textarea')).not.toBeNull();
});

test('личный диалог становится доступен только для чтения, когда получатель заблокирован', async () => {
    let available = true;
    request.mockImplementation(async (_method, path) => path.endsWith('/personal')
        ? { thread: { ...personal, canReply: available }, messages: [message] }
        : { ...inbox, administrator: available ? { ...administrator, threadId: personal.id } : null, threads: [personal] });
    launch();
    await tick();
    contact().click();
    await tick();
    expect(dialog().querySelector('textarea')).not.toBeNull();
    available = false;
    window.dispatchEvent(new dom.window.Event('focus'));
    await tick();
    expect(contact().hidden).toBe(true);
    expect(dialog().querySelector('textarea')).toBeNull();
    expect(dialog().querySelector('.inbox-main')!.textContent).toContain('только для чтения');
    expect(dialog().querySelector('.inbox-history')!.textContent).toContain(message.text);
});

test('позднее подтверждение личного сообщения сохраняет новый черновик другого разговора', async () => {
    let finish!: (value: unknown) => void;
    request.mockImplementation(async (method) => method === 'POST' ? new Promise(resolve => { finish = resolve; }) : { ...inbox, administrator });
    launch();
    await tick();
    contact().click();
    dialog().querySelector('textarea')!.value = 'Первое сообщение';
    dialog().querySelector('form')!.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    await tick();
    dialog().querySelector<HTMLButtonElement>('.inbox-side > button')!.click();
    dialog().querySelector<HTMLButtonElement>('.inbox-person')!.click();
    const draft = dialog().querySelector('textarea')!;
    draft.value = 'Вопрос учителю';
    finish({ threadId: personal.id });
    await tick();
    expect(dialog().querySelector('textarea')).toBe(draft);
    expect(draft.value).toBe('Вопрос учителю');
});

test.each(['teacher', 'student', 'admin'] as const)('личный адресат выбирается по имени и отправляется с реальным ID для роли %s', async role => {
    user = { ...user!, role };
    const recipient = role === 'student' ? teacher : pupil;
    const peer = { ...thread, id: 'private', kind: 'teacher_student', peerId: recipient.id, peerRole: role === 'student' ? 'teacher' : 'student', title: recipient.name };
    let created = false;
    request.mockImplementation(async (method, path) => {
        if (method === 'POST') { created = true; return { threadId: peer.id }; }
        if (path.endsWith('/private')) return { thread: peer, messages: [message] };
        return { ...inbox, threads: created ? [thread, peer] : [thread] };
    });
    launch();
    await tick();
    const start = dialog().querySelector<HTMLButtonElement>('.inbox-side > button')!;
    expect(start.textContent).toBe(role === 'student' ? 'Написать учителю' : 'Написать ученику');
    start.click();
    const search = dialog().querySelector<HTMLInputElement>('input[type=search]')!;
    search.value = 'никого';
    search.dispatchEvent(new dom.window.Event('input'));
    expect(dialog().querySelector('.inbox-person')).toBeNull();
    search.value = recipient.name.split(' ')[1].slice(0, 3).toUpperCase();
    search.dispatchEvent(new dom.window.Event('input'));
    dialog().querySelector<HTMLButtonElement>('.inbox-person')!.click();
    expect(dialog().querySelector('.inbox-recipient')!.textContent).toContain(recipient.name);
    const send = (value: string) => {
        dialog().querySelector('textarea')!.value = value;
        dialog().querySelector('form')!.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    };
    send('Проверьте пример');
    await tick();
    expect(request).toHaveBeenCalledWith('POST', '/api/messages/threads', {
        kind: 'teacher_student', [role === 'student' ? 'teacherId' : 'studentId']: recipient.id, text: 'Проверьте пример', attachments: []
    });
    expect(dialog().querySelector('.inbox-list h4')!.textContent).toBe('Личные диалоги');
    expect(dialog().querySelector('.inbox-main h3')!.textContent).toBe(recipient.name);
    send('Ответ в тот же диалог');
    await tick();
    expect(request).toHaveBeenCalledWith('POST', '/api/messages/threads/private/reply', { text: 'Ответ в тот же диалог', attachments: [] });
    start.click();
    dialog().querySelector<HTMLButtonElement>('.inbox-person')!.click();
    await tick();
    expect(dialog().querySelector('.inbox-history')!.textContent).toContain(message.text);
    expect(dialog().querySelector('.inbox-recipient')!.textContent).toContain(recipient.name);
});

test('общая история видна с явной аудиторией, у преподавателя рассылки только организации или классу', async () => {
    user = { ...user!, role: 'teacher' };
    launch();
    await tick();
    dialog().querySelector<HTMLButtonElement>('.inbox-row')!.click();
    await tick();
    expect(dialog().querySelector('.inbox-recipient')!.textContent).toContain('Видят ученик и преподаватели организации');
    const tasks = dialog().querySelectorAll<HTMLButtonElement>('.inbox-other-tasks button');
    tasks[0].click();
    const selects = dialog().querySelectorAll('select');
    expect([...selects[0].options].map(o => o.value)).toEqual(['class', 'students']);
    expect(dialog().querySelector('.inbox-recipient')!.textContent).toContain('Орбита');
    expect([...dialog().querySelectorAll('.inbox-field')].map(node => node.textContent)).not.toContain('Канал');
    dialog().querySelector('textarea')!.value = 'Занятие';
    dialog().querySelector('form')!.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    await tick();
    expect(request).toHaveBeenCalledWith('POST', '/api/messages/threads', { kind: 'announcement', audience: 'class', classId: 'c1', title: '', text: 'Занятие', attachments: [] });
});
