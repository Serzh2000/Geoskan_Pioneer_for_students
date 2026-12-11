import * as THREE from 'three';
import { createPerson, poseNow, type PoseMode } from '../../world/actors.js';
import { loadCityPedestrian, pedestrianAnimationSlot, type PedestrianAnimation } from '../../world/animated-pedestrian.js';
import { BRAKE_DIM, BRAKE_LIT, createCar, VEHICLE_MATERIALS } from '../../world/car-model.js';
import { cityPeopleCatalogUnavailable, currentCityPeopleCatalog, prepareVisibleCityPeople, resolveCityPedestrian,
    type CityPedestrianItem, type CityPeopleCatalog } from '../../world/city-pedestrian-catalog.js';
import { createBakedCrowd } from '../../world/pedestrian-crowd-lod.js';
import type { CivilianSex } from '../../world/person-appearance.js';
import { civilianOutfit, type BodyProfile } from '../../world/person-model.js';
import { placeRoadVehicle } from '../../world/road-vehicle.js';
import type { BehaviorFrame, PersonPose, VehiclePose } from './behavior-pilot.js';
import { createPilotProp } from './behavior-props.js';
import { createPilotRig, type PilotRig } from './behavior-rig.js';
import { createBenchSeat, PILOT_BENCH_TOP } from './behavior-seat.js';
import { createPilotSignals } from './behavior-signals.js';
import type { PilotSite } from './behavior-site.js';
import { turnSteps } from '../../world/pedestrian-turn.js';

const MAX_RIGS = 8;
const RIG_RANGE = 23;
const LOD_RANGE = 39;
const RANGE = 125;
const CARS = [0xd8dad7, 0x526271, 0x365761, 0x9f5350];
const LOCAL_CLOTHES = new Set(['casual', 'jacket', 'school', 'sports', 'business']);

function profileOf(pose: PersonPose): BodyProfile {
    if (pose.activity === 'family' && pose.groupMember === 1) return 'Schoolkid';
    if (pose.activity === 'bus_stop' && pose.id % 2 === 0) return 'Elder';
    if (pose.activity === 'walk') {
        if (pose.identity % 7 < 2) return 'Elder';
        if (pose.identity % 7 === 2) return 'Teen';
    }
    return 'Adult';
}

function sexOf(pose: PersonPose): CivilianSex {
    if (pose.activity === 'worker') return 'male';
    if (pose.activity === 'parcel') return pose.id % 2 ? 'male' : 'female';
    if (pose.activity === 'family') return (pose.id + Math.floor(pose.id / 2)) % 2 ? 'male' : 'female';
    return (pose.identity >>> 4) % 2 ? 'male' : 'female';
}

function cityCast(catalog: CityPeopleCatalog, pose: PersonPose, profile: BodyProfile, sex: CivilianSex) {
    const style = pose.activity === 'worker' ? 'construction' : pose.activity === 'parcel' ? 'courier'
        : pose.activity === 'run' ? 'sports' : undefined;
    const items = catalog.items.filter(item => style ? item.wardrobeStyle === style : LOCAL_CLOTHES.has(item.wardrobeStyle ?? ''));
    const look = { profile, sex, identity: pose.identity, season: 'autumn' };
    return resolveCityPedestrian({ items }, look) ?? resolveCityPedestrian(catalog, look);
}

function animationFor(pose: PersonPose): PedestrianAnimation {
    if (pose.clip === 'idle' && pose.state === 'waiting') return 'wait';
    return pose.clip === 'look_up' ? 'idle' : pose.clip;
}

function newResident(group: THREE.Group, initial: PersonPose) {
    const profile = profileOf(initial), sex = sexOf(initial), seed = initial.identity;
    const root = new THREE.Group();
    root.name = 'Житель · ' + initial.id;
    Object.assign(root.userData, { pilotPersonId: initial.id, activity: initial.activity, profile, sex, collidable: false });
    const outfit = civilianOutfit(profile, seed, 'autumn', profile === 'Schoolkid', false, sex);
    const fallback = createPerson('civilian', seed, { profile, sex, identity: seed, outfit, silhouetteOnly: true,
        stride: initial.activity === 'run' ? 'jog' : undefined });
    fallback.root.name = 'Модель пешехода';
    root.add(fallback.root);
    group.add(root);
    return {
        root, profile, sex, fallback, scale: fallback.root.scale.clone(), slot: pedestrianAnimationSlot(),
        item: undefined as CityPedestrianItem | undefined, rig: undefined as PilotRig | undefined,
        seat: undefined as ReturnType<typeof createBenchSeat>,
        prop: initial.prop && createPilotProp(group, root, initial.prop, seed),
    };
}

