import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
// @ts-expect-error jsdom is used by the project's DOM tests without @types/jsdom.
import { JSDOM } from 'jsdom';
import { getUser, replaceUser, restoreSession } from '../public/modules/learning/account.js';
import { initAccountUi, initLocalDemoUi } from '../public/modules/learning/account-ui.js';
import { stopDiagnostics } from '../public/modules/learning/guest-diagnostics.js';
import { initOnboardingTour } from '../public/modules/ui/onboarding-tour.js';

let dom: InstanceType<typeof JSDOM>;
let originalWindow: PropertyDescriptor | undefined;
let originalDocument: PropertyDescriptor | undefined;
let originalStorage: PropertyDescriptor | undefined;
const openTeacher = jest.fn(() => getUser()?.role);
const openCabinet = jest.fn(() => getUser()?.login);
const openPanel = jest.fn();
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const demoButton = (role: string) => document.querySelector<HTMLButtonElement>(`[data-demo-role="${role}"]`);

function mockDemoServer(session: object, login?: (credentials: { login: string; password: string }) => Response) {
    const requests = jest.fn<typeof fetch>(async (url, options) => {
        if (url === '/api/auth/me' && options?.method === 'GET') return Response.json(session);
        if (url === '/api/auth/login' && options?.method === 'POST' && login) return login(JSON.parse(String(options.body)));
        throw new Error(`Unexpected demo request: ${options?.method} ${url}`);
    });
    jest.spyOn(globalThis, 'fetch').mockImplementation((url, options) => {
        if ((url === '/api/guest-sessions' || url === '/api/user-sessions') && options?.method === 'POST') {
            return Promise.resolve(new Response(null, { status: 204 }));
        }
        return requests(url, options);
    });
    return requests;
}

beforeEach(() => {
    originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
    originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    dom = new JSDOM('<div id="account-panel"><div id="account-host"></div></div>', { url: 'http://localhost/' });
    Object.defineProperty(globalThis, 'window', { configurable: true, value: dom.window });
    Object.defineProperty(globalThis, 'document', { configurable: true, value: dom.window.document });
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: dom.window.localStorage });
    dom.window.openPanel = openPanel;
    initAccountUi(document.getElementById('account-host')!, { openTeacher, openCabinet, learnAsGuest: jest.fn() });
});

afterEach(() => {
    stopDiagnostics();
    jest.restoreAllMocks();
    jest.clearAllMocks();
    dom.window.close();
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else Reflect.deleteProperty(globalThis, 'document');
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
});

test.each(['/?demo=admin', '/?demo=student', '/demo=student'])('публичный сервер игнорирует ссылку %s', async (url) => {
    window.history.replaceState(null, '', url);
    const requests = mockDemoServer({ user: null });
    await restoreSession();
    const schedule = jest.spyOn(window, 'setTimeout');
    await initOnboardingTour(initLocalDemoUi());
    expect(demoButton('admin')).toBeNull();
    expect(demoButton('student')).toBeNull();
    expect(requests).toHaveBeenCalledTimes(1);
    expect(requests).toHaveBeenCalledWith('/api/auth/me', expect.objectContaining({ method: 'GET' }));
    expect(openTeacher).not.toHaveBeenCalled();
    expect(openCabinet).not.toHaveBeenCalled();
    expect(schedule).toHaveBeenCalledWith(expect.any(Function), 900);
});

