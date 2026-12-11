import { insidePolygon, seededRandom, type Point2 } from '../environment/training/geography.js';
import type { AtmosphereState } from './atmosphere-model.js';
import type { Pedestrian } from './pedestrians.js';
import type { Transit } from './transit.js';
import type { PointOfInterest, WalkNet } from './walknet.js';
import { SWING_TOP } from './people-places.js';
import { clipWalkStep } from './pedestrian-obstacles.js';
import { angleDiff, turnToward, TURN_RATE } from './walkers.js';

export type CityClimate = Pick<AtmosphereState, 'hour' | 'mode' | 'season' | 'weather'>;
export type Routine = 'school' | 'shop' | 'gas' | 'play' | 'stroller' | 'visit' | 'dog' | 'social' | 'jog' | 'bus' | 'resident';
export type MobileGear = 'DogSmall' | 'DogLarge' | 'Scooter' | 'Bicycle';
type Bench = Extract<PointOfInterest, { kind: 'bench' }>;
type Play = Extract<PointOfInterest, { kind: 'play' }>;
type Venue = Extract<PointOfInterest, { owner?: number }>;
type Activity = { key: string; site: Play; target: Point2; elapsed: number; duration: number; index: number; started?: boolean;
    descending?: boolean; kick?: { from: Point2; to: Point2; at: number } };
type Door = { goal: Venue; phase: 'enter' | 'inside' | 'leave'; time: number; cancelled?: boolean };
type Party = { members: Pedestrian[]; goal?: PointOfInterest; waitUntil?: number };
type CrossingUse = { zone: number; members: Pedestrian[]; entered: Set<number> };
export type Resident = {
    routine: Routine;
    home?: PointOfInterest;
    venue?: PointOfInterest;
    leg: 'home' | 'out' | 'return' | 'done';
    lastDay: number;
    schoolStart?: number;
    delay: number;
    mark: number;
    gear?: MobileGear;
    mounted?: boolean;
    gearPose?: Point2 & { heading: number; distance: number };
    rest?: number;
    activity?: Activity;
    door?: Door;
    bus?: number;
    queue?: number;
    alight?: Point2;
    recover?: Point2;
    swing?: number;
    party?: Party;
    loop?: { from: number; distance: number; target: number };
    bag?: boolean;
    playZ?: number;
    ball?: Point2;
    look: number;
    gesture: number;
    umbrella: boolean;
    phone: boolean;
    cancel?: boolean;
};

const dist = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);
const at = (p: Point2, q: Point2, t: number) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
const forward = (p: Point2, heading: number, length: number) => ({ x: p.x + Math.cos(heading) * length, y: p.y + Math.sin(heading) * length });
const isVenue = (p: PointOfInterest): p is Venue => p.kind === 'home' || p.kind === 'school' || p.kind === 'shop' || p.kind === 'gas';
const outside = (poly: Point2[], candidate: Point2, fallback: Point2) => insidePolygon(candidate, poly) ? candidate : fallback;
export const isDog = (gear?: MobileGear): gear is 'DogSmall' | 'DogLarge' => gear === 'DogSmall' || gear === 'DogLarge';
export const isRide = (gear?: MobileGear): gear is 'Scooter' | 'Bicycle' => gear === 'Scooter' || gear === 'Bicycle';

export class CityPeople {
    private readonly random: () => number;
    private readonly doors = new Map<number, number>();
    private readonly activities = new Map<string, number>();
    private readonly crossings = new Map<number, CrossingUse>();
    private readonly places = new Map<number, PointOfInterest[]>();
    private day = 0;
    time = 0;
    climate: CityClimate;

    constructor(readonly net: WalkNet, readonly peds: Pedestrian[], seed: number,
        readonly readClimate: () => CityClimate, readonly transit?: Transit) {
        this.climate = readClimate();
        this.random = seededRandom(seed ^ 0x54ca71);
        for (const place of net.pois) {
            const component = net.nodes[place.node].component, group = this.places.get(component) ?? [];
            group.push(place); this.places.set(component, group);
        }
    }

