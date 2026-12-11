import { pointOnWalk, type StreetWalk } from './footpaths.js';
import type { Bounds } from './spatial.js';
import { backgroundOuting, type Outing } from './street-routines.js';

// Fictional weekday for 100,000 residents. These control points set the city's
// walking-minutes budget; they contain no household or individual timetable.
const dailyWalkers = [[0, 420], [3, 120], [5, 180], [7, 2400], [9, 3500],
    [11, 2300], [14, 2400], [16, 3000], [18, 4300], [20, 3000], [22, 1300], [24, 420]];
const mappedWalkableMetres = 128314;
const peak = 4300;
const meanGroupSize = 100 / 71;

export function pedestriansAtHour(hour: number) {
    const h = ((hour % 24) + 24) % 24;
    for (let i = 1; i < dailyWalkers.length; i++) {
        const [end, b] = dailyWalkers[i], [start, a] = dailyWalkers[i-1];
        if (h <= end) return a + (b-a) * (h-start) / (end-start);
    }
    return dailyWalkers[0][1];
}

type WalkSlot = { walk: StreetWalk; seed: number; threshold: number; group?: Outing };
const cellSize = 128;
function roll(seed: number) {
    const n = Math.imul(seed ^ (seed >>> 16), 0x45d9f3b);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

/** Unmapped or unsuitable pavements do not export their population to other streets. */
function indexWalkSlots(households: readonly StreetWalk[], pavements: readonly StreetWalk[], seedOffset: number) {
    const cells = new Map<string, WalkSlot[]>();
    let longest = 0;
    function add(slot: WalkSlot) {
        const middle = pointOnWalk(slot.walk, slot.walk.length / 2);
        const key = Math.floor(middle.x / cellSize) + ',' + Math.floor(middle.y / cellSize);
        const cell = cells.get(key) ?? [];
        cell.push(slot);
        cells.set(key, cell);
        longest = Math.max(longest, slot.walk.length);
    }
    households.forEach((walk, i) => add({ walk, seed:i, threshold:0 }));
    let seed = seedOffset + households.length + 100;
    for (const walk of pavements) {
        const expected = walk.length * peak / (mappedWalkableMetres * meanGroupSize);
        // Stagger the first and last fractional group as well as the time each
        // group becomes active. Short path fragments thus keep their proper weight.
        const fraction = roll(Math.imul(++seed, 1664525));
        for (let n = 0; n + fraction < expected; n++) {
            const id = ++seed;
            const group = backgroundOuting(id);
            const family = group.members.some(m => m.profile === 'Child' || m.profile === 'Schoolkid');
            const threshold = Math.max(family ? 500 : 0, (n + fraction) / expected * peak);
            add({ walk, seed:id, group, threshold });
        }
    }
    return function visit(x: number, y: number, radius: number, callback: (slot: WalkSlot) => void) {
        const search = radius + longest / 2;
        const right = Math.floor((x+search)/cellSize), top = Math.floor((y+search)/cellSize);
        for (let i = Math.floor((x-search)/cellSize); i <= right; i++) {
            for (let j = Math.floor((y-search)/cellSize); j <= top; j++) {
                cells.get(i + ',' + j)?.forEach(callback);
            }
        }
    };
}

/** Share one population budget across the permanent district and any streamed pavements.
 * The tile index, not completion order of network requests, determines each resident's identity. */
export function nearbyWalkSlots(households: readonly StreetWalk[], pavements: readonly StreetWalk[]) {
    const district = indexWalkSlots(households, pavements, 0);
    const sections = new Set<typeof district>();
    function addPavements(id: number, bounds: Bounds, build: () => StreetWalk[]) {
        let lookup: typeof district | undefined;
        const section: typeof district = (x, y, range, callback) => {
            if (x + range < bounds[0] || y + range < bounds[1] || x - range > bounds[2] || y - range > bounds[3]) return;
            lookup ??= indexWalkSlots([], build(), (id + 1) * 65536);
            lookup(x, y, range, callback);
        };
        sections.add(section);
        return () => { sections.delete(section); };
    }
    const visit: typeof district = (x, y, range, callback) => {
        district(x, y, range, callback);
        for (const section of sections) section(x, y, range, callback);
    };
    return Object.assign(visit, { addPavements });
}
