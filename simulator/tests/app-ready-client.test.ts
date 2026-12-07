/**
 * Время загрузки страницы и события журнала посещений, которые уходят и в долговую обезличенную метрику
 * (metrics.jsonl): по ним видно из месяца в месяц свободный полёт, открытые разделы, скорость загрузки и ошибки.
 */
import { jest } from '@jest/globals';
import { flushMetrics, restoreSession, trackEvent } from '../public/modules/learning/account.js';
import { markAppReady } from '../public/modules/learning/app-ready.js';
import { recordSimulatorAction } from '../public/modules/learning/guest-diagnostics.js';
import { recordGuestError } from '../public/modules/learning/guest-errors.js';
import { bodies, requests, setUpVisitTest } from './helpers/visit-client.js';

setUpVisitTest();

type Metric = { name: string; track?: string; detail?: string };
/** События, ушедшие в метрику начиная с `from`-го запроса. Очередь отправляет и забирает сам модуль, таймер окна в тесте не идёт. */
const metricEvents = (from = 0) => requests.mock.calls.slice(from).filter(([path]) => path === '/api/metrics')
    .flatMap(([, init]) => (JSON.parse(String(init?.body)).events as Metric[]));
const journal = () => bodies().flatMap(batch => batch.events);

test('страница, готовая до начала визита, сообщает время загрузки первым событием визита', async () => {
    markAppReady(4321);
    await restoreSession();
    expect(journal().map(event => [event.name, event.detail])).toEqual([['session_start', undefined], ['app_ready', '4321']]);
    flushMetrics();
    expect(metricEvents().map(event => [event.name, event.detail])).toEqual([['app_ready', '4321'], ['session_start', 'guest']]);
});

test('запуски программ, открытые разделы и ошибки уходят и в журнал, и в метрику — по одному разу', async () => {
    flushMetrics(); // Время загрузки уже отправлено: одного раза на загрузку страницы достаточно.
    const delivered = requests.mock.calls.length;
    await restoreSession();
    recordSimulatorAction('program_run', 'python-sdk2');
    recordSimulatorAction('program_stop', 'blocks-bricks');
    document.querySelector('button')!.click();
    recordGuestError('runtime', { message: 'WebGL private' });
    trackEvent('quest_open', { track: 'lua', questId: 'mission-1' });
    flushMetrics();
    expect(metricEvents(delivered).map(event => [event.name, event.track, event.detail])).toEqual([
        ['session_start', undefined, 'guest'],
        ['program_run', 'sdk2', undefined], ['program_stop', 'bricks', undefined],
        ['feature_use', undefined, 'examples'], ['error', undefined, 'runtime.webgl'], ['quest_open', 'lua', undefined]
    ]);
    expect(journal().map(event => event.name)).toEqual(['session_start']);
    // Журнал отправляет пакет через три секунды после события.
    await jest.advanceTimersByTimeAsync(3100);
    expect(journal().map(event => event.name)).toEqual(['session_start', 'program_run', 'program_stop', 'feature_use', 'error', 'quest_open']);
    expect(JSON.stringify(requests.mock.calls.map(([, init]) => init?.body))).not.toContain('private');
});