    private closest(from: number, kind: PointOfInterest['kind'], where: Point2): PointOfInterest | undefined {
        let best: PointOfInterest | undefined, distance = Infinity;
        for (const goal of this.places.get(this.net.nodes[from].component) ?? []) {
            if (goal.kind !== kind) continue;
            const d = dist(goal, where);
            if (d < distance) { distance = d; best = goal; }
        }
        return best;
    }

    attach(p: Pedestrian, from: number) {
        const r = this.random(), group = p.id % 12, child = p.profile === 'Child';
        const school = p.profile === 'Schoolkid' || p.profile === 'Teen';
        const routine: Routine = p.stroller ? 'stroller' : child ? 'play' : school ? 'school' :
            p.profile === 'Elder' ? 'visit' : p.jogger ? 'jog' : group <= 1 ? 'shop' : group === 2 ? 'gas' :
                group <= 4 ? 'dog' : group <= 6 && this.transit ? 'bus' : group <= 9 ? 'social' : 'resident';
        const home = this.closest(from, 'home', p);
        const day: Resident = { routine, home, leg: home && ['school', 'shop', 'gas'].includes(routine) ? 'home' : 'out',
            lastDay: -1, delay: 0, mark: 13 + r * 16, look: 0, gesture: 0,
            umbrella: r < .68, phone: r > .77 };
        const origin = home ?? p;
        if (routine === 'school') day.venue = this.closest(from, 'school', origin);
        if (routine === 'school' && this.schoolHour(true)) day.schoolStart = this.day;
        if (routine === 'shop' || routine === 'gas') day.venue = this.closest(from, routine, origin) ??
            this.closest(from, routine === 'shop' ? 'gas' : 'shop', origin);
        if (routine === 'play') {
            day.venue = this.closest(from, 'play', p);
            if (r < .25) day.gear = 'Scooter';
            else if (r < .44) day.gear = 'Bicycle';
        }
        if (routine === 'dog') day.gear = r < .55 ? 'DogSmall' : 'DogLarge';
        if (day.gear) day.gearPose = { ...forward(p, p.heading - Math.PI / 2, .54), heading: p.heading, distance: 0 };
        p.day = day;
    }

    /** Cohorts share a school and a goal. They rendezvous at natural junctions on the walking graph. */
    formParties() {
        const available = this.peds.filter(p => p.day &&
            (p.day.routine === 'social' || p.day.routine === 'school' || p.day.routine === 'visit' || p.day.routine === 'stroller'));
        for (const p of available) {
            const day = p.day!;
            if (day.party) continue;
            const from = this.net.nodes[p.path[0]], members = [p];
            for (const other of available) {
                if (other === p || other.day!.party || other.day!.routine !== day.routine ||
                    this.net.nodes[other.path[0]].component !== from.component || dist(other, p) > (day.routine === 'social' ? 100 : 35) ||
                    (day.routine === 'school' && other.day!.venue?.node !== day.venue?.node)) continue;
                members.push(other);
                if (members.length >= (day.routine === 'school' ? 3 : 2)) break;
            }
            if (members.length >= 2) {
                const party: Party = { members };
                for (const member of members) member.day!.party = party;
            }
        }
    }

    begin(dt: number) {
        this.time += dt;
        const climate = this.readClimate();
        if (this.climate.hour > 21 && climate.hour < 3) this.day++;
        const wasOpen = this.schoolHour(true);
        this.climate = climate;
        if (!wasOpen && this.schoolHour(true)) for (const p of this.peds) {
            if (p.day?.routine === 'school') p.day.schoolStart = this.day;
        }
    }

    schoolHour(outbound: boolean): boolean {
        const { mode, hour } = this.climate;
        return mode === 'theme' ? outbound : outbound ? hour >= 7 + 20 / 60 && hour < 8.5 : hour >= 12.5;
    }