function newCar(group: THREE.Group, pose: VehiclePose) {
    const root = createCar(CARS[pose.id % CARS.length], pose.kind);
    root.name = 'Машина · ' + pose.id;
    root.userData.pilotVehicleId = pose.id;
    const lens = root.children.find(child => child instanceof THREE.Mesh && child.material === VEHICLE_MATERIALS.taillight) as THREE.Mesh;
    const brake = VEHICLE_MATERIALS.taillight.clone();
    lens.material = brake;
    group.add(root);
    return { root, brake, speed: pose.speed };
}

function gaze(pose: PersonPose, partner?: PersonPose) {
    if (pose.lookYaw !== undefined) return THREE.MathUtils.clamp(pose.lookYaw, -.75, .75);
    if (!partner || pose.clip !== 'talk') return 0;
    const angle = Math.atan2(partner.y - pose.y, partner.x - pose.x) - pose.heading;
    return THREE.MathUtils.clamp(Math.atan2(Math.sin(angle), Math.cos(angle)), -.7, .7);
}

function poseFallback(person: ReturnType<typeof createPerson>, pose: PersonPose, yaw: number, pitch: number, time: number, dt: number) {
    const clip = pose.clip;
    const mode: PoseMode = clip === 'walk' || clip === 'run' || clip === 'sit' ? clip : 'idle';
    if (!person.body.visible || !dt) person.motion.init = false;
    person.motion.has = false;
    person.motion.vs = pose.speed;
    person.phase = pose.phase * Math.PI * 2;
    const seat = mode === 'sit' ? (PILOT_BENCH_TOP - pose.z) / person.root.scale.z : undefined;
    poseNow(person, mode, dt, 1, seat, 0, time + pose.identity % 37);
    person.head.rotation.y = -pitch;
    person.head.rotation.z += yaw;
    if (clip === 'talk') {
        const side = pose.groupMember === 1 ? 1 : 0;
        const gesture = .25 + .60 * Math.max(0, Math.sin(person.phase));
        person.arms[side].rotation.y -= .26 * gesture;
        person.elbows[side].rotation.y -= .95 * gesture;
    }
}