test.each([
    ['/?demo=student', '/'],
    ['/demo=student?mode=free#editor', '/?mode=free#editor']
])('ссылка %s переключает администратора на демоученика', async (url, clean) => {
    window.history.replaceState(null, '', url);
    const requests = mockDemoServer({
        user: { id: 'admin', login: 'demo.admin', role: 'admin', fullName: 'Алексей Белов' }, localDemo: true
    }, () => Response.json({ user: { id: 'student', login: 'demo.student02', role: 'student', fullName: 'Ученик' } }));
    await restoreSession();
    expect(demoButton('student')?.textContent).toBe('Войти как ученик');
    await expect(initLocalDemoUi()).resolves.toBe(true);
    expect(openCabinet).toHaveReturnedWith('demo.student02');
    expect(openTeacher).not.toHaveBeenCalled();
    expect(window.location.href).toBe('http://localhost' + clean);
    expect(requests).toHaveBeenLastCalledWith('/api/auth/login', expect.objectContaining({
        method: 'POST', body: JSON.stringify({ login: 'demo.student02', password: 'Pioneer-demo-2026', viewport: { width: 1024, height: 768 } })
    }));
    expect(demoButton('student')?.textContent).toBe('Открыть кабинет ученика');
    demoButton('student')?.click();
    await tick();
    expect(openCabinet).toHaveBeenCalledTimes(2);
    expect(requests).toHaveBeenCalledTimes(2);
});

test('локальная ссылка открывает администратора, а кнопка переключает на учителя с обычным входом', async () => {
    window.history.replaceState(null, '', '/?mode=free&demo=admin');
    const requests = mockDemoServer({ user: null, localDemo: true }, data => {
        const role = data.login === 'demo.admin' ? 'admin' : 'teacher';
        return Response.json({ user: { id: role, login: data.login, role, fullName: role } });
    });
    await restoreSession();
    const schedule = jest.spyOn(window, 'setTimeout');
    await initOnboardingTour(initLocalDemoUi());
    expect(openTeacher).toHaveNthReturnedWith(1, 'admin');
    expect(schedule).not.toHaveBeenCalledWith(expect.any(Function), 900);
    expect(window.location.search).toBe('?mode=free');
    expect(demoButton('teacher')?.textContent).toBe('Войти как учитель');
    demoButton('teacher')?.click();
    await tick();
    expect(openTeacher).toHaveNthReturnedWith(2, 'teacher');
    expect(requests).toHaveBeenLastCalledWith('/api/auth/login', expect.objectContaining({
        method: 'POST', body: JSON.stringify({ login: 'demo.teacher', password: 'Pioneer-demo-2026', viewport: { width: 1024, height: 768 } })
    }));
});

test('при ошибке входа видна возможность повторить попытку', async () => {
    window.history.replaceState(null, '', '/?demo=teacher');
    const login = jest.fn<() => Response>()
        .mockReturnValueOnce(Response.json({ error: 'Вход временно недоступен.' }, { status: 503 }))
        .mockReturnValueOnce(Response.json({ user: { id: 'teacher', login: 'demo.teacher', role: 'teacher', fullName: 'Учитель' } }));
    const requests = mockDemoServer({ user: null, localDemo: true }, login);
    await restoreSession();
    await initLocalDemoUi();
    expect(openPanel).toHaveBeenCalledWith('account-panel');
    expect(openTeacher).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('Вход временно недоступен.');
    expect(demoButton('teacher')?.disabled).toBe(false);
    expect(window.location.search).toBe('?demo=teacher');
    expect(requests.mock.calls.map(([url]) => url)).toEqual(['/api/auth/me', '/api/auth/login']);
    demoButton('teacher')?.click();
    await tick();
    expect(login).toHaveBeenCalledTimes(2);
    expect(openTeacher).toHaveReturnedWith('teacher');
});

test('кабинет демоучителя открывается после подтверждения новой версии политики', async () => {
    window.history.replaceState(null, '', '/?demo=teacher');
    const user = { id: 'teacher', login: 'demo.teacher', role: 'teacher' as const, fullName: 'Учитель', needsConsent: true };
    mockDemoServer({ user: null, localDemo: true }, () => Response.json({ user }));
    await restoreSession();
    await expect(initLocalDemoUi()).resolves.toBe(true);
    expect(openTeacher).not.toHaveBeenCalled();
    replaceUser({ ...user, needsConsent: false });
    expect(openTeacher).toHaveReturnedWith('teacher');
    replaceUser({ ...user, needsConsent: false, fullName: 'Новое имя' });
    expect(openTeacher).toHaveBeenCalledTimes(1);
});
