import * as THREE from 'three';
import { createPerson, dressPerson, placePerson, poseNow, promoteCivilian, type Person } from '../../world/actors.js';
import { prepareSilhouettes, silhouetteFrame } from '../../world/person-lod.js';
import { briskWalk } from '../../world/person-gait.js';
import { PersonAccessory } from '../../world/person-accessories.js';
import { civilianOutfit, material, personSize } from '../../world/person-model.js';
import type { WorldSolid } from '../../world/runtime.js';
import { atmosphereState } from '../../world/atmosphere-settings.js';
import type { AtmosphereState } from '../../world/atmosphere-model.js';
import { schoolPeriod, streetOuting, outingPose, type Outing, type StreetResident } from './street-routines.js';
import type { StreetWalk } from './footpaths.js';
import { nearbyWalkSlots, pedestriansAtHour } from './street-population.js';
import { streetAccessory } from './street-accessories.js';

export { residentialWalks } from './footpaths.js';
const NEAR = 24, MIDDLE = 60, FAR = 90;
const budgets = [
    { radius: 185, people: 64, rigs: 6 }, { radius: 170, people: 48, rigs: 4 },
    { radius: 150, people: 36, rigs: 3 }, { radius: 130, people: 28, rigs: 2 },
    { radius: 115, people: 20, rigs: 2 }
];
const flat = () => 0;

type Walker = {
    streetProp?: ReturnType<typeof streetAccessory>;
    person: Person; time: number; covered: number; season: AtmosphereState['season'];
    frames?: THREE.BufferGeometry[][]; proxy?: THREE.Mesh; stroller?: PersonAccessory; handheld?: PersonAccessory;
};
type Pose = NonNullable<ReturnType<typeof outingPose>>;

function memberPosition(pose: Pose, outing: Outing, member: number, background: boolean) {
    const passing = background ? -.24 * Math.cos(pose.heading - pose.pathHeading) : 0;
    const offset = passing + (outing.members.length === 2 ? (member ? .38 : -.38) : 0);
    return { x: pose.x - Math.sin(pose.pathHeading) * offset, y: pose.y + Math.cos(pose.pathHeading) * offset };
}

function socialPose(person: Person, pose: Pose, outing: Outing, member: number, time: number, seed: number) {
    person.head.rotation.y = outing.activity === 'phone' ? .33 * pose.attention : 0;
    if (outing.activity === 'look') person.head.rotation.z += .63 * pose.attention * Math.sin(time * .92 + seed);
    if (outing.members.length !== 2) return;
    const inward = Math.cos(pose.heading - pose.pathHeading) * (member ? -1 : 1);
    person.head.rotation.z += inward * (.11 + .16 * (.5 + .5 * Math.sin(time * .82 + seed)));
    if (outing.activity !== 'couple') return;
    // Alternate speakers. A short palm-up gesture leaves time for ordinary arm swing between remarks.
    const beat = (time + (seed - member * 7) % 13 + member * 3.2) % 6.4;
    if (beat >= 1.65) return;
    const gesture = Math.sin(Math.PI * beat / 1.65) ** 2, arm = inward > 0 ? 1 : 0;
    const shoulder = person.arms[arm].rotation, elbow = person.elbows[arm].rotation;
    shoulder.y += (-.68 - shoulder.y) * gesture;
    shoulder.x += ((arm ? 1 : -1) * .24 - shoulder.x) * gesture;
    elbow.y += (-1.18 - elbow.y) * gesture;
}

