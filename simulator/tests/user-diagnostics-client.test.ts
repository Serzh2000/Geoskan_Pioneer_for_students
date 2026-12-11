import { jest } from '@jest/globals';
import { acceptConsent, checkSession, login, logout, register, registerTeacher, restoreSession, trackEvent } from '../public/modules/learning/account.js';
import { recordSimulatorAction, setDiagnosticsIdentity, stopDiagnostics, timePythonPreparation } from '../public/modules/learning/guest-diagnostics.js';
import { recordGuestError } from '../public/modules/learning/guest-errors.js';
import { accountChange } from '../public/modules/learning/guest-navigation.js';
import { dom, session, pathname, requests, user, guestCalls, bodies, ok, tick, userCalls, userBatches, authBody, transferKey, setUpVisitTest } from './helpers/visit-client.js';

setUpVisitTest();

test('время подготовки относится только к визиту, в котором программа стартовала', async () => {
    await restoreSession();
    const ready = timePythonPreparation('python');
    session.now += 2750;
    ready();
    await jest.advanceTimersByTimeAsync(3000);
    expect(bodies().at(-1)?.events).toContainEqual(expect.objectContaining({ name: 'program_ready', detail: '2750' }));
    const old = timePythonPreparation('python');
    stopDiagnostics();
    await restoreSession();
    old();
    await jest.advanceTimersByTimeAsync(3000);
    expect(bodies().at(-1)?.events).not.toContainEqual(expect.objectContaining({ name: 'program_ready' }));
});

function deferredResponse() {
    let resolve!: (response: Response) => void;
    const promise = new Promise<Response>(done => { resolve = done; });
    return { promise, resolve };
}

test('вход переносит неподтверждённые события без перенумерации, время и ключ вкладки', async () => {
    const pending = deferredResponse();
    requests.mockImplementation(async path => {
        if (path === pathname) return pending.promise;
        if (path === '/api/auth/me') return ok({ user: null });
        return ok({ user, visitLinked: true });
    });
    await restoreSession();
    const { sid, proof } = bodies()[0];
    expect(proof).not.toBe(sid);
    session.now = 23_000;
    recordSimulatorAction('example_open', 'lua', '@tutorial/barometer.lua');
    recordSimulatorAction('program_run', 'lua', undefined, 'print("private pending guest code")');
    await login(user.login, 'password');
    expect(authBody()).toMatchObject({ visit: { sid, proof, sourceHost: 'source.example', entryPath: '/' } });
    expect(userBatches()[0]).toMatchObject({ sid, proof, activeSeconds: 23, viewport: { width: 1024, height: 768 },
        events: [{ seq: 1, name: 'session_start' },
            { seq: 2, name: 'example_open', track: 'lua', detail: '@tutorial/barometer.lua' },
            { seq: 3, name: 'program_run', track: 'lua' }, { seq: 4, name: 'heartbeat' }] });
    expect(userCalls()[0][1]?.headers).toMatchObject({ 'X-Pioneer-User': user.id });
    expect(guestCalls()[0][1]?.headers).not.toHaveProperty('X-Pioneer-User');
    pending.resolve(new Response(null, { status: 403 }));
    recordSimulatorAction('program_run', 'python-sdk2', undefined, 'print("private named code")');
    recordSimulatorAction('program_stop', 'blocks-bricks', 'private.py');
    recordSimulatorAction('example_open', 'lua', '../private.lua');
    trackEvent('quest_open', { track: 'lua', questId: 'lesson-2' });
    await jest.advanceTimersByTimeAsync(3000);
    expect(userBatches()[1].events).toMatchObject([{ seq: 5, track: 'sdk2' }, { seq: 6, track: 'bricks' },
        { seq: 7, name: 'example_open' }, { seq: 8, questId: 'lesson-2' }]);
    expect(JSON.stringify(userBatches())).not.toMatch(/private|password|secret/i);
    expect(JSON.stringify(window.localStorage)).not.toContain(proof);
});

const form = { fullName: 'name', login: 'login', loginRepeat: 'login', password: 'secret', passwordRepeat: 'secret', consentPd: true, acceptTerms: true };
test.each([register, registerTeacher])('регистрация %s сохраняет сеанс только после подтверждения привязки', async fn => {
    await restoreSession();
    requests.mockResolvedValueOnce(ok({ user, visitLinked: true }));
    await fn(form);
    expect(userBatches()[0]).toMatchObject({ sid: bodies()[0].sid, proof: bodies()[0].proof });
});

