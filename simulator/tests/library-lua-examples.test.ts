import { readFileSync } from 'node:fs';
import { beginLearningCapture, finishLearningCapture } from '../public/modules/core/learning-journal.js';
import { setupLuaSim } from './helpers/lua-sim-harness.js';

const droneId = 'lua_sim_harness';
const source = (file: string) => readFileSync('examples/' + file, 'utf8');

test('the example about a loop yields between its five steps', async () => {
    const sim = await setupLuaSim();
    const capture = beginLearningCapture(droneId);
    sim.run(source('04_language/lua_platform_infinite_loop.lua'), 6);
    const printed = finishLearningCapture(droneId, capture).filter(event => event.kind === 'print');
    expect(printed.map(event => event.text)).toEqual(['Шаг 1', 'Шаг 2', 'Шаг 3', 'Шаг 4', 'Шаг 5']);
    expect(printed.map(event => Math.round(event.time))).toEqual([0, 1, 2, 3, 4]);
});

test.each([
    '03_rc_control/example_rc8channel_test.lua',
    '06_missions/missions_rc_initiation.lua'
])('%s waits for SwA and flies the route once', async file => {
    const sim = await setupLuaSim();
    const events = sim.run(source(file), 80, {
        onStep: (time, api) => api.setRcSwitch(8, time < 5 ? 1000 : 1800)
    });
    const phases = events.filter(event => event.what.startsWith('fsm '));
    const route = events.filter(event => event.what.startsWith('goto '));
    expect(phases.filter(event => event.what === 'fsm PREFLIGHT')).toEqual([
        { t: expect.any(Number), what: 'fsm PREFLIGHT' }
    ]);
    expect(phases[0].t).toBeGreaterThanOrEqual(5);
    expect(route.map(event => event.what)).toEqual(['goto 0,2,1', 'goto 0,1,1', 'goto 0,2,1', 'goto 0,1,1']);
    expect(phases.at(-1)?.what).toBe('fsm IDLE');
    expect(events.some(event => event.what.startsWith('stopped'))).toBe(false);
});
