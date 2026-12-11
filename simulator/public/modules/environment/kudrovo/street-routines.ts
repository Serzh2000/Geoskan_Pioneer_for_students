import type { AtmosphereState } from '../../world/atmosphere-model.js';
import type { CivilianSex } from '../../world/person-appearance.js';
import type { BodyProfile } from '../../world/person-model.js';
import { pointOnWalk, type StreetWalk } from './footpaths.js';
import { easeTurn, type PedestrianTurn } from '../../world/pedestrian-turn.js';

type Activity = 'resident' | 'stroller' | 'school' | 'family' | 'couple' | 'runner' | 'shopping' | 'phone' | 'look'
    | 'dog' | 'parcel' | 'photo' | 'bicycle' | 'scooter' | 'cane';
export type StreetResident = { profile: BodyProfile; sex: CivilianSex; identity: number };
export type Outing = { activity: Activity; members: StreetResident[]; speed: number; pause: number; stop?: { fraction: number; seconds: number } };
export type SchoolPeriod = 'outbound' | 'return' | 'closed';

function variation(seed: number, salt: number) {
    let value = Math.imul((seed | 0) ^ salt, 0x85ebca6b);
    value = Math.imul(value ^ (value >>> 13), 0xc2b2ae35);
    return ((value ^ (value >>> 16)) >>> 0) / 0x100000000;
}

function member(seed: number, profile: BodyProfile, second = false): StreetResident {
    const n = Math.floor(variation(seed, 733) * 20);
    const ordinal = second ? (n + 1 + Math.floor(variation(seed, 1187) * 19)) % 20 : n;
    return { profile, sex: ordinal < 10 ? 'female' : 'male', identity: ordinal % 10 };
}

function outing(seed: number, activity: Activity, members: StreetResident[]): Outing {
    const first = members[0].profile;
    let low = 1.14, high = 1.68;
    if (activity === 'runner') { low = 2.48; high = 3.08; }
    else if (activity === 'shopping' || activity === 'parcel') { low = 1.02; high = 1.35; }
    else if (activity === 'dog') { low = .98; high = 1.48; }
    else if (activity === 'cane') { low = .78; high = 1.16; }
    else if (activity === 'stroller') { low = .96; high = 1.32; }
    else if (first === 'Elder') { low = .86; high = 1.42; }
    else if (first === 'Child') { low = .94; high = 1.34; }
    else if (first === 'Schoolkid' || activity === 'school') { low = 1.08; high = 1.48; }
    else if (members.length > 1) { low = 1.08; high = 1.52; }
    const speed = low + (high - low) * variation(seed, 3919);
    const social = members.length > 1 || activity === 'stroller';
    const pause = social ? 2.8 + 3.8 * variation(seed, 7727) : 1.35 + 2.8 * variation(seed, 7727);
    const stop = ['phone', 'look', 'photo', 'dog'].includes(activity) ?
        { fraction: .3 + .4 * variation(seed, 5051), seconds: 4.5 + 5 * variation(seed, 8111) } : undefined;
    return { activity, members, speed, pause, stop };
}

// 71 fictional outings carry 100 residents. Counts are by people, including both
// companions. A block permutation interleaves the cast without consuming a global RNG.
const cast: readonly [number, Activity, BodyProfile, BodyProfile?][] = [
    [5, 'runner', 'Adult'], [7, 'shopping', 'Adult'], [3, 'phone', 'Adult'], [2, 'look', 'Adult'],
    [6, 'resident', 'Adult'], [3, 'dog', 'Adult'], [2, 'parcel', 'Adult'], [2, 'photo', 'Adult'],
    [1, 'bicycle', 'Adult'], [1, 'scooter', 'Adult'], [8, 'couple', 'Adult', 'Adult'],
    [7, 'family', 'Child', 'Adult'], [5, 'family', 'Schoolkid', 'Adult'],
    [4, 'resident', 'Schoolkid', 'Teen'], [1, 'resident', 'Schoolkid', 'Schoolkid'],
    [2, 'resident', 'Teen'], [1, 'resident', 'Teen', 'Teen'],
    [7, 'resident', 'Elder'], [1, 'cane', 'Elder'], [3, 'couple', 'Elder', 'Elder'],
];
const castSlots = cast.flatMap(group => Array.from({ length: group[0] }, () => group));

/** Anonymous scene population. Its composition and pace take no map features, time or calendar. */
export function backgroundOuting(seed: number): Outing {
    const key = seed | 0, size = castSlots.length, block = Math.floor(key / size);
    const slot = ((key - block * size) * 29 + Math.floor(variation(block, 1999) * size)) % size;
    const [, activity, first, second] = castSlots[slot];
    const group = [member(key, first)];
    if (second) group.push(member(key, second, true));
    return outing(key, activity, group);
}

export function schoolPeriod({ mode, hour, season }: AtmosphereState): SchoolPeriod {
    if (mode === 'theme' || season === 'summer') return 'closed';
    if (hour >= 7 && hour < 10) return 'outbound';
    return hour >= 13 && hour < 17 ? 'return' : 'closed';
}

