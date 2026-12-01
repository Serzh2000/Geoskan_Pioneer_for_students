import { nearbyWalkSlots, pedestriansAtHour } from '../public/modules/environment/kudrovo/street-population.js';
import type { StreetWalk } from '../public/modules/environment/kudrovo/footpaths.js';

test('the game clock wraps continuously and budgets about half an hour of walking per resident per day', () => {
    let walking = 0;
    for (let hour = 0; hour < 24; hour++) walking += (pedestriansAtHour(hour) + pedestriansAtHour(hour + 1)) / 2;
    expect(walking * 60 / 100000).toBeCloseTo(29.08, 2);
    expect(pedestriansAtHour(23.5)).toBe(pedestriansAtHour(-.5));
    expect(pedestriansAtHour(3)).toBeLessThan(pedestriansAtHour(12) / 10);
});

test('render candidates scale with pavement length and time, and stay the same when revisiting a street', () => {
    const walks: StreetWalk[] = Array.from({length:1600}, (_, i) => ({
        points:[[0,i % 80],[80,i % 80]], length:80, metres:[0,80], park:false,
    }));
    const visit = nearbyWalkSlots([], walks);
    const count = (hour: number, x = 0) => {
        let total = 0;
        visit(x, 0, 100, slot => {
            if (slot.threshold <= pedestriansAtHour(hour)) total += slot.group!.members.length;
        });
        return total;
    };
    expect(count(18)).toBeGreaterThan(3900);
    expect(count(18)).toBeLessThan(4650);
    expect(count(12)).toBeGreaterThan(count(3) * 10);
    expect(count(18, 10000)).toBe(0);
    expect(count(18)).toBe(count(42));
});
