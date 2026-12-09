import { jest } from '@jest/globals';
import { login, logout, restoreSession, trackEvent } from '../public/modules/learning/account.js';
import { markAppReady } from '../public/modules/learning/app-ready.js';
import { setDiagnosticsIdentity, recordSimulatorAction, stopDiagnostics } from '../public/modules/learning/guest-diagnostics.js';
import { codeLocation, errorCategory, errorContextOf, recordGuestError } from '../public/modules/learning/guest-errors.js';
import { recordScriptFailure } from '../public/modules/learning/script-errors.js';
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
        [4, 'error', 'resource.image'], [5, 'error', 'runtime.other'], [6, 'error', 'script.other'], [7, 'quest_open', undefined]
    ]);
    expect(batches[1].events.at(-1)).toMatchObject({ track: 'python', questId: 'mission-1' });
    expect(JSON.stringify(batches)).not.toMatch(/private|secret|invite/i);
    expect(guestCalls()[0][1]).toMatchObject({ credentials: 'same-origin', referrerPolicy: 'no-referrer' });
});

test('категория ошибки узнаётся по типу, тексту и источнику, а сам текст остаётся в браузере', () => {
    expect(errorCategory('runtime', { message: 'TypeError: Failed to fetch private data' })).toBe('network');
    expect(errorCategory('runtime', { message: 'Private Name', source: 'https://simulator.example/assets/vendor-monaco-B4o0B2RW.js' })).toBe('monaco');
    expect(errorCategory('runtime', { message: 'Private Name', source: 'pyodide.js' })).toBe('python');
    expect(errorCategory('runtime', { message: 'Private Name', source: 'https://simulator.example/vendor/pyodide/pyodide.asm.js' })).toBe('python');
    // Общий чанк приложения носит имя pyodide-loader, но это не Python.
    expect(errorCategory('runtime', { name: 'TypeError', message: 'Private', source: 'https://simulator.example/assets/pyodide-loader-BBxgS81d.js' })).toBe('type');
    expect(errorCategory('runtime', { message: 'Failed to fetch dynamically imported module: …' })).toBe('chunk');
    expect(errorCategory('runtime', { message: 'WebGL: CONTEXT_LOST_WEBGL' })).toBe('webgl');
    expect(errorCategory('runtime', errorContextOf(new dom.window.RangeError('Private Range')))).toBe('range');
    expect(errorCategory('runtime', errorContextOf(new dom.window.ReferenceError('Private variable')))).toBe('reference');
    expect(errorCategory('script', { name: 'SyntaxError' })).toBe('syntax');
    expect(errorCategory('resource', { target: document.createElement('img') })).toBe('image');
    expect(errorCategory('resource', { target: { tagName: 'marquee' } })).toBe('other');
    expect(errorCategory('resource')).toBe('other');
    expect(errorCategory('network')).toBeUndefined();
});

test('в журнале у ошибки вид и категория, без текста; отказ обещания относится к типу исключения', async () => {
    await restoreSession();
    window.dispatchEvent(new dom.window.ErrorEvent('error', { message: 'Private Name', filename: 'https://simulator.example/vendor/pyodide/pyodide.js' }));
    recordGuestError('script', { name: 'SyntaxError' });
    const rejection = new dom.window.Event('unhandledrejection');
    Object.defineProperty(rejection, 'reason', { value: new dom.window.TypeError('Private is not a function') });
    window.dispatchEvent(rejection);
    // Поток одинаковых ошибок ограничен: десятая — последняя за десять секунд.
    for (let i = 0; i < 15; i++) recordGuestError('runtime', { message: 'Private storm' });
    await jest.advanceTimersByTimeAsync(3100);
    const errors = bodies().flatMap(batch => batch.events).filter(event => event.name === 'error').map(event => event.detail);
    expect(errors).toEqual(['runtime.python', 'script.syntax', 'runtime.type', ...Array<string>(7).fill('runtime.other')]);
    expect(JSON.stringify(bodies())).not.toMatch(/private/i);
});

