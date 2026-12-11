import * as THREE from 'three';
import { createPerson, dressPerson, placePerson, poseNow, promoteCivilian, type Person } from '../../world/actors.js';
import { prepareSilhouettes, silhouetteFrame } from '../../world/person-lod.js';
import { createBakedCrowd } from '../../world/pedestrian-crowd-lod.js';
import { briskWalk } from '../../world/person-gait.js';
import { bindPedestrianRig, PersonAccessory } from '../../world/person-accessories.js';
import { civilianOutfit, material, personSize } from '../../world/person-model.js';
import type { WorldSolid } from '../../world/runtime.js';
import { atmosphereState } from '../../world/atmosphere-settings.js';
import type { AtmosphereState } from '../../world/atmosphere-model.js';
import { schoolPeriod, streetOuting, outingPose, type Outing, type StreetResident } from './street-routines.js';
import type { StreetWalk } from './footpaths.js';
import { nearbyWalkSlots, pedestriansAtHour } from './street-population.js';
import { streetAccessory } from './street-accessories.js';
import { loadAnimatedPedestrian, loadCityPedestrian, pedestrianAnimationSlot, pedestrianCastHeight, pedestrianCastVariant } from '../../world/animated-pedestrian.js';
import { currentCityPeopleCatalog, cityPedestrianProfession, cityPeopleCatalogUnavailable, hasCityPedestrianProfile,
    prepareVisibleCityPeople, resolveCityPedestrian, streetPedestrianIdentity, type CityPeopleCatalog } from '../../world/city-pedestrian-catalog.js';

export { residentialWalks } from './footpaths.js';
const NEAR = 24, MIDDLE = 60, FAR = 90;
const budgets = [
    { radius: 185, people: 200, rigs: 6, animated: 8 }, { radius: 170, people: 64, rigs: 4, animated: 6 },
    { radius: 150, people: 36, rigs: 3, animated: 4 }, { radius: 130, people: 28, rigs: 2, animated: 2 },
    { radius: 115, people: 20, rigs: 2, animated: 2 }
];
const flat = () => 0;

type Walker = {
    streetProp?: ReturnType<typeof streetAccessory>;
    person: Person; fallbackWidth: number; time: number; covered: number; season: AtmosphereState['season'];
    frames?: THREE.BufferGeometry[][]; proxy?: THREE.Mesh; stroller?: PersonAccessory; handheld?: PersonAccessory;
    animation: ReturnType<typeof pedestrianAnimationSlot>;
};
type Pose = NonNullable<ReturnType<typeof outingPose>>;
export const usesStreetSkeletalRig = (member: StreetResident, _outing: Outing, catalog?: CityPeopleCatalog) =>
    catalog ? hasCityPedestrianProfile(catalog, member) :
        pedestrianCastVariant({ profile: member.profile, sex: member.sex, index: member.identity }) !== undefined;

function hideWalker(actor: Walker) {
    actor.person.root.visible = false;
    if (actor.stroller) actor.stroller.root.visible = false;
    if (actor.handheld) actor.handheld.root.visible = false;
    if (actor.streetProp) actor.streetProp.root.visible = false;
}

function memberPosition(pose: Pose, outing: Outing, member: number) {
    const offset = outing.members.length === 2 ? (member ? .38 : -.38) : 0;
    return { x: pose.x - Math.sin(pose.pathHeading) * offset, y: pose.y + Math.cos(pose.pathHeading) * offset };
}

function inwardLook(pose: Pose, member: number) {
    return Math.cos(pose.heading - pose.pathHeading) * (member ? -1 : 1);
}

function lookYaw(pose: Pose, outing: Outing, member: number, time: number, seed: number) {
    if (outing.activity === 'look') return .63 * pose.attention * Math.sin(time * .92 + seed);
    if (outing.members.length === 2) return inwardLook(pose, member) * (.11 + .16 * (.5 + .5 * Math.sin(time * .82 + seed)));
    return 0;
}