function renderResident(actor: Walker, pose: Pose, outing: Outing, member: number, x: number, y: number,
    distanceSquared: number, seed: number, time: number, season: AtmosphereState['season'], weather: AtmosphereState['weather']) {
    const { person, stroller } = actor;
    if (actor.season !== season) {
        const outfit = civilianOutfit(person.appearance!.profile, seed, season, outing.activity === 'school', !!stroller, person.appearance!.sex);
        if (person.outfit !== outfit) {
            person.silhouetteOnly = true;
            dressPerson(person, outfit);
            actor.frames = undefined;
        }
        actor.season = season;
    }
    const phaseOffset = member * 1.7 + seed % 7;
    const phase = (Math.PI * pose.covered / person.strideLength + phaseOffset) % (2 * Math.PI);
    const continuous = person.root.visible && time >= actor.time && time - actor.time <= .25 && pose.covered >= actor.covered;
    const travel = continuous ? pose.covered - actor.covered : 0;
    const level = distanceSquared < NEAR ** 2 ? 0 : distanceSquared < MIDDLE ** 2 ? 1 : distanceSquared < FAR ** 2 ? 2 : 3;
    const moving = !pose.turning && !pose.stopped && pose.speed > .06;
    placePerson(person, x, y, 0, pose.heading);
    if (level) {
        actor.frames ??= prepareSilhouettes(person, seed, outing.activity === 'parcel' ? 'parcel' : undefined);
        person.phase = phase;
        const frame = silhouetteFrame(actor.frames, level, phase, moving, false, briskWalk(person.stride, pose.speed));
        if (!actor.proxy) {
            actor.proxy = new THREE.Mesh(frame, material);
            actor.proxy.scale.setScalar(person.scale);
            actor.proxy.userData.collidable = false;
            person.root.add(actor.proxy);
        }
        actor.proxy.geometry = frame;
        actor.proxy.visible = true;
    } else {
        promoteCivilian(person);
        if (actor.proxy) actor.proxy.visible = false;
        const resume = continuous && person.body.visible;
        if (!resume) {
            person.phase = phase;
            person.motion.has = false; person.motion.init = false;
            person.motion.vs = pose.speed;
        }
        const mode = !moving ? 'idle' : outing.activity === 'runner' && pose.speed > 2 ? 'run' : 'walk';
        poseNow(person, mode, resume ? time - actor.time : 0, 1, undefined, resume ? travel : 0, time + seed);
        socialPose(person, pose, outing, member, time, seed);
    }
    person.body.visible = !level;
    person.root.visible = true;
    stroller?.update(person, flat, undefined, false, level, moving, travel);
    if (actor.handheld) {
        if (actor.handheld.kind === 'Phone' && (level || pose.attention <= .01)) actor.handheld.root.visible = false;
        else actor.handheld.update(person, flat, undefined, false, level, moving, travel, pose.attention);
    }
    actor.streetProp?.update(person, pose, level, weather, travel, continuous, time);
    actor.time = time; actor.covered = pose.covered;
}

function makeWalker(member: StreetResident, seed: number, outing: Outing, climate: AtmosphereState): Walker {
    const pushing = outing.activity === 'stroller';
    const outfit = civilianOutfit(member.profile, seed, climate.season, outing.activity === 'school', pushing, member.sex);
    const stride = pushing ? 'stroller' : outing.activity === 'runner' ? 'jog' : outing.activity === 'shopping' ? 'bags' : undefined;
    const person = createPerson('civilian', seed, { ...member, outfit, silhouetteOnly: true, stride });
    person.root.visible = false;
    Object.assign(person.root.userData, { activity: outing.activity, resident: person.appearance!.id, profile: member.profile });
    const prop = outing.activity === 'shopping' ? 'ShoppingBag' : outing.activity === 'phone' ? 'Phone' : undefined;
    return { person, time: 0, covered: 0, season: climate.season, stroller: pushing ? new PersonAccessory('Stroller', seed) : undefined,
        handheld: prop ? new PersonAccessory(prop, seed) : undefined,
        streetProp: streetAccessory(outing.activity, seed, outing.members.length === 1) };
}