test('ошибка программы идёт в журнал и метрику категорией, шаблон — только в журнал и только без объяснения', async () => {
    await restoreSession();
    recordSimulatorAction('program_run', 'python-sdk2');
    recordScriptFailure('python', 'syntax', 'py.syntax.missingDot', 2, "SyntaxError: invalid syntax (line 2)");
    recordScriptFailure('python', 'runtime', null, 5, 'Traceback (most recent call last):\n  File "<user-script>", line 5, in <module>\nTypeError: PrivateName() got 98765432');
    // Ошибка относится к открытой миссии, пока с неё не ушли; без миссии — к языку последнего запуска.
    trackEvent('quest_open', { track: 'lua', questId: 'mission-3' });
    recordScriptFailure('lua', 'syntax', null, 7, "[string \"...\"]:7: unexpected symbol near 'Тайна'");
    trackEvent('mode_enter', { detail: 'free' });
    recordScriptFailure('python', 'syntax', 'py.syntax.expectedColon', 1, "expected ':'");
    await jest.advanceTimersByTimeAsync(4100);
    const journal = bodies().flatMap(batch => batch.events).filter(event => event.name === 'script_error');
    expect(journal.map(({ track, questId, detail, template }) => ({ track, questId, detail, template }))).toEqual([
        { track: 'sdk2', questId: undefined, detail: 'py.syntax.missingDot', template: undefined },
        { track: 'sdk2', questId: undefined, detail: 'py.runtime.other.typeerror', template: 'TypeError: *() got #' },
        { track: 'lua', questId: 'mission-3', detail: 'lua.syntax.other', template: 'unexpected symbol near *' },
        { track: 'sdk2', questId: undefined, detail: 'py.syntax.expectedColon', template: undefined }
    ]);
    const metrics = requests.mock.calls.filter(([path]) => path === '/api/metrics').map(([, init]) => JSON.parse(String(init?.body)).events);
    expect(metrics.flat().filter((event: { name: string }) => event.name === 'script_error')).toEqual([
        { name: 'script_error', track: 'sdk2', detail: 'py.syntax.missingDot' },
        { name: 'script_error', track: 'sdk2', detail: 'py.runtime.other.typeerror' },
        { name: 'script_error', track: 'lua', questId: 'mission-3', detail: 'lua.syntax.other' },
        { name: 'script_error', track: 'sdk2', detail: 'py.syntax.expectedColon' }
    ]);
    // В метрике одни категории, в журнале — категории и шаблоны: ни текста программы, ни сырого сообщения.
    expect(JSON.stringify(metrics)).not.toContain('template');
    expect(JSON.stringify(bodies())).not.toMatch(/private|тайна|98765432/i);
});

test('повторяющаяся ошибка программы не захлестывает журнал: не больше двадцати за десять секунд', async () => {
    await restoreSession();
    for (let i = 0; i < 25; i++) recordScriptFailure('lua', 'syntax', null, 1, `unexpected symbol near '${i}'`);
    // Через десять секунд лимит новый.
    jest.setSystemTime(Date.now() + 10_000);
    recordScriptFailure('lua', 'syntax', null, 1, 'unexpected symbol near x');
    await jest.advanceTimersByTimeAsync(3100);
    expect(bodies().flatMap(batch => batch.events).filter(event => event.name === 'script_error')).toHaveLength(21);
});

test('отметки времени не вытесняют действия из журнала визита, который не удаётся отправить', async () => {
    await restoreSession();
    await tick();
    // Сеть пропала: каждые полминуты активная вкладка ставит отметку, и журнал копится в памяти.
    requests.mockRejectedValue(new Error('offline'));
    for (let i = 0; i < 140; i++) { document.dispatchEvent(new dom.window.Event('scroll')); session.now = (i + 1) * 30_000; await jest.advanceTimersByTimeAsync(30_000); }
    trackEvent('quest_open', { track: 'lua', questId: 'mission-9' });
    requests.mockResolvedValue(ok({}));
    // Журнал уходит пакетами по 30 событий: пять пакетов добирают до последнего события.
    const delivered = guestCalls().length;
    for (let i = 0; i < 5; i++) await jest.advanceTimersByTimeAsync(3100);
    const events = bodies().slice(delivered).flatMap(batch => batch.events);
    expect(events.filter(event => event.name === 'heartbeat')).toHaveLength(127);
    expect(events.at(-1)).toMatchObject({ name: 'quest_open', track: 'lua', questId: 'mission-9' });
});

test('страница, ставшая готовой после начала визита, сообщает время загрузки один раз', async () => {
    await restoreSession();
    expect(bodies()[0].events.map(event => event.name)).toEqual(['session_start']);
    session.now = 2500;
    markAppReady();
    await jest.advanceTimersByTimeAsync(3100);
    expect(bodies().at(-1)?.events.some(event => event.name === 'app_ready' && event.detail === '2500')).toBe(true);
    // После получаса без действий начинается новый визит: время загрузки в нём не повторяется.
    session.now = 31 * 60_000;
    document.dispatchEvent(new dom.window.Event('pointermove'));
    expect(bodies().at(-1)?.events).toEqual([{ seq: 1, name: 'session_start', at: expect.any(Number) }]);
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

test('место ошибки в коде берётся только из файлов сборки: файл с хешем, строка и столбец', () => {
    const stack = ['TypeError: Private is not a function', '    at f (https://simulator.example/assets/simulator-UpCzgqYl.js:1:23456)',
        '    at https://simulator.example/assets/vendor-B4o0B2RW.js:2:3'].join('\n');
    expect(errorContextOf({ name: 'TypeError', message: 'Private', stack }).where).toBe('simulator-UpCzgqYl.js:1:23456');
    expect(codeLocation('https://simulator.example/assets/pyodide-loader-BKzIkQz6.js', 1, 777)).toBe('pyodide-loader-BKzIkQz6.js:1:777');
    expect(codeLocation('chrome-extension://abc/content.js', 4, 5)).toBeUndefined();
    expect(codeLocation('at <anonymous>:1:2')).toBeUndefined();
});
