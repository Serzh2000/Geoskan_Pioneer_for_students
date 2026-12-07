import { jest } from '@jest/globals';
// @ts-expect-error jsdom is supplied as a runtime dependency.
import { JSDOM } from 'jsdom';
import { flushMetrics } from '../../public/modules/learning/account.js';
import { stopDiagnostics } from '../../public/modules/learning/guest-diagnostics.js';

const pathname = '/api/guest-sessions';
const requests = jest.fn<typeof fetch>();
const user = { id: 'user', login: 'private.login', fullName: 'Private Name', role: 'student' };
const descriptors = new Map<string, PropertyDescriptor | undefined>();
let dom: InstanceType<typeof JSDOM>;
const session = { now: 0, signedIn: false };
const guestCalls = () => requests.mock.calls.filter(([path]) => path === pathname);
type Event = { seq: number; name: string; at: number; detail?: string; track?: string; questId?: string; template?: string };
type Batch = { sid: string; proof: string; activeSeconds: number; events: Event[] };
const bodies = (): Batch[] => guestCalls().map(([, init]) => JSON.parse(String(init?.body)));
const ok = (data: unknown) => new Response(JSON.stringify(data), { status: 200 });
const tick = () => new Promise(resolve => setImmediate(resolve));
const userCalls = () => requests.mock.calls.filter(([path]) => path === '/api/user-sessions');
const userBatches = (): Batch[] => userCalls().map(([, init]) => JSON.parse(String(init?.body)));
const authBody = (kind = 'login') => JSON.parse(String(requests.mock.calls.find(([path]) => path === '/api/auth/' + kind)?.[1]?.body));

const transferKey = 'pioneer.guestNavigation';

export function setUpVisitTest() {
    beforeEach(() => {
        jest.useFakeTimers({ doNotFake: ['setImmediate'] });
        dom = new JSDOM('<button id="open-example-wizard">Частное название</button>', {
            url: 'https://example.test/?invite=SecretToken#email', referrer: 'https://source.example:9000/private?key=secret', pretendToBeVisual: true
        });
        for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, fetch: requests })) {
            descriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
            Object.defineProperty(globalThis, key, { value, configurable: true });
        }
        session.now = 0;
        session.signedIn = false;
        jest.spyOn(window.performance, 'now').mockImplementation(() => session.now);
        jest.spyOn(document, 'hasFocus').mockReturnValue(true);
        requests.mockReset().mockImplementation(async path => {
            if (path === '/api/auth/me') return ok({ user: session.signedIn ? user : null });
            if (path === '/api/auth/login') { session.signedIn = true; return ok({ user }); }
            if (path === '/api/auth/logout') { session.signedIn = false; return ok({}); }
            return ok({});
        });
    });
    afterEach(() => {
        // Очередь метрики общая для всех проверок файла, а часы у каждой свои: номер её таймера в следующей проверке
        // может достаться отсрочке журнала. Отправляем остаток, пока часы прежние.
        flushMetrics();
        stopDiagnostics();
        dom.window.close();
        jest.useRealTimers();
        for (const [key, descriptor] of descriptors) {
            if (descriptor) Object.defineProperty(globalThis, key, descriptor);
            else Reflect.deleteProperty(globalThis, key);
        }
    });
}

export { dom, session, pathname, requests, user, guestCalls, bodies, ok, tick, userCalls, userBatches, authBody, transferKey };
