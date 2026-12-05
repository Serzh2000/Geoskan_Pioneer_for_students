import { jest } from '@jest/globals';
import { login, logout, restoreSession, trackEvent } from '../public/modules/learning/account.js';
import { recordGuestError, setDiagnosticsIdentity, stopDiagnostics } from '../public/modules/learning/guest-diagnostics.js';
import { readGuestNavigation } from '../public/modules/learning/guest-navigation.js';
import { dom, session, requests, guestCalls, bodies, ok, tick, userBatches, transferKey, setUpVisitTest } from './helpers/visit-client.js';

setUpVisitTest();

test('билет перехода подходит только ближайшей странице этой вкладки, истекает и очищается при отказе', () => {
    const transfer = { from: '/uroki/lua/', to: '/', until: Date.now() + 5000, sid: 'fd7ba6ea-2dc7-444b-92a3-614f720b5c1e',
        proof: 'e97ac45a-12a0-4db5-b413-7bc29e9baa80', owner: null, revision: '',
        seq: 7, activeMs: 2500, entryPath: '/uroki/lua/', sourceHost: 'school.example' };
    const put = (patch = {}) => window.sessionStorage.setItem(transferKey, JSON.stringify({ ...transfer, ...patch }));
    put();
    expect(readGuestNavigation()).toBeUndefined(); // External referrer cannot adopt an internal visit.
    Object.defineProperty(document, 'referrer', { value: 'https://example.test/uroki/lua/', configurable: true });
    for (const invalid of [{ to: '/uroki/' }, { until: Date.now() - 1 }, { until: null }, { sourceHost: 'school.example/?query' },
        { proof: transfer.sid }, { proof: undefined }, { owner: 'someone' }, { revision: '1' }]) {
        put(invalid);
        expect(readGuestNavigation()).toBeUndefined();
        expect(window.sessionStorage.getItem(transferKey)).toBeNull();
    }
    put();
    expect(readGuestNavigation()?.sid).toBe(transfer.sid);
    expect(readGuestNavigation()).toBeUndefined();
    put();
    Object.defineProperty(window.navigator, 'globalPrivacyControl', { value: true });
    setDiagnosticsIdentity(null);
    expect(window.sessionStorage.getItem(transferKey)).toBeNull();
    expect(guestCalls()).toHaveLength(0);
});

test('подтвержденный гость сообщает вход, реальные действия и только категории ошибок', async () => {
    expect(guestCalls()).toHaveLength(0);
    await restoreSession();
    document.querySelector('button')!.click();
    window.dispatchEvent(new dom.window.CustomEvent('sidebar-panel-change', { detail: { panelId: 'editor-panel' } }));
    const image = document.createElement('img');
    document.body.append(image);
    image.dispatchEvent(new dom.window.Event('error'));
    window.dispatchEvent(new dom.window.ErrorEvent('error', { message: 'Private Name', filename: 'secret.py' }));
    recordGuestError('script');
    trackEvent('quest_open', { track: 'python', questId: 'mission-1', detail: 'Private Name' });
    await jest.advanceTimersByTimeAsync(3100);
    const batches = bodies();
    expect(batches[0]).toMatchObject({ sid: expect.stringMatching(/^[a-f0-9-]{36}$/), entryPath: '/', sourceHost: 'source.example', activeSeconds: 0 });
    expect(batches.flatMap(b => b.events).map(({ seq, name, ...fields }) => [seq, name, fields.detail])).toEqual([
        [1, 'session_start', undefined], [2, 'feature_use', 'examples'], [3, 'feature_use', 'editor-panel'],
        [4, 'error', 'resource'], [5, 'error', 'runtime'], [6, 'error', 'script'], [7, 'quest_open', undefined]
    ]);
    expect(batches[1].events.at(-1)).toMatchObject({ track: 'python', questId: 'mission-1' });
    expect(JSON.stringify(batches)).not.toMatch(/private|secret|invite/i);
    expect(guestCalls()[0][1]).toMatchObject({ credentials: 'same-origin', referrerPolicy: 'no-referrer' });
});

test('считает только секунды видимой активной вкладки, включая время перед уходом', async () => {
    await restoreSession();
    await tick();
    session.now = 12_600;
    const visibility = jest.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    document.dispatchEvent(new dom.window.Event('visibilitychange'));
    expect(bodies().at(-1)?.activeSeconds).toBe(12);
    session.now = 70_000;
    visibility.mockReturnValue(false);
    document.dispatchEvent(new dom.window.Event('visibilitychange'));
    session.now = 73_500;
    window.dispatchEvent(new dom.window.Event('blur'));
    expect(bodies().at(-1)?.activeSeconds).toBe(16);
    session.now = 103_500;
    window.dispatchEvent(new dom.window.Event('pagehide'));
    expect(bodies().at(-1)?.activeSeconds).toBe(16);
});

