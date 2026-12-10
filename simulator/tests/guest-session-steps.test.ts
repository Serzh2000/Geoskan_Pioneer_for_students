import { expect, test } from '@jest/globals';
import { exampleName, lineDiff, offset, programRuns, sessionSteps, type Step } from '../public/modules/learning/guest-session-steps.js';

const start = 1_000_000;
const steps: Step[] = [
    { seq: 1, at: start, name: 'page_open', detail: 'simulator' },
    { seq: 2, at: start + 5_000, name: 'example_open', track: 'lua', detail: '02_sensors/example_get_accel.lua' },
    { seq: 3, at: start + 9_000, name: 'program_run', track: 'lua' },
    { seq: 4, at: start + 10_000, name: 'program_ready', track: 'lua', detail: '4200' },
    { seq: 5, at: start + 40_000, name: 'program_stop', track: 'lua' },
    { seq: 6, at: start + 50_000, name: 'program_run', track: 'lua' },
    { seq: 7, at: start + 51_000, name: 'script_error', track: 'lua', detail: 'lua.syntax.other' },
    { seq: 8, at: start + 90_000, name: 'quest_open', track: 'blocks', questId: 'bk-takeoff-land' },
    { seq: 9, at: start + 100_000, name: 'program_run', track: 'blocks' }
];

test('источник запуска берётся из последнего открытого примера или миссии, повтор и ошибка помечаются', () => {
    const runs = programRuns(steps);
    expect(runs.map(run => [run.source.kind, run.source.again, run.state])).toEqual([['example', false, 'ok'], ['example', true, 'error'], ['mission', false, 'idle']]);
    expect(runs[0].prepareMs).toBe(4200);
    expect(runs[0].stopped).toBe(start + 40_000);
    expect(exampleName('02_sensors/example_get_accel.lua')).toBe('sensors · get accel');
    expect(offset(start + 125_000, start)).toBe('+2:05');
});

test('шаги посещения: плитки, карточки запусков, экранирование и пустой случай', () => {
    const html = sessionSteps(steps, start, (_track, id) => `<b>${id}</b>`);
    expect(html).toContain('Запуск 3');
    expect(html).toContain('&lt;b&gt;bk-takeoff-land&lt;/b&gt;');
    expect(html).toContain('Код сохраняется только у посетителей без входа');
    expect(sessionSteps([{ seq: 1, at: start, name: 'page_open' }], start)).toContain('не запускали');
});

test('код запуска показывается с разницей к прошлому, строка ошибки подсвечена, без кода — пометка', () => {
    const events: Step[] = [
        { seq: 1, at: start, name: 'program_run', track: 'lua', code: 'a = 1\nb = 2\nc = <3>' },
        { seq: 2, at: start + 1000, name: 'script_error', track: 'lua', detail: 'lua.syntax.other', line: 3 },
        { seq: 3, at: start + 60_000, name: 'program_run', track: 'lua', code: 'a = 1\nb = 2\nc = 3\nd = 4' },
        { seq: 4, at: start + 90_000, name: 'program_run', track: 'lua' }
    ];
    const runs = programRuns(events);
    expect(runs[1]).toMatchObject({ changed: true, added: [3, 4], removed: 1, fresh: true });
    expect(runs[2]).toMatchObject({ fresh: false, code: 'a = 1\nb = 2\nc = 3\nd = 4' });
    expect(lineDiff('x\ny', 'y\nz')).toEqual({ added: [2], removed: 1 });
    const html = sessionSteps(events, start);
    expect(html).toContain('data-error data-n="3"');
    expect(html).toContain('c = &lt;3&gt;');
    expect(html).toContain('+2 −1');
    expect(html).toContain('Код не менялся с прошлого запуска');
    expect(sessionSteps([{ seq: 1, at: start, name: 'program_run', track: 'lua' }], start)).toContain('не сохранён');
});