function speechGesture(pose: Pose, outing: Outing, member: number, time: number, seed: number) {
    if (outing.activity !== 'couple') return undefined;
    // Alternate speakers and leave time for ordinary arm swing between remarks.
    const beat = (time + (seed - member * 7) % 13 + member * 3.2) % 6.4;
    if (beat >= 1.65) return undefined;
    const side = inwardLook(pose, member) > 0 ? 1 : 0;
    return { side, weight: Math.sin(Math.PI * beat / 1.65) ** 2 } as const;
}

function socialPose(person: Person, pose: Pose, outing: Outing, yaw: number,
    gesture: ReturnType<typeof speechGesture>) {
    person.head.rotation.y = outing.activity === 'phone' ? .33 * pose.attention : 0;
    person.head.rotation.z += yaw;
    if (!gesture) return;
    const { side, weight } = gesture;
    const shoulder = person.arms[side].rotation, elbow = person.elbows[side].rotation;
    shoulder.y += (-.68 - shoulder.y) * weight;
    shoulder.x += ((side ? 1 : -1) * .24 - shoulder.x) * weight;
    elbow.y += (-1.18 - elbow.y) * weight;
}

function renderResident(actor: Walker, pose: Pose, outing: Outing, member: number, x: number, y: number,
    distanceSquared: number, seed: number, time: number, season: AtmosphereState['season'], weather: AtmosphereState['weather'],
    crowd: ReturnType<typeof createBakedCrowd>, catalog?: CityPeopleCatalog, load?: typeof loadAnimatedPedestrian) {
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
    const phase = pose.turn ? pose.turn.progress * 4 * Math.PI :
        (Math.PI * pose.covered / person.strideLength + phaseOffset) % (2 * Math.PI);
    const continuous = person.root.visible && time >= actor.time && time - actor.time <= .25 && pose.covered >= actor.covered;
    const travel = continuous ? pose.covered - actor.covered : 0;
    const moving = !pose.turning && !pose.stopped && pose.speed > .06;
    placePerson(person, x, y, 0, pose.heading);
    const appearance = person.appearance!;
    const variant = catalog ? undefined : pedestrianCastVariant(appearance);
    const personSelection = catalog && resolveCityPedestrian(catalog, {
        profile: appearance.profile, sex: appearance.sex, identity: streetPedestrianIdentity(seed, appearance.index),
        season, profession: cityPedestrianProfession(outing.activity)
    });
    const mode = !moving ? 'idle' : outing.activity === 'runner' && pose.speed > 2 ? 'run' : 'walk';
    // The city model already has its authored build. Extra transverse scaling also distorts arm IK.
    person.root.scale.y = personSelection ? 1 : actor.fallbackWidth;
    actor.animation.update(person.root, !!load && (personSelection !== undefined || variant !== undefined),
        () => personSelection ? loadCityPedestrian(personSelection, person.scale, appearance)
            : load!(appearance.sex, pedestrianCastHeight(appearance.sex, variant!) * person.scale, variant!, appearance),
        () => { person.body.visible = false; }, personSelection?.id);
    const animated = actor.animation.instance;
    bindPedestrianRig(person, animated, personSelection && personSelection.height * person.scale);
    const level = animated || (!personSelection && distanceSquared < NEAR ** 2) ? 0 :
        distanceSquared < MIDDLE ** 2 ? 1 : distanceSquared < FAR ** 2 ? 2 : 3;
    // While a hero streams, and when the near budget is full, use this same resident's baked model.
    let tier: 'mid' | 'far' = level === 1 ? 'mid' : 'far';
    const addBaked = (detail: 'mid' | 'far') => crowd.add(appearance, person.root, person.scale,
        pose.turn ? 'turn' : mode, phase, detail, personSelection);
    let baked = !!level && (personSelection !== undefined || variant !== undefined) && addBaked(tier);
    if (level && personSelection && !baked) {
        // Keep the previous baked body during a camera change, or try its sibling after a failed load.
        const sibling = tier === 'mid' ? 'far' : 'mid', pending = crowd.cityPending(personSelection, tier);
        if ((!pending || person.root.userData.cityPedestrianId === personSelection.id) && addBaked(sibling)) {
            tier = sibling;
            baked = true;
        } else if (pending || crowd.cityPending(personSelection, sibling) || actor.animation.pending) {
            hideWalker(actor);
            return;
        }
    }
    if (personSelection && (animated || baked)) person.root.userData.cityPedestrianId = personSelection.id;
    else delete person.root.userData.cityPedestrianId;
    person.root.userData.renderLevel = animated ? 'hero' : baked ? tier : 'fallback';
    if (animated || level) { person.mode = mode; person.phase = phase; }
    if (actor.proxy) actor.proxy.visible = false;
    if (!baked && level) {
        actor.frames ??= prepareSilhouettes(person, seed, outing.activity === 'parcel' ? 'parcel' : undefined);
        const frame = silhouetteFrame(actor.frames, level, phase, moving, false, briskWalk(person.stride, pose.speed));
        if (!actor.proxy) {
            actor.proxy = new THREE.Mesh(frame, material);
            actor.proxy.scale.setScalar(person.scale);
            actor.proxy.userData.collidable = false;
            person.root.add(actor.proxy);
        }
        actor.proxy.geometry = frame;
        actor.proxy.visible = true;
    } else if (!level) {
        if (!animated) promoteCivilian(person);
        const resume = continuous && person.body.visible;
        if (!animated && !resume) {
            person.phase = phase;
            person.motion.has = false; person.motion.init = false;
            person.motion.vs = pose.speed;
        }
        const yaw = lookYaw(pose, outing, member, time, seed);
        const gesture = speechGesture(pose, outing, member, time, seed);
        if (animated) {
            const stationary = mode === 'idle' && !pose.turning;
            const phone = outing.activity === 'phone' && pose.attention > .01;
            const action = stationary && phone && animated.hasAnimation?.('phone') ? 'phone'
                : stationary && gesture && animated.hasAnimation?.('talk') ? 'talk'
                : stationary && pose.stopped && outing.activity === 'look' && animated.hasAnimation?.('wait') ? 'wait'
                : mode;
            animated.update(action, pose.speed, continuous ? time - actor.time : 0, yaw, action === 'talk' ? undefined : gesture, {
                phase: moving ? phase / (2 * Math.PI) : time * .35 + phaseOffset,
                turn: pose.turn,
                gazePitch: phone && action !== 'phone' ? -.33 * pose.attention : outing.activity === 'photo' ? .10 * pose.attention : 0,
            });
        }
        else {
            poseNow(person, pose.turn ? 'walk' : mode, resume ? time - actor.time : 0, 1, undefined,
                pose.turn ? 0 : resume ? travel : 0, time + seed);
            socialPose(person, pose, outing, yaw, gesture);
        }
    }
    person.body.visible = !level && !animated;
    person.root.visible = true;
    stroller?.update(person, flat, undefined, false, level, moving || pose.turning, travel);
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
    return { person, fallbackWidth: person.root.scale.y, time: 0, covered: 0, season: climate.season, animation: pedestrianAnimationSlot(), stroller: pushing ? new PersonAccessory('Stroller', seed) : undefined,
        handheld: prop ? new PersonAccessory(prop, seed) : undefined,
        streetProp: streetAccessory(outing.activity, seed, outing.members.length === 1) };
}