/** Visuals consume the simulation snapshot. The camera only determines the level of detail. */
export function createPilotView(parent: THREE.Group, site: PilotSite) {
    const group = new THREE.Group();
    group.name = 'Областная · жители и транспорт';
    group.userData.collidable = false;
    parent.add(group);
    const crowd = createBakedCrowd(group, 30), signals = createPilotSignals(group, site);
    const residents = new Map<number, ReturnType<typeof newResident>>(), cars = new Map<number, ReturnType<typeof newCar>>();
    const localEye = new THREE.Vector3();
    const graphics = typeof WebGLRenderingContext !== 'undefined';
    const [seatEntry, seatAnchor] = site.benchAccess?.points ?? [];
    const benchHeading = seatEntry && seatAnchor && Math.atan2(seatEntry[1] - seatAnchor[1], seatEntry[0] - seatAnchor[0]);
    let lastTime = -1, disposed = false;

    function update(frame: BehaviorFrame, eye: THREE.Vector3) {
        if (disposed) return;
        const changed = frame.time !== lastTime;
        const dt = lastTime < 0 ? 0 : THREE.MathUtils.clamp(frame.time - lastTime, 0, .10);
        lastTime = frame.time;
        group.worldToLocal(localEye.copy(eye));
        signals.update(frame.signal);
        const nearby = Math.hypot(localEye.x - site.center[0], localEye.y - site.center[1], localEye.z) < RANGE + 80;
        if (graphics && nearby && frame.people.length) prepareVisibleCityPeople();
        const catalog = graphics ? currentCityPeopleCatalog() : undefined;
        const loading = graphics && !catalog && !cityPeopleCatalogUnavailable();
        crowd.begin();
        const byGroup = new Map<number, PersonPose>();
        const ranked = (nearby && !loading ? frame.people : []).map(pose => {
            if (pose.groupId !== undefined && pose.groupMember === 0) byGroup.set(pose.groupId, pose);
            const distance = Math.hypot(pose.x - localEye.x, pose.y - localEye.y, pose.z + .85 - localEye.z);
            return { pose, distance, rank: distance - (residents.get(pose.id)?.slot.instance ? 2 : 0) };
        }).sort((a, b) => a.rank - b.rank || a.pose.id - b.pose.id);
        const partners = new Map<number, PersonPose>();
        for (const { pose } of ranked) {
            if (pose.groupId === undefined || pose.groupMember !== 1) continue;
            const other = byGroup.get(pose.groupId);
            if (other) { partners.set(pose.id, other); partners.set(other.id, pose); }
        }

        const seen = new Set<number>();
        let rigs = 0;
        for (const { pose, distance, rank } of ranked) {
            seen.add(pose.id);
            const actor = residents.get(pose.id) ?? newResident(group, pose);
            residents.set(pose.id, actor);
            const { root, fallback, slot, prop } = actor;
            root.visible = distance < RANGE;
            if (!root.visible) { slot.clear(root); actor.rig = actor.seat = undefined; prop?.hide(); continue; }
            root.position.set(pose.x, pose.y, pose.z);
            root.rotation.z = pose.clip === 'sit' ? benchHeading ?? pose.heading : pose.heading;
            if (catalog && !actor.item) {
                actor.item = cityCast(catalog, pose, actor.profile, actor.sex);
                if (actor.item) {
                    root.userData.cityPedestrianId = actor.item.id;
                    fallback.root.scale.copy(actor.scale).multiplyScalar(actor.item.height / fallback.size.height);
                }
            }
            const item = actor.item, look = fallback.appearance!;
            const wanted = !!item && rank < RIG_RANGE && rigs < MAX_RIGS;
            if (wanted) rigs++;
            slot.update(root, wanted, () => loadCityPedestrian(item!, 1, look), () => {
                actor.rig = createPilotRig(slot.instance!);
                actor.seat = undefined;
            }, item?.id);
            const model = slot.instance;
            if (!model) actor.rig = actor.seat = undefined;
            const mode = pose.turn ? 'idle' : animationFor(pose), height = item?.height ?? fallback.size.height;
            const yaw = gaze(pose, partners.get(pose.id));
            const pitch = pose.lookPitch || (pose.activity === 'worker' && pose.state === 'idle' ? -.20 : 0);
            let lod: 'mid' | 'far' = distance < LOD_RANGE ? 'mid' : 'far';
            const simpleMode = pose.turn ? 'turn' : mode === 'walk' || mode === 'run' || mode === 'sit' ? mode : 'idle';
            const phase = pose.turn ? pose.turn.progress * turnSteps(pose.turn.angle) * Math.PI : pose.phase * 2 * Math.PI;
            let baked = false;
            if (!model && item) {
                const add = (tier: 'mid' | 'far') => crowd.add(look, root, 1, simpleMode, phase, tier, item, PILOT_BENCH_TOP - pose.z);
                baked = add(lod);
                if (!baked) {
                    const other = lod === 'mid' ? 'far' : 'mid';
                    const pending = crowd.cityPending(item, lod);
                    if ((!pending || root.userData.renderLevel === other) && add(other)) {
                        lod = other;
                        baked = true;
                    } else if (pending || crowd.cityPending(item, other) || slot.pending) {
                        root.visible = false;
                        prop?.hide();
                        continue;
                    }
                }
            }

            if (model) {
                actor.rig?.restore();
                actor.seat?.restore();
                model.update(mode, pose.speed, mode === 'sit' ? 0 : dt, yaw, undefined, { phase: pose.phase, gazePitch: pitch, turn: pose.turn });
                if (mode === 'sit' && actor.rig) {
                    actor.seat ??= createBenchSeat(model, actor.rig);
                    actor.seat?.align(pose.z);
                }
            } else if (!baked) {
                poseFallback(fallback, pose, yaw, pitch, frame.time, dt);
            }
            fallback.body.visible = !model && !baked;
            prop?.update(pose, { fallback, rig: actor.rig, height }, !baked, frame.time);
            Object.assign(root.userData, { state: pose.state, clip: mode, renderLevel: model ? 'hero' : baked ? lod : 'rig' });
        }
        for (const [id, actor] of residents) {
            if (seen.has(id)) continue;
            actor.slot.clear(actor.root);
            actor.rig = actor.seat = undefined;
            actor.root.visible = false;
            actor.prop?.hide();
        }
        crowd.end();

        for (const car of cars.values()) car.root.visible = false;
        for (const pose of nearby ? frame.vehicles : []) {
            const car = cars.get(pose.id) ?? newCar(group, pose);
            cars.set(pose.id, car);
            car.root.visible = pose.visible;
            if (pose.visible) {
                placeRoadVehicle(car.root, () => pose.z, pose.x, pose.y, pose.heading);
                if (changed) {
                    const stopping = pose.speed < .35 || pose.speed < car.speed - .025;
                    car.brake.emissive.setHex(stopping ? BRAKE_LIT : BRAKE_DIM);
                }
            }
            car.speed = pose.speed;
        }
    }

    function dispose() {
        if (disposed) return;
        disposed = true;
        parent.removeEventListener('removed', dispose);
        signals.dispose();
        crowd.dispose();
        for (const actor of residents.values()) {
            actor.slot.clear(actor.root);
            actor.prop?.dispose();
        }
        for (const vehicle of cars.values()) vehicle.brake.dispose();
        residents.clear();
        cars.clear();
        group.clear();
        group.removeFromParent();
    }

    parent.addEventListener('removed', dispose);
    return {
        group, update, dispose,
        heightOf(id: number) {
            const actor = residents.get(id);
            return actor && (actor.item?.height ?? actor.fallback.size.height);
        },
    };
}