/** Collision bodies and visual rigs sample the same outings on the simulation clock. */
export function createStreetPedestrians(root: THREE.Group, walks: readonly StreetWalk[], readClimate = (): AtmosphereState => atmosphereState,
    pavements: readonly StreetWalk[] = []) {
    const cache = new Map<string, Walker>(), visible = new Set<Walker>(), eye = new THREE.Vector3();
    const visit = nearbyWalkSlots(walks, pavements);
    let previousPeriod: ReturnType<typeof schoolPeriod> | undefined, periodStart = 0, lastTime = -1;
    function advance(time: number) {
        const climate = readClimate(), period = schoolPeriod(climate);
        if (previousPeriod !== period || time < lastTime) { periodStart = time; previousPeriod = period; }
        lastTime = time;
        return { climate, period };
    }

    function visitOutings(time: number, x: number, y: number, range: number,
        callback: (seed: number, outing: Outing, pose: Pose) => void) {
        const { climate, period } = advance(time);
        const population = pedestriansAtHour(climate.mode === 'theme' ? 12 : climate.hour);
        visit(x, y, range, ({ walk, seed: i, threshold, group }) => {
            if (population < threshold) return;
            const outing = group ?? streetOuting(i, walk.park, climate, period);
            if (!outing) return;
            const pose = outingPose(walk, i, outing, time, period, periodStart);
            if (!pose) return;
            callback(i, outing, pose);
        });
    }

    function solidsNear(time: number, x: number, y: number, range: number, output: WorldSolid[]) {
        const reach = range + 1;
        visitOutings(time, x, y, reach, (i, outing, pose) => {
            if (Math.abs(pose.x - x) > reach || Math.abs(pose.y - y) > reach) return;
            outing.members.forEach((member, n) => {
                const position = memberPosition(pose, outing, n, i >= walks.length);
                const size = personSize(member.profile);
                output.push({ ...position, z0: 0, z1: size.height, heading: pose.heading,
                    halfLength: size.radius, halfWidth: size.radius, round: true });
            });
        });
    }

    function render(time: number, worldEye: THREE.Vector3, tier = 1) {
        root.worldToLocal(eye.copy(worldEye));
        const { climate } = advance(time);
        const budget = budgets[tier] ?? budgets[1];
        const nearby: { i: number; outing: Outing; pose: Pose; distance: number }[] = [];
        if (Math.abs(eye.z) < budget.radius) visitOutings(time, eye.x, eye.y, budget.radius, (i, outing, pose) => {
            const distance = (eye.x - pose.x) ** 2 + (eye.y - pose.y) ** 2 + eye.z ** 2;
            if (distance < budget.radius ** 2) nearby.push({ i, outing, pose, distance });
        });
        nearby.sort((a, b) => a.distance - b.distance);
        const current = new Set<Walker>();
        for (const { i, outing, pose, distance } of nearby) {
            if (current.size + outing.members.length > budget.people) continue;
            const renderDistance = current.size + outing.members.length <= budget.rigs ? distance : Math.max(NEAR**2, distance);
            outing.members.forEach((member, n) => {
                const key = [i, outing.activity, n, member.profile, member.sex, member.identity].join(':'), seed = i * 19 + n * 7 + 11;
                const actor = cache.get(key) ?? makeWalker(member, seed, outing, climate);
                cache.delete(key); cache.set(key, actor);
                if (!visible.has(actor)) {
                    root.add(actor.person.root);
                    if (actor.stroller) root.add(actor.stroller.root);
                    if (actor.handheld) root.add(actor.handheld.root);
                    if (actor.streetProp) root.add(actor.streetProp.root);
                }
                const { x, y } = memberPosition(pose, outing, n, i >= walks.length);
                renderResident(actor, pose, outing, n, x, y, renderDistance, seed, time, climate.season, climate.weather);
                current.add(actor);
            });
        }
        for (const actor of visible) if (!current.has(actor)) {
            actor.person.root.visible = false;
            actor.person.root.removeFromParent();
            if (actor.stroller) { actor.stroller.root.visible = false; actor.stroller.root.removeFromParent(); }
            if (actor.handheld) { actor.handheld.root.visible = false; actor.handheld.root.removeFromParent(); }
            actor.streetProp?.root.removeFromParent();
        }
        visible.clear();
        for (const actor of current) visible.add(actor);
        while (cache.size > budget.people + 20) {
            const oldest = cache.keys().next().value!;
            cache.get(oldest)?.streetProp?.dispose();
            cache.delete(oldest);
        }
    }
    return { advance, render, solidsNear };
}

export function createStreetWalkers(...args: Parameters<typeof createStreetPedestrians>) {
    return createStreetPedestrians(...args).render;
}