    goal(p: Pedestrian, from: number, seatFree: (bench: Bench) => boolean): PointOfInterest | undefined {
        const day = p.day!;
        const { routine, home, venue, party } = day;
        if (p.stroller && p.parked) return undefined;
        if (routine === 'school' || routine === 'shop' || routine === 'gas') {
            if (day.leg === 'done' && (routine === 'school' ? day.lastDay !== this.day : this.time >= day.delay)) day.leg = 'home';
            if (venue && day.leg === 'home') return home;
            if (day.leg === 'return') return home;
            if (venue && day.leg === 'out' && (routine !== 'school' || day.schoolStart === this.day && day.lastDay !== this.day)) return venue;
            return undefined;
        }
        if (routine === 'play' && day.delay <= this.time && (this.climate.mode === 'theme' || this.climate.hour >= 8 && this.climate.hour < 20)) return venue;
        if (routine === 'bus' && this.transit && day.delay <= this.time) {
            return (this.places.get(this.net.nodes[from].component) ?? []).find(goal => goal.kind === 'stop' && goal.stop !== undefined &&
                goal.node !== from && this.transit!.stops.has(goal.stop));
        }
        const pool = this.places.get(this.net.nodes[from].component) ?? [];
        if (routine === 'social' && party && this.climate.mode === 'clock') {
            if (this.climate.hour < 17 || this.climate.hour >= 22) {
                party.goal = undefined;
                party.waitUntil = undefined;
                day.loop = undefined;
                return home;
            }
            const companion = party.members.find(member => member !== p)!;
            if (party.goal?.node === from) {
                party.waitUntil ??= this.time + 50;
                if (dist(companion, p) > 2.4 && this.time < party.waitUntil) return party.goal;
                party.waitUntil = undefined;
            }
            if (!party.goal) {
                const scenic = pool.filter(place => place.kind === 'park' && place.scenic && place.node !== from);
                party.goal = scenic.sort((a, b) => dist(a, p) + dist(a, companion) - dist(b, p) - dist(b, companion))[0];
                if (party.goal) return party.goal;
            }
        }
        if ((routine === 'stroller' || routine === 'visit') &&
            (routine === 'visit' || day.loop && p.distance - day.loop.distance >= day.loop.target)) {
            const where = routine === 'visit' ? home ?? p : p;
            const seat = pool.filter((c): c is Bench => c.kind === 'bench' && c.node !== from && seatFree(c))
                .sort((a, b) => dist(a, where) - dist(b, where))[0];
            if (seat) {
                if (party?.goal?.kind === 'bench') return pool.find(c => c.kind === 'bench' && c.node === party.goal?.node && c !== party.goal && seatFree(c)) ?? seat;
                if (party) party.goal = seat;
                return seat;
            }
        }
        if (routine === 'dog' || routine === 'jog' || routine === 'stroller' || routine === 'social') {
            if (routine === 'jog' && this.climate.mode === 'clock' && (this.climate.hour < 6 || this.climate.hour >= 9) && !day.loop) {
                return home;
            }
            if (party?.goal && party.goal.kind !== 'bench' && party.goal.node !== from) return party.goal;
            if (!day.loop) day.loop = { from, distance: p.distance, target: routine === 'jog' ? 150 + this.random() * 200 :
                routine === 'dog' ? 80 + this.random() * 100 : 60 + this.random() * 80 };
            if (p.distance - day.loop.distance >= day.loop.target && routine !== 'stroller') {
                const origin = this.net.nodes[day.loop.from];
                if (day.loop.from !== from && !origin.adj.some(e => e.crossing >= 0)) return { kind: 'park', node: day.loop.from, x: origin.x, y: origin.y };
                day.loop = undefined;
            }
            const parks = pool.filter((place): place is Extract<PointOfInterest, { kind: 'park' }> =>
                place.kind === 'park' && place.node !== from && dist(place, p) < 90);
            const green = parks.filter(park => park.scenic);
            const options = green.length ? green : parks;
            const next = options[Math.floor(this.random() * options.length)];
            if (party) party.goal = next;
            return next;
        }
        return undefined;
    }

