import { backgroundOuting, outingPose } from '../public/modules/environment/kudrovo/street-routines.js';
import type { StreetWalk } from '../public/modules/environment/kudrovo/footpaths.js';

const walk: StreetWalk = { points: [[0,0],[90,0]], metres: [0,90], length: 90, park: false };

test('anonymous background counts partners and dependants individually and keeps each seeded outing stable', () => {
    const groups = Array.from({ length: 710 }, (_, seed) => backgroundOuting(seed));
    const people = groups.flatMap(group => group.members);
    const count = (profile: string) => people.filter(person => person.profile === profile).length;
    expect(people).toHaveLength(1000);
    expect(count('Child') + count('Schoolkid')).toBe(180);
    expect(count('Teen')).toBe(80);
    expect(count('Adult')).toBe(600);
    expect(count('Elder')).toBe(140);
    expect(groups.some(group => group.activity === 'couple' && group.members.every(person => person.profile === 'Adult'))).toBe(true);
    expect(groups.some(group => group.members.length === 1 && group.members[0].profile === 'Adult')).toBe(true);
    for (const [i, group] of groups.entries()) {
        expect(backgroundOuting(i)).toEqual(group);
        if (group.members[0].profile === 'Child') expect(group.members.some(person => person.profile === 'Adult')).toBe(true);
    }
});

test('both generations have a spread of walking speeds, overlapping brisk elders and relaxed adults', () => {
    const groups = Array.from({ length: 710 }, (_, seed) => backgroundOuting(seed)).filter(group => group.members.length === 1);
    const speeds = (profile: string) => groups.filter(group => group.members[0].profile === profile).map(group => group.speed);
    const adult = speeds('Adult'), elder = speeds('Elder');
    const mean = (values: number[]) => values.reduce((a,b) => a+b, 0) / values.length;
    expect(mean(adult) - mean(elder)).toBeGreaterThan(.13);
    expect(Math.max(...elder)).toBeGreaterThan(Math.min(...adult) + .1);
    for (const range of [adult, elder]) {
        expect(Math.max(...range) - Math.min(...range)).toBeGreaterThan(.35);
    }
    const pauses = groups.map(group => group.pause);
    expect(Math.max(...pauses) - Math.min(...pauses)).toBeGreaterThan(2);
});

test('a group slows to an immobile turnaround and accelerates smoothly in the opposite direction', () => {
    const group = Array.from({ length: 71 }, (_, i) => backgroundOuting(i))
        .find(outing => outing.activity === 'resident' && outing.members.length === 1)!;
    const at = (time: number) => outingPose(walk, 0, group, time, 'closed', 0)!;
    const arrival = walk.length / group.speed + .65 - 2, departure = arrival + group.pause;
    const dt = .02;
    expect(at(11).x - at(10).x).toBeCloseTo(group.speed);
    expect(at(arrival).x).toBeCloseTo(90, 8);
    expect(at(arrival + group.pause / 2).x).toBeCloseTo(90, 8);
    expect(at(departure).covered).toBeCloseTo(at(arrival).covered, 8);
    expect((at(arrival).x - at(arrival - dt).x) / dt).toBeLessThan(.02);
    expect((at(departure).x - at(departure + dt).x) / dt).toBeLessThan(.02);
    expect(at(departure + 2).x).toBeLessThan(89);
});