test('до принятия новой политики привязка, таймер и события приостановлены', async () => {
    await restoreSession();
    session.now = 8500;
    trackEvent('map_open');
    requests.mockResolvedValueOnce(ok({ user: { ...user, needsConsent: true }, visitLinked: false }));
    await login(user.login, 'secret');
    session.now = 75_000;
    recordGuestError('network');
    await jest.advanceTimersByTimeAsync(60_000);
    expect(userCalls()).toHaveLength(0);
    expect(guestCalls()).toHaveLength(1);
    requests.mockResolvedValueOnce(ok({ user, visitLinked: true }));
    await acceptConsent({ consentPd: true, acceptTerms: true });
    expect(authBody('consent').visit).toEqual(authBody().visit);
    expect(userBatches()[0]).toMatchObject({ sid: bodies()[0].sid, activeSeconds: 8,
        events: [{ seq: 2, name: 'map_open' }, { seq: 3, name: 'heartbeat' }] });
});

test.each(['idle', 'other-tab', 'gpc'])('привязка недоступна после %s', async reason => {
    await restoreSession();
    if (reason === 'idle') session.now = 30 * 60_000;
    if (reason === 'other-tab') window.localStorage.setItem(accountChange, '1');
    if (reason === 'gpc') Object.defineProperty(window.navigator, 'globalPrivacyControl', { value: true });
    await login(user.login, 'secret');
    expect(authBody()).not.toHaveProperty('visit');
    expect(authBody()).not.toHaveProperty('sourceHost');
    if (reason === 'gpc') {
        expect(authBody()).not.toHaveProperty('viewport');
        expect(userCalls()).toHaveLength(0);
    } else expect(userBatches()[0].sid).not.toBe(bodies()[0].sid);
});

test('восстановление cookie, вход под другим пользователем и просмотр от имени ученика изолированы', async () => {
    await restoreSession();
    session.signedIn = true;
    await restoreSession();
    const named = userBatches()[0];
    expect(named.sid).not.toBe(bodies()[0].sid);
    recordGuestError('resource');
    window.localStorage.setItem(accountChange, '2');
    window.dispatchEvent(new dom.window.StorageEvent('storage', { key: accountChange }));
    expect(userCalls()[0][1]?.signal?.aborted).toBe(true);
    requests.mockResolvedValueOnce(ok({ user: { ...user, viewAs: { teacherName: 'Tutor' } } }));
    await restoreSession();
    recordGuestError('runtime');
    await jest.advanceTimersByTimeAsync(3000);
    expect(userBatches()).toHaveLength(1);
    await restoreSession();
    expect(userBatches()[1].sid).not.toBe(named.sid);
    session.signedIn = false;
    await checkSession();
    expect(userCalls()[1][1]?.signal?.aborted).toBe(true);
});

test('страница урока и симулятор продолжают сеанс в этой вкладке только для того же пользователя', async () => {
    window.history.pushState(null, '', '/uroki/lua/');
    setDiagnosticsIdentity(user, { entryPath: '/uroki/lua/', detail: 'course', track: 'lua' });
    const initial = userBatches()[0];
    const link = document.createElement('a');
    link.href = '/';
    document.body.append(link);
    document.addEventListener('click', e => e.preventDefault());
    link.click();
    window.dispatchEvent(new dom.window.Event('pagehide'));
    const transfer = window.sessionStorage.getItem(transferKey)!;
    stopDiagnostics();
    Object.defineProperty(document, 'referrer', { value: 'https://example.test/uroki/lua/', configurable: true });
    window.history.pushState(null, '', '/');
    window.sessionStorage.setItem(transferKey, transfer);
    setDiagnosticsIdentity(user);
    expect(userBatches().at(-1)).toMatchObject({ sid: initial.sid, proof: initial.proof, events: [{ seq: 4, name: 'page_open' }] });
    stopDiagnostics();
    window.sessionStorage.setItem(transferKey, transfer);
    setDiagnosticsIdentity({ id: 'other' });
    expect(userBatches().at(-1)?.sid).not.toBe(initial.sid);
    expect(userCalls().at(-1)?.[1]?.headers).toMatchObject({ 'X-Pioneer-User': 'other' });
});