    arrive(p: Pedestrian, goal: PointOfInterest | null): boolean {
        const day = p.day!;
        if (!goal) return false;
        if (goal.kind === 'park' && day.routine === 'social' && day.party && this.climate.mode === 'clock') {
            p.timer = 1.8;
            return true;
        }
        if (goal.kind === 'play') {
            const { playground } = goal;
            const choice = [p.id % (playground.activities.length + 1), ...playground.activities.keys()];
            const index = choice.find(i => !this.activities.has(playground.id + ':' + i));
            if (index === undefined) { p.timer = 1.5; return true; }
            const key = playground.id + ':' + index, equipment = playground.activities[index];
            const weather = this.climate.weather === 'rain' ? .55 : 1;
            const target = equipment ?? playground.center;
            this.activities.set(key, p.id);
            day.activity = { key, site: goal, index, target, elapsed: 0,
                duration: weather * (equipment?.kind === 'swing-seat' ? 12 + this.random() * 13 :
                    equipment?.kind === 'sandbox' ? 8 + this.random() * 12 : 10 + this.random() * 6) };
            day.mounted = false;
            return true;
        }
        if (goal.kind === 'bench' && (day.routine === 'visit' || day.routine === 'stroller')) {
            p.timer = 30 + this.random() * 60;
            if (day.routine === 'stroller') day.loop = undefined;
            return true;
        }
        if (isVenue(goal) && goal.door && !p.stroller) {
            day.door = { goal, phase: 'enter', time: 0 };
            return true;
        }
        if (goal.kind === 'stop' && day.routine === 'bus' && goal.stop !== undefined && this.transit && day.delay <= this.time) {
            const to = [...this.transit.stops.keys()].find(stop => stop !== goal.stop);
            const stop = this.transit.stops.get(goal.stop);
            if (stop && to !== undefined && this.transit.join(goal.stop, { id: p.id, to,
                ready: door => dist(p, door) < .24,
                board: bus => { day.bus = bus; day.queue = undefined; p.visible = false; p.state = 'inside'; },
                leave: (destination, door) => {
                    day.bus = undefined; day.delay = this.time + 50;
                    p.x = door.x; p.y = door.y; p.heading = door.heading - Math.PI / 2; day.alight = destination.platform;
                    p.path = [destination.node]; p.edges = []; p.i = 0; p.u = p.ox = p.oy = 0;
                    p.goal = null; p.state = 'dwell'; p.visible = true; p.timer = 1.2;
                },
            })) {
                day.queue = goal.stop; day.delay = this.time + 110;
                return true;
            }
        }
        return false;
    }

    cancel(p: Pedestrian): boolean {
        const day = p.day;
        if (!day || day.bus !== undefined) return false;
        this.transit?.cancel(p.id); day.queue = undefined;
        day.delay = this.time + 15;
        if (day.activity) {
            this.activities.delete(day.activity.key);
            day.recover = day.activity.site;
        }
        if (day.door) {
            const door = day.door;
            if (this.doors.get(door.goal.node) === p.id) this.doors.delete(door.goal.node);
            day.door = { ...door, phase: 'leave', cancelled: true };
        } else p.visible = true;
        day.activity = undefined; day.ball = undefined; day.playZ = undefined; day.swing = undefined;
        return true;
    }

    private moveTo(p: Pedestrian, goal: Point2, dt: number, speed = .85): boolean {
        const dx = goal.x - p.x, dy = goal.y - p.y, distance = Math.hypot(dx, dy);
        if (distance === 0) { p.pace = 0; return true; }
        // Keep to the short approach between the pavement and the door or queue. A resident
        // facing away turns on the spot and walks only for the time left in this frame.
        const heading = Math.atan2(dy, dx);
        p.turnGoal = heading;
        const turnTime = Math.abs(angleDiff(p.heading, heading)) / TURN_RATE;
        p.heading = turnToward(p.heading, heading, dt);
        const step = Math.min(distance, speed * Math.max(0, dt - turnTime));
        p.x += dx * (step / distance); p.y += dy * (step / distance);
        p.pace = step / dt; p.pose = 'idle';
        return step === distance;
    }

