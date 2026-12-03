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
const inbox = { unread: 0, threads: [thread], classes: [], students: [], reports: [] };
const message = { id: 'm1', authorName: 'Ученик', text: 'Вопрос по программе', createdAt: 1, attachments: [] };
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