/** Collision bodies and visual rigs sample the same outings on the simulation clock. */
export function createStreetPedestrians(root: THREE.Group, walks: readonly StreetWalk[], readClimate = (): AtmosphereState => atmosphereState,
    pavements: readonly StreetWalk[] = [], load = typeof WebGLRenderingContext !== 'undefined' ? loadAnimatedPedestrian : undefined) {
    const cache = new Map<string, Walker>(), visible = new Set<Walker>(), eye = new THREE.Vector3();
    const crowd = createBakedCrowd(root, budgets[0].people);
    const visit = nearbyWalkSlots(walks, pavements);
    let previousPeriod: ReturnType<typeof schoolPeriod> | undefined, periodStart = 0, lastTime = -1;
    function detach(actor: Walker) {
        bindPedestrianRig(actor.person, undefined);
        actor.animation.clear(actor.person.root);
        hideWalker(actor);
        actor.person.root.removeFromParent();
        actor.stroller?.root.removeFromParent();
        actor.handheld?.root.removeFromParent();
        actor.streetProp?.root.removeFromParent();
    }
    function dispose() {
        crowd.dispose();
        for (const actor of cache.values()) {
            detach(actor);
            actor.streetProp?.dispose();
        }
        cache.clear();
        visible.clear();
    }
    root.addEventListener('removed', dispose);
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
            const pose = outingPose(walk, i, outing, time, period, periodStart, !!group);
            if (!pose) return;
            callback(i, outing, pose);
        });
    }

    function solidsNear(time: number, x: number, y: number, range: number, output: WorldSolid[]) {
        const reach = range + 1;
        visitOutings(time, x, y, reach, (i, outing, pose) => {
            if (Math.abs(pose.x - x) > reach || Math.abs(pose.y - y) > reach) return;
            outing.members.forEach((member, n) => {
                const position = memberPosition(pose, outing, n);
                const size = personSize(member.profile);
                output.push({ ...position, z0: 0, z1: size.height, heading: pose.heading,
                    halfLength: size.radius, halfWidth: size.radius, round: true });
            });
        });
    }

    function render(time: number, worldEye: THREE.Vector3, tier = 1) {
        crowd.begin();
        root.worldToLocal(eye.copy(worldEye));
        const { climate } = advance(time);
        const budget = budgets[tier] ?? budgets[1];
        const nearby: { i: number; outing: Outing; pose: Pose; distance: number }[] = [];
        if (Math.abs(eye.z) < budget.radius) visitOutings(time, eye.x, eye.y, budget.radius, (i, outing, pose) => {
            const distance = (eye.x - pose.x) ** 2 + (eye.y - pose.y) ** 2 + eye.z ** 2;
            if (distance < budget.radius ** 2) nearby.push({ i, outing, pose, distance });
        });
        nearby.sort((a, b) => a.distance - b.distance);
        const useCatalog = load === loadAnimatedPedestrian;
        if (useCatalog && nearby.length) prepareVisibleCityPeople();
        const catalog = useCatalog ? currentCityPeopleCatalog() : undefined;
        // No legacy requests or floating props in the interval before the catalogue arrives.
        if (useCatalog && !catalog && !cityPeopleCatalogUnavailable()) nearby.length = 0;
        const current = new Set<Walker>();
        let animatedCount = 0;
        for (const { i, outing, pose, distance } of nearby) {
            if (current.size + outing.members.length > budget.people) continue;
            const renderDistance = current.size + outing.members.length <= budget.rigs ? distance : Math.max(NEAR**2, distance);
            const eligible = load && distance < NEAR ** 2
                ? outing.members.filter(member => usesStreetSkeletalRig(member, outing, catalog)).length : 0;
            const animate = eligible > 0 && animatedCount + eligible <= budget.animated;
            if (animate) animatedCount += eligible;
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
                const { x, y } = memberPosition(pose, outing, n);
                renderResident(actor, pose, outing, n, x, y, renderDistance, seed, time, climate.season, climate.weather, crowd, catalog,
                    animate && usesStreetSkeletalRig(member, outing, catalog) ? load : undefined);
                current.add(actor);
            });
        }
        crowd.end();
        for (const actor of visible) if (!current.has(actor)) detach(actor);
        visible.clear();
        for (const actor of current) visible.add(actor);
        while (cache.size > budget.people + 20) {
            const oldest = cache.keys().next().value!;
            cache.get(oldest)?.streetProp?.dispose();
            cache.delete(oldest);
        }
    }
    return { advance, render, solidsNear, dispose, addPavements: visit.addPavements };
}

export function createStreetWalkers(...args: Parameters<typeof createStreetPedestrians>) {
    return createStreetPedestrians(...args).render;
}