    /** Local activities replace route integration, leaving navigation to the shared crowd graph on return. */
    local(p: Pedestrian, dt: number): boolean {
        const day = p.day!;
        if (day.bus !== undefined) return true;
        if (day.recover) {
            if (!this.moveTo(p, day.recover, dt)) return true;
            day.recover = undefined;
            return false;
        }
        if (day.alight) {
            if (!this.moveTo(p, day.alight, dt, 1.12)) return true;
            day.alight = undefined; p.ox = p.oy = 0;
            return false;
        }
        if (day.queue !== undefined && this.transit) {
            const spot = this.transit.position(p.id), stop = this.transit.stops.get(day.queue)!;
            if (spot < 0 || this.time >= day.delay) {
                this.transit.cancel(p.id); day.queue = undefined; day.delay = this.time + 60;
                p.timer = 0; return false;
            }
            const heading = Math.atan2(stop.platform.y - stop.y, stop.platform.x - stop.x) + Math.PI / 2;
            const door = spot === 0 ? this.transit.openDoor(stop.id) : undefined;
            const point = door && dist(door, stop.platform) < 9 ? door : stop.stands?.[spot] ?? forward(stop.platform, heading, spot * .72);
            this.moveTo(p, point, dt);
            return true;
        }
        if (day.door) return this.atDoor(p, dt, day, day.door);
        if (day.activity) return this.atPlayground(p, dt, day, day.activity);
        if (day.rest && day.rest > 0) {
            day.rest -= dt; p.speed = Math.max(0, p.speed - 3 * dt); p.pace = 0; p.pose = 'idle';
            return true;
        }
        return false;
    }

    private atDoor(p: Pedestrian, dt: number, day: Resident, use: Door): boolean {
        const { goal } = use, door = goal.door!;
        if (use.phase === 'enter' || use.phase === 'leave') {
            const occupied = this.doors.get(goal.node);
            if (occupied !== undefined && occupied !== p.id) {
                if (use.phase === 'enter') this.moveTo(p, forward(goal, door.heading - Math.PI / 2, .65), dt);
                return true;
            }
            this.doors.set(goal.node, p.id);
            if (use.phase === 'enter') {
                if (!this.moveTo(p, door.threshold, dt)) return true;
                p.visible = false; p.state = 'inside'; p.x = door.inside.x; p.y = door.inside.y;
                use.phase = 'inside';
                use.time = goal.kind === 'school' ? 16 : goal.kind === 'shop' || goal.kind === 'gas' ? 12 + this.random() * 23 : 6 + this.random() * 14;
                this.doors.delete(goal.node);
                return true;
            }
            if (!p.visible) { p.x = door.threshold.x; p.y = door.threshold.y; p.visible = true; }
            if (!this.moveTo(p, goal, dt)) return true;
            this.doors.delete(goal.node); day.door = undefined; p.state = 'dwell'; p.timer = 0; p.ox = p.oy = 0;
            if (use.cancelled) return false;
            if (goal.kind === 'shop' || goal.kind === 'gas') { day.leg = 'return'; day.bag = true; }
            else if (goal.kind === 'school') { day.leg = 'return'; day.lastDay = this.day; }
            else if (day.leg === 'home') day.leg = 'out';
            else if (day.leg === 'return') { day.leg = 'done'; day.delay = this.time + 45; day.bag = false; }
            return false;
        }
        use.time -= dt;
        const returnWindow = goal.kind !== 'school' || this.climate.mode === 'theme' || this.schoolHour(false);
        const schoolDeparture = goal.kind !== 'home' || day.routine !== 'school' || day.leg !== 'home' || day.schoolStart === this.day;
        const eveningWalk = day.routine !== 'social' || !day.party || goal.kind !== 'home' ||
            this.climate.mode === 'theme' || (this.climate.hour >= 17 && this.climate.hour < 22);
        if (use.time <= 0 && returnWindow && schoolDeparture && eveningWalk) use.phase = 'leave';
        return true;
    }