test('перед выходом последние события доходят с прежним владельцем; опоздавший ответ не закрывает гостевой визит', async () => {
    const pending = deferredResponse();
    requests.mockResolvedValueOnce(ok({ user })).mockReturnValueOnce(pending.promise);
    await restoreSession();
    const first = userBatches()[0];
    session.now = 12_200;
    for (let i = 0; i < 61; i++) recordSimulatorAction('program_stop', 'lua');
    await logout();
    const final = userBatches().slice(1);
    expect(final.map(batch => batch.events.length)).toEqual([30, 30, 3]);
    expect(final.every(batch => batch.sid === first.sid && batch.activeSeconds === 12)).toBe(true);
    expect(userCalls().every(([, options]) => options?.signal?.aborted)).toBe(true);
    expect(bodies()[0].sid).not.toBe(first.sid);
    pending.resolve(new Response(null, { status: 409 }));
    recordGuestError('resource');
    await jest.advanceTimersByTimeAsync(3000);
    expect(bodies().at(-1)?.events).toMatchObject([{ name: 'error', detail: 'resource.other', seq: 2 }]);
});

test('неотвечающий сервер диагностики не задерживает выход дольше секунды', async () => {
    session.signedIn = true;
    await restoreSession();
    const pending = deferredResponse();
    requests.mockReturnValueOnce(pending.promise);
    const leaving = logout();
    await jest.advanceTimersByTimeAsync(1000);
    await leaving;
    pending.resolve(ok({}));
    expect(bodies()).toHaveLength(1);
    expect(userCalls()[1][1]?.signal?.aborted).toBe(true);
});

test.each([true, false])('ошибка 409 начинает новый визит лишь при подтверждении того же пользователя: %s', async same => {
    session.signedIn = true;
    await restoreSession();
    await tick();
    requests.mockResolvedValueOnce(new Response(null, { status: 409 }))
        .mockResolvedValueOnce(ok({ user: same ? user : { ...user, id: 'changed' } }));
    recordGuestError('runtime');
    await jest.advanceTimersByTimeAsync(3000);
    if (same) {
        expect(userBatches()).toHaveLength(3);
        expect(userBatches()[2].sid).not.toBe(userBatches()[0].sid);
        expect(userBatches()[2].events).toMatchObject([{ seq: 1, name: 'session_start' }]);
    } else expect(userBatches()).toHaveLength(2);
    expect(guestCalls()).toHaveLength(0);
});

test.each(['other-tab', 'idle'])('согласие после %s исключает старый гостевой сеанс', async reason => {
    await restoreSession();
    requests.mockResolvedValueOnce(ok({ user: { ...user, needsConsent: true } }));
    await login(user.login, 'secret');
    if (reason === 'other-tab') window.localStorage.setItem(accountChange, 'new-cookie');
    else session.now = 30 * 60_000;
    requests.mockResolvedValueOnce(ok({ user, visitLinked: false }));
    await acceptConsent({ consentPd: true, acceptTerms: true });
    expect(authBody('consent')).not.toHaveProperty('visit');
    expect(userBatches()[0].sid).not.toBe(bodies()[0].sid);
});

test('в режиме просмотра и при выходе из него не создаётся сеанс от имени ученика или гостя', async () => {
    requests.mockResolvedValueOnce(ok({ user: { ...user, viewAs: { teacherName: 'Учитель' } } }));
    await restoreSession();
    trackEvent('quest_check');
    recordSimulatorAction('program_run', 'lua');
    await logout();
    expect(userCalls()).toHaveLength(0);
    expect(guestCalls()).toHaveLength(0);
});

test('ответ старой проверки cookie не меняет успешный явный вход', async () => {
    const pending = deferredResponse();
    requests.mockReturnValueOnce(pending.promise);
    const checking = restoreSession();
    await login(user.login, 'secret');
    pending.resolve(ok({ user: null }));
    expect(await checking).toEqual(user);
    expect(userBatches()).toHaveLength(1);
    expect(guestCalls()).toHaveLength(0);
});