export function streetOuting(route: number, park: boolean, climate: AtmosphereState, period: SchoolPeriod): Outing | undefined {
    const hour = climate.mode === 'theme' ? 12 : climate.hour;
    const household = Math.floor(route / 4);
    // Keep the recurring story characters' original portraits when the crowd changes.
    const storyMember = (profile: BodyProfile, second = false): StreetResident => ({
        profile, sex: (route + Math.floor(household / 3) + household + Number(second)) % 2 ? 'female' : 'male',
        identity: (household * 7 + route + Number(second) * 3) % 10,
    });
    if (hour < 6 || hour >= 23) {
        return !park && route % 5 === 0 ? outing(route, 'resident', [storyMember('Adult')]) : undefined;
    }
    if (park && hour >= 17 && hour < 22) {
        const profile = route % 4 === 3 ? 'Elder' : 'Adult';
        return outing(route, 'couple', [storyMember(profile), storyMember(profile, true)]);
    }
    if (!park && route % 4 === 2 && period !== 'closed') {
        const companion: BodyProfile = ['Teen', 'Schoolkid', 'Adult'][household % 3] as BodyProfile;
        return outing(route, 'school', [storyMember('Schoolkid'), storyMember(companion, true)]);
    }
    if (hour >= 8 && hour < 20 && route % 4 === 1) {
        const parent = storyMember('Adult');
        parent.sex = route % 3 ? 'female' : 'male';
        return outing(route, 'stroller', [parent]);
    }
    if (park && hour >= 8 && hour < 18 && route % 2 === 0) {
        return outing(route, 'family', [storyMember('Child'), storyMember('Adult', true)]);
    }
    return backgroundOuting(route);
}

/** The school trip finishes once per school period, including when a camera leaves the district. */
export function outingPose(walk: StreetWalk, route: number, outing: Outing, time: number, period: SchoolPeriod, periodStart: number,
    background = false) {
    const speed = outing.speed;
    const first = walk.length * (outing.stop?.fraction ?? 1), rest = walk.length - first;
    const firstRamp = Math.min(.65, first / speed * .15), restRamp = Math.min(.65, rest / speed * .15);
    const firstTime = first / speed + firstRamp, wait = outing.stop?.seconds ?? 0;
    const duration = firstTime + wait + rest / speed + restRamp;
    const school = outing.activity === 'school';
    const pause = outing.pause;
    const elapsed = school ? Math.max(0, time - periodStart) + duration * ((route * 11) % 37) / 100 : Math.max(0, time) + route * 5 + 2;
    if (school && elapsed > duration) return;
    const leg = school ? 0 : Math.floor(elapsed / (duration + pause));
    const t = elapsed - leg * (duration + pause);
    const reversing = school ? period === 'return' : leg % 2 === 1;
    // Integrate a smooth acceleration from rest at both ends of each leg.
    const stopped = !!outing.stop && t >= firstTime && t < firstTime + wait;
    const second = !!outing.stop && t >= firstTime + wait;
    const ramp = second ? restRamp : firstRamp, segment = second ? rest : first;
    const partTime = second ? t - firstTime - wait : t, partDuration = segment / speed + ramp;
    const edge = Math.min(partTime, Math.max(0, partDuration - partTime), ramp);
    const uEdge = ramp ? edge / ramp : 0;
    const edgeDistance = speed * ramp * uEdge ** 3 * (1 - .5 * uEdge);
    const distance = (second ? first : 0) + (partTime < ramp ? edgeDistance :
        partTime >= partDuration - ramp ? segment - edgeDistance : speed * (partTime - ramp * .5));
    const pace = speed * uEdge * uEdge * (3 - 2 * uEdge);
    const focus = stopped ? Math.min(1, (t - firstTime) / .7, (firstTime + wait - t) / .7) : 0;
    const attention = focus * focus * (3 - 2 * focus);
    const along = reversing ? walk.length - distance : distance;
    const at = pointOnWalk(walk, along);
    const before = pointOnWalk(walk, Math.max(0, along - .7)), after = pointOnWalk(walk, Math.min(walk.length, along + .7));
    const tangent = Math.atan2(after.y - before.y, after.x - before.x);
    const forward = tangent + (reversing ? Math.PI : 0);
    // A long social pause includes a rest, not a six-second pirouette. Opposing
    // streams follow a continuous semicircle between the two sides of the path.
    const stroller = outing.activity === 'stroller';
    const radius = stroller ? .32 : background ? .24 : 0;
    const seconds = Math.min(pause, stroller ? 2.05 : Math.min(1.85, 1.18 + .46 / speed));
    const u = Math.max(0, Math.min(1, (t - duration - (pause - seconds) / 2) / seconds));
    const turning = u > 0 && u < 1;
    const turn: PedestrianTurn | undefined = turning ? { angle: Math.PI, progress: u, radius } : undefined;
    const rotation = Math.PI * easeTurn(u);
    const heading = forward + rotation;
    at.x += radius * Math.sin(heading);
    at.y -= radius * Math.cos(heading);
    const covered = leg * (walk.length + Math.PI * radius) + distance + radius * rotation;
    const cornerPace = turning ? radius * Math.PI * 6 * u * (1 - u) / seconds : pace;
    return { ...at, heading, pathHeading: tangent, covered, turn, turning, stopped, attention, speed: cornerPace };
}