    private atPlayground(p: Pedestrian, dt: number, day: Resident, play: Activity): boolean {
        const { playground } = play.site, equipment = playground.activities[play.index];
        const point = play.elapsed >= play.duration ? play.site : play.target;
        if (!play.started || play.elapsed >= play.duration) {
            if (!this.moveTo(p, point, dt)) return true;
            if (!play.started && (equipment?.kind === 'swing-seat' || equipment?.kind === 'slide-entry') &&
                Math.abs(angleDiff(p.heading, equipment.heading)) > .001) {
                // Turn before sitting down. The swing and slide own the pose once the activity starts.
                p.turnGoal = equipment.heading;
                p.heading = turnToward(p.heading, equipment.heading, dt);
                p.pose = 'idle';
                p.pace = 0;
                return true;
            }
            play.started = true;
        }
        if (play.elapsed >= play.duration) {
            this.activities.delete(play.key); day.activity = undefined; day.ball = undefined; day.playZ = undefined;
            day.swing = undefined;
            day.delay = this.time + 35; p.timer = 0; p.ox = p.oy = 0; return false;
        }
        if (equipment?.kind === 'swing-seat') {
            p.heading = equipment.heading; p.pose = 'sit';
            const angle = .19 * Math.sin(play.elapsed * 3);
            const span = SWING_TOP - equipment.z;
            const q = outside(playground.polygon, forward(equipment, p.heading, span * Math.sin(angle)), equipment);
            p.x = q.x; p.y = q.y; day.playZ = equipment.z + span * (1 - Math.cos(angle)); day.swing = angle;
        } else if (equipment?.kind === 'sandbox') {
            p.pose = 'crouch';
        } else if (equipment?.kind === 'slide-entry') {
            const start = equipment, end = outside(playground.polygon, forward(start, start.heading, 4.4), playground.center);
            const top = forward(start, start.heading, 1.34);
            if (play.elapsed >= 1.7 && !play.descending) {
                if (this.peds.some(other => other !== p && other.visible && dist(other, end) < .70)) return true;
                play.descending = true;
            }
            if (play.elapsed < 3.4) {
                const climbing = play.elapsed < 1.7;
                const t = climbing ? play.elapsed / 1.7 : (play.elapsed - 1.7) / 1.7;
                const q = outside(playground.polygon, climbing ? at(start, top, t) : at(top, end, t), start);
                p.x = q.x; p.y = q.y; p.heading = start.heading;
                day.playZ = climbing ? 1.52 * t : 1.52 * (1 - t);
                p.pose = climbing ? 'crouch' : 'sit';
            } else { day.playZ = undefined; p.pose = 'idle'; }
        } else {
            if (!play.kick || play.elapsed - play.kick.at > 3) {
                const from = { x: p.x, y: p.y }, theta = play.elapsed * 1.8 + p.id;
                const to = outside(playground.polygon, forward(p, theta, 1.25), play.target);
                play.kick = { from, to, at: play.elapsed };
            }
            const kick = play.kick, t = Math.min(1, (play.elapsed - kick.at) / 1.25);
            day.ball = outside(playground.polygon, at(kick.from, kick.to, t), play.target);
            if (t > .65) this.moveTo(p, day.ball, dt);
        }
        play.elapsed += dt;
        return true;
    }

    pace(p: Pedestrian, crossing: boolean, approaching: boolean): number {
        const day = p.day!;
        if (isRide(day.gear)) {
            day.mounted = !crossing && !approaching && p.state === 'walk';
            if (day.mounted) return day.gear === 'Bicycle' ? 2.8 : 1.85;
            return Math.min(p.wanted, 1.35);
        }
        if (day.routine === 'jog' && (crossing || approaching ||
            this.climate.mode === 'clock' && !day.loop && (this.climate.hour < 6 || this.climate.hour >= 9))) return 1.4;
        if (day.bag) return 1.12;
        return day.party ? day.party.members.reduce((value, q) => Math.min(value, q.wanted), p.wanted) : p.wanted;
    }

