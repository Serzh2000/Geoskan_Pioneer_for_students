import { ACADEMY_STALL_MS, inactivityClock, stalledRunDiagnostic } from '../public/modules/ui/mission-guide/evaluation/text/index.js';

it('saves the observed phase and altitude when there is no progress', () => {
    expect(stalledRunDiagnostic(20, { fsmState: 'FLYING_HOVER', pos: { z: 2.996 } }).title)
        .toBe('Нет прогресса 20 с · Удержание позиции, 3 м');
});

it('ignores a suspended renderer during hover but keeps time observed on either side', () => {
    const clock = inactivityClock(42_000);
    expect(clock(42_500)).toBe(500);
    expect(clock(64_500)).toBe(500);
    expect(clock(65_500)).toBe(1500);
    expect(clock(120_000)).toBe(1500);
});

it.each([100, 1000])('still detects a stuck program at a polling interval of %i ms', interval => {
    const clock = inactivityClock(0);
    for (let now = 0; now < ACADEMY_STALL_MS; now += interval) {
        expect(clock(now)).toBeLessThan(ACADEMY_STALL_MS);
    }
    expect(clock(ACADEMY_STALL_MS)).toBe(ACADEMY_STALL_MS);
});
