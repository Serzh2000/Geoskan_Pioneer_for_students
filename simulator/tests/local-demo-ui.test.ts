import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
// @ts-expect-error jsdom is used by the project's DOM tests without @types/jsdom.
import { JSDOM } from 'jsdom';
import { getUser, restoreSession } from '../public/modules/learning/account.js';
import { initAccountUi, initLocalDemoUi } from '../public/modules/learning/account-ui.js';
import { initOnboardingTour } from '../public/modules/ui/onboarding-tour.js';

let dom: InstanceType<typeof JSDOM>;
let originalWindow: PropertyDescriptor | undefined;
let originalDocument: PropertyDescriptor | undefined;
let originalStorage: PropertyDescriptor | undefined;
const openTeacher = jest.fn(() => getUser()?.role);
const openPanel = jest.fn();
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const demoButton = (role: string) => document.querySelector<HTMLButtonElement>(`[data-demo-role="${role}"]`);

beforeEach(() => {
    originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
    originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    dom = new JSDOM('<div id="account-panel"><div id="account-host"></div></div>', { url: 'http://localhost/' });
    Object.defineProperty(globalThis, 'window', { configurable: true, value: dom.window });
    Object.defineProperty(globalThis, 'document', { configurable: true, value: dom.window.document });
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: dom.window.localStorage });
    dom.window.openPanel = openPanel;
    initAccountUi(document.getElementById('account-host')!, { openTeacher, openCabinet: jest.fn(), learnAsGuest: jest.fn() });
});

afterEach(() => {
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

test('публичный сервер игнорирует параметр демо и скрывает выбор ролей', async () => {
    window.history.replaceState(null, '', '/?demo=admin');
    const requests = jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ user: null }));
    await restoreSession();
    const schedule = jest.spyOn(window, 'setTimeout');
    await initOnboardingTour(initLocalDemoUi());
    expect(demoButton('admin')).toBeNull();
    expect(requests).toHaveBeenCalledTimes(1);
    expect(openTeacher).not.toHaveBeenCalled();
    expect(schedule).toHaveBeenCalledWith(expect.any(Function), 900);
});

test('локальная ссылка открывает администратора, а кнопка переключает на учителя с обычным входом', async () => {
    window.history.replaceState(null, '', '/?mode=free&demo=admin');
    const requests = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, options) => {
        if (url === '/api/auth/me') return Response.json({ user: null, localDemo: true });
        const data = JSON.parse(options?.body as string);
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
        method: 'POST', body: JSON.stringify({ login: 'demo.teacher', password: 'Pioneer-demo-2026' })
    }));
});

test('при ошибке входа видна возможность повторить попытку', async () => {
    window.history.replaceState(null, '', '/?demo=teacher');
    jest.spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(Response.json({ user: null, localDemo: true }))
        .mockResolvedValueOnce(Response.json({ error: 'Вход временно недоступен.' }, { status: 503 }));
    await restoreSession();
    await initLocalDemoUi();
    expect(openPanel).toHaveBeenCalledWith('account-panel');
    expect(openTeacher).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('Вход временно недоступен.');
    expect(demoButton('teacher')?.disabled).toBe(false);
    expect(window.location.search).toBe('?demo=teacher');
});