    afterMove(p: Pedestrian, dt: number) {
        const day = p.day!;
        const talking = day.party?.members.find(q => q !== p && q.visible && dist(q, p) < 2.0);
        day.look = talking ? Math.atan2(Math.sin(Math.atan2(talking.y - p.y, talking.x - p.x) - p.heading),
            Math.cos(Math.atan2(talking.y - p.y, talking.x - p.x) - p.heading)) * .20 : 0;
        const freeLeft = !p.stroller && p.accessory !== 'ShoppingTrolley' && !day.mounted;
        day.gesture = talking && freeLeft && (this.time + p.id) % 8 < 1 ? .40 * Math.sin((this.time + p.id) % 8 * Math.PI) : 0;
        if (!day.gearPose || !p.visible) return;
        const nearCrossing = p.onCrossing || p.state === 'wait' || p.edges[p.i + 1]?.crossing >= 0;
        if (isDog(day.gear) && p.state === 'walk' && !nearCrossing && p.distance > day.mark) {
            day.mark = p.distance + 12 + this.random() * 18; day.rest = 2 + this.random() * 4;
        }
        const side = isDog(day.gear) ? (nearCrossing ? .36 : .58) : day.mounted ? 0 : .38;
        const lead = isDog(day.gear) ? (nearCrossing ? -.20 : day.rest && day.rest > 0 ? .30 : .48) : day.mounted ? .20 : .04;
        const nominal = forward(forward(p, p.heading - Math.PI / 2, side), p.heading, lead);
        const gear = day.gearPose, distance = dist(gear, nominal);
        const t = Math.min(1, dt * (isDog(day.gear) ? 3.4 : 4.5) / Math.max(distance, .001));
        const q = at(gear, nominal, t);
        const reach = day.gear === 'DogSmall' ? .69 : isDog(day.gear) ? .85 : .65;
        const bounded = dist(q, p) > reach ? at(p, q, reach / dist(q, p)) : q;
        const solids = this.net.nearbySolids?.(gear.x, gear.y) ?? [];
        let clear = clipWalkStep(gear, bounded, solids);
        if (isDog(day.gear) && dist(p, gear) > .82 && dist(clear, gear) < .005) {
            clear = clipWalkStep(gear, at(gear, p, Math.min(1, dt * 3.4 / dist(p, gear))), solids);
        }
        gear.distance += dist(gear, clear); gear.x = clear.x; gear.y = clear.y; gear.heading = p.heading;
    }

    /** A cohort admitted in one signal phase retains a crossing hold until its last member clears. */
    admit(p: Pedestrian, zone: number): void {
        const day = p.day!;
        if (!day.party && !day.gear) return;
        const use = this.crossings.get(zone) ?? { zone, members: [], entered: new Set<number>() };
        const peers = (day.party?.members ?? [p]).filter(q => q.visible && dist(q, p) < 3.4 &&
            (q === p || q.path.slice(q.i, q.i + 4).some((node, i) => i > 0 &&
                this.net.nodes[q.path[q.i + i - 1]].adj.some(e => e.to === node && e.crossing === zone))));
        for (const q of peers) {
            q.permit = zone;
            if (!use.members.includes(q)) use.members.push(q);
        }
        this.crossings.set(zone, use);
    }

    onRoad(out: Point2[]) {
        for (const [zone, use] of this.crossings) {
            const crossing = this.net.crossings[zone];
            if (!crossing) { this.crossings.delete(zone); continue; }
            use.members = use.members.filter(p => {
                const pathHere = p.edges[p.i]?.crossing === zone, gear = p.day?.gearPose;
                if (p.onCrossing && pathHere) use.entered.add(p.id);
                let gearOn = false;
                if (gear && use.entered.has(p.id)) {
                    const span = dist(crossing.a, crossing.b), dx = (crossing.b.x - crossing.a.x) / (span || 1), dy = (crossing.b.y - crossing.a.y) / (span || 1);
                    const along = (gear.x - crossing.a.x) * dx + (gear.y - crossing.a.y) * dy;
                    const side = Math.abs((gear.x - crossing.a.x) * dy - (gear.y - crossing.a.y) * dx);
                    gearOn = along > -.65 && along < span + .65 && side < crossing.width / 2 + .45;
                    if (gearOn) out.push(gear);
                }
                return p.visible && (gearOn || (use.entered.has(p.id) ? pathHere || p.onCrossing : p.permit === zone));
            });
            if (use.members.length === 0) this.crossings.delete(zone);
            else if (use.entered.size) out.push(at(crossing.a, crossing.b, .5));
        }
    }
}