test('вкладка с фокусом перестаёт начислять время без действий и начинает новый визит после простоя', async () => {
    await restoreSession();
    await tick();
    const initial = bodies()[0].sid;
    session.now = 90_000;
    await jest.advanceTimersByTimeAsync(30_000);
    expect(bodies().at(-1)).toMatchObject({ sid: initial, activeSeconds: 60 });
    document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'private-text' }));
    session.now = 100_000;
    document.dispatchEvent(new dom.window.Event('scroll'));
    session.now = 120_000;
    await jest.advanceTimersByTimeAsync(30_000);
    expect(bodies().at(-1)).toMatchObject({ sid: initial, activeSeconds: 90 });
    session.now = 31 * 60_000 + 100_000;
    await jest.advanceTimersByTimeAsync(30_000);
    expect(bodies().at(-1)).toMatchObject({ sid: initial, activeSeconds: 130 });
    document.dispatchEvent(new dom.window.Event('pointermove'));
    expect(bodies().at(-1)?.sid).not.toBe(initial);
    expect(bodies().at(-1)).toMatchObject({ activeSeconds: 0,
        events: [{ seq: 1, name: 'session_start', at: expect.any(Number) }] });
    expect(JSON.stringify(bodies())).not.toContain('private-text');
});

test('обновление страницы восстанавливает визит и продолжает последовательность без второго начала', async () => {
    await restoreSession();
    await tick();
    session.now = 10_000;
    window.dispatchEvent(new dom.window.Event('pagehide'));
    const initial = bodies().at(-1)!;
    const cursor = window.sessionStorage.getItem(transferKey)!;
    stopDiagnostics();
    window.sessionStorage.setItem(transferKey, cursor);
    expect(readGuestNavigation()).toBeUndefined();
    Object.defineProperty(window.performance, 'getEntriesByType', { value: () => [{ type: 'reload' }], configurable: true });
    window.sessionStorage.setItem(transferKey, cursor);
    await restoreSession();
    expect(bodies().at(-1)).toMatchObject({ sid: initial.sid, activeSeconds: 10,
        events: [{ seq: initial.events.at(-1)!.seq + 1, name: 'page_open' }] });
    expect(bodies().flatMap(batch => batch.events).filter(event => event.name === 'session_start')).toHaveLength(1);
    expect(window.sessionStorage.getItem(transferKey)).toBeNull();
});

test('при отказе в переносе вход и выход начинают отдельные визиты без чужой очереди', async () => {
    await restoreSession();
    recordGuestError('resource');
    const initial = bodies()[0].sid;
    const signal = guestCalls()[0][1]?.signal;
    await login('private.login', 'password');
    expect(signal?.aborted).toBe(true);
    expect(userBatches()[0].sid).not.toBe(initial);
    trackEvent('map_open');
    recordGuestError('script');
    await jest.advanceTimersByTimeAsync(60_000);
    expect(guestCalls()).toHaveLength(1);
    expect(userBatches().flatMap(batch => batch.events).map(event => event.detail)).not.toContain('resource');
    await logout();
    expect(guestCalls()).toHaveLength(2);
    expect(bodies()[1].sid).not.toBe(initial);
    expect(bodies()[1].events).toEqual([{ seq: 1, name: 'session_start', at: expect.any(Number) }]);
});

test('восстановленный вход, сбой проверки сессии и отказ браузера исключаются', async () => {
    session.signedIn = true;
    await restoreSession();
    expect(guestCalls()).toHaveLength(0);
    requests.mockRejectedValueOnce(new Error('offline'));
    await restoreSession();
    expect(guestCalls()).toHaveLength(0);
    session.signedIn = false;
    Object.defineProperty(window.navigator, 'globalPrivacyControl', { value: true });
    await restoreSession();
    await jest.advanceTimersByTimeAsync(60_000);
    expect(guestCalls()).toHaveLength(0);
});

test('ошибка отправки повторяется с прежними номерами событий', async () => {
    requests.mockResolvedValueOnce(ok({ user: null })).mockRejectedValueOnce(new Error('offline'));
    await restoreSession();
    await jest.advanceTimersByTimeAsync(30_000);
    const [first, retry] = bodies();
    expect(retry.sid).toBe(first.sid);
    expect(retry.events).toEqual([first.events[0], { seq: 2, name: 'heartbeat', at: expect.any(Number) }]);
});
