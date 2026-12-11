import * as THREE from 'three';
import type { Point2 } from '../environment/training/geography.js';
import type { Person } from './actors.js';
import type { AnimatedPedestrian } from './animated-pedestrian.js';
import { createPilotRig, type HandSide, type PilotRig } from '../environment/kudrovo/behavior-rig.js';
import { box, ell, material, peopleGeometry, peopleGrips, peoplePivots, strollerMount } from './person-model.js';
import { strollerBody, strollerWheel } from './stroller-detail.js';

export type Accessory = 'Stroller' | 'Cane' | 'Ball' | 'ShoppingBag' | 'ShoppingTrolley' | 'Umbrella' | 'Phone';
export type Ground = (x: number, y: number) => number;
export type WheeledPose = Point2 & { heading: number };
export const STROLLER_OFFSET = strollerMount.offset[0];
// Half-extents cover the Astra model including its handle and wheels.
export const STROLLER_HALF_LENGTH = strollerMount.footprint[0] / 2, STROLLER_HALF_WIDTH = strollerMount.footprint[1] / 2;

export function strollerAhead(x: number, y: number, heading: number): WheeledPose {
    return { x: x + STROLLER_OFFSET * Math.cos(heading), y: y + STROLLER_OFFSET * Math.sin(heading), heading };
}

/** Circle against the actual oriented footprint. Padding also covers the motion between sweep samples. */
export function strollerHitsCircle(p: WheeledPose, x: number, y: number, radius: number): boolean {
    const dx = x - p.x, dy = y - p.y;
    if (Math.abs(dx) > .55 + radius || Math.abs(dy) > .55 + radius) return false;
    const c = Math.cos(p.heading), s = Math.sin(p.heading);
    const ex = Math.max(0, Math.abs(c * dx + s * dy) - STROLLER_HALF_LENGTH);
    const ey = Math.max(0, Math.abs(c * dy - s * dx) - STROLLER_HALF_WIDTH);
    return ex * ex + ey * ey < radius * radius;
}

const parts: Partial<Record<Accessory, string[]>> = {
    Stroller: ['Stroller_Rear_L', 'Stroller_Rear_R', 'Stroller_Front_L', 'Stroller_Front_R'],
    ShoppingTrolley: ['ShoppingTrolley_Wheel_L', 'ShoppingTrolley_Wheel_R', 'ShoppingTrolley_Handle'],
};
export const STROLLER_WHEELS = parts.Stroller!.map(name => peoplePivots[name].position);
const [rearX, track] = STROLLER_WHEELS[0], frontX = STROLLER_WHEELS[2][0];
const wheelbase = frontX - rearX;
export const accessoryMesh = (name: string) => {
    const mesh = new THREE.Mesh(peopleGeometry(name), material);
    mesh.name = name; mesh.castShadow = true; mesh.userData.collidable = false;
    return mesh;
};
const proxies = {
    Stroller: box(.82, .54, .60, .03, 0, .33, 0x3b4048),
    ShoppingTrolley: box(.28, .38, .56, -.03, 0, .32, 0x514745),
    ShoppingBag: box(.27, .16, .28, 0, 0, .16, 0xe4d7bb),
    Cane: box(.025, .025, .85, 0, 0, .425, 0x4e3929),
    Ball: ell(.1, .1, .1, 0, 0, 0, 0xbe5038, 6, 4),
    Umbrella: ell(.48, .48, .11, 0, 0, .55, 0x547087, 8, 4),
    Phone: box(.014, .072, .15, 0, 0, 0, 0x242629),
};
const V = () => new THREE.Vector3();
const down = new THREE.Vector3(0, 0, -1);
const target = V(), axis = V(), bend = V(), elbow = V(), lower = V(), grip = V();
const compensation = new THREE.Quaternion(), inverse = new THREE.Quaternion();

const bindings = new WeakMap<Person, { actor: AnimatedPedestrian; rig: PilotRig; height: number }>();
const fingers = V(), palmNormal = V();

/** Restore IK before sampling the next clip. The procedural body remains a collision/pose reference only. */
export function bindPedestrianRig(person: Person, actor?: AnimatedPedestrian, height = person.size.height) {
    const previous = bindings.get(person);
    if (previous && previous.actor === actor) {
        previous.rig.restore();
        return previous.rig;
    }
    if (!actor) {
        bindings.delete(person);
        return;
    }
    const rig = createPilotRig(actor);
    bindings.set(person, { actor, rig, height });
    return rig;
}

export const pedestrianHeight = (person: Person) => bindings.get(person)?.height ?? person.size.height;
export const pedestrianRig = (person: Person) => bindings.get(person)?.rig;

export function worldGrip(person: Person, side: HandSide, at: THREE.Vector3) {
    const palm = pedestrianRig(person)?.palmPosition(side, at);
    if (palm) return palm;
    const mark = peopleGrips[person.outfit!][side === 0 ? 'R' : 'L'];
    return person.elbows[side].localToWorld(at.fromArray(mark.position).multiplyScalar(person.scale));
}

export function reach(person: Person, hand: number, point: THREE.Vector3) {
    const rig = pedestrianRig(person);
    if (rig) {
        person.root.updateWorldMatrix(true, false);
        fingers.set(1, 0, -.22).transformDirection(person.root.matrixWorld);
        palmNormal.set(0, hand ? -1 : 1, 0).transformDirection(person.root.matrixWorld);
        if (rig.hold(hand ? 1 : 0, target.copy(point), fingers, palmNormal, .72)) return;
    }
    const arm = person.arms[hand], forearm = person.elbows[hand];
    const mark = peopleGrips[person.outfit!][hand === 0 ? 'R' : 'L'];
    grip.fromArray(mark.position).multiplyScalar(person.scale);
    target.copy(point);
    person.upper.worldToLocal(target).sub(arm.position);
    axis.copy(target).normalize();
    const a = person.size.upperArm, b = grip.length();
    const d = THREE.MathUtils.clamp(target.length(), Math.abs(a - b) + .0001, a + b - .0001);
    const along = (a * a - b * b + d * d) / (2 * d);
    bend.copy(down).addScaledVector(axis, -down.dot(axis));
    if (bend.lengthSq() < .0001) bend.set(-1, 0, 0).addScaledVector(axis, axis.x);
    elbow.copy(axis).multiplyScalar(along).addScaledVector(bend.normalize(), Math.sqrt(Math.max(0, a * a - along * along)));
    arm.quaternion.setFromUnitVectors(down, elbow.normalize());
    inverse.copy(arm.quaternion).invert();
    lower.copy(axis).multiplyScalar(d).addScaledVector(elbow, -a).normalize().applyQuaternion(inverse);
    compensation.setFromUnitVectors(grip.normalize(), down);
    forearm.quaternion.setFromUnitVectors(down, lower).multiply(compensation);
}

const point = V(), nextPos = V();

/** Place the carried box and solve its two grips in both the detailed rig and cached silhouettes. */
export function positionParcel(person: Person, parcel: THREE.Object3D, grip: boolean) {
    const root = person.root, heading = root.rotation.z;
    const bob = .014 * Math.sin(person.phase * 2);
    const height = pedestrianHeight(person);
    parcel.scale.copy(root.scale).multiplyScalar(pedestrianRig(person) ? THREE.MathUtils.clamp(height / 1.7, .88, 1.07) : person.scale);
    const forward = .32 * parcel.scale.x;
    parcel.position.set(root.position.x + Math.cos(heading) * forward, root.position.y + Math.sin(heading) * forward,
        root.position.z + (pedestrianRig(person) ? height * .655 + bob : person.size.shoulderZ + (bob - .33) * parcel.scale.z));
    parcel.rotation.set(0, -.035, heading, 'ZYX');
    if (grip) {
        for (let side = 0; side < 2; side++) {
            point.set(-.02, side ? .22 : -.22, -.125);
            reach(person, side, parcel.localToWorld(point));
        }
    }
}

export class PersonAccessory {
    readonly root = new THREE.Group();
    private readonly wheels: THREE.Mesh[] = [];
    private readonly detail = new THREE.Group();
    private readonly proxy: THREE.Mesh;
    private readonly plant = V();
    private readonly kick = V();
    private kickHeading = 0;
    private lastCycle = -1;
    planted = false;

    constructor(readonly kind: Accessory, seed = 0) {
        const { root, detail } = this;
        root.name = kind;
        root.userData.collidable = false;
        root.add(detail);
        const body = accessoryMesh(kind);
        if (kind === 'Stroller') body.geometry = strollerBody(seed);
        detail.add(body);
        for (const name of parts[kind] ?? []) {
            const part = accessoryMesh(name), pivot = peoplePivots[name];
            if (kind === 'Stroller') part.geometry = strollerWheel(pivot.position[2]);
            part.position.fromArray(pivot.position);
            (pivot.parent === kind ? detail : detail.getObjectByName(pivot.parent!)!).add(part);
            if (!name.endsWith('Handle')) this.wheels.push(part);
        }
        this.proxy = new THREE.Mesh(proxies[kind], material);
        this.proxy.userData.collidable = false;
        root.add(this.proxy);
        root.visible = false;
    }

    update(person: Person, ground: Ground, cart?: WheeledPose, parked = false, lod = 0, moving = true, wheelTravel?: number, engagement = 1) {
        const { root, kind } = this, pos = person.root.position, heading = person.root.rotation.z;
        const c = Math.cos(heading), s = Math.sin(heading);
        const showGrip = lod === 0;
        const seated = person.mode === 'sit';
        this.proxy.visible = lod >= 2;
        this.detail.visible = lod < 2;
        if (kind === 'Stroller' || kind === 'ShoppingTrolley') {
            const at = cart ?? (kind === 'Stroller' ? strollerAhead(pos.x, pos.y, heading) :
                { x: pos.x - .44 * c - .31 * s, y: pos.y - .44 * s + .31 * c, heading: heading + Math.PI });
            const dx = at.x - root.position.x, dy = at.y - root.position.y;
            const turn = root.visible ? Math.atan2(Math.sin(at.heading - root.rotation.z), Math.cos(at.heading - root.rotation.z)) : 0;
            const angle = at.heading - turn / 2;
            const travel = wheelTravel ?? (root.visible ? dx * Math.cos(angle) + dy * Math.sin(angle) : 0);
            if (Math.abs(travel) < .5) for (const wheel of this.wheels) {
                wheel.rotation.y += (travel - wheel.position.y * turn) / wheel.position.z;
            }
            root.position.set(at.x, at.y, ground(at.x, at.y));
            root.rotation.set(0, 0, at.heading, 'ZYX');
            if (kind === 'Stroller' && lod < 2) {
                const c = Math.cos(at.heading), s = Math.sin(at.heading);
                const floor = (x: number, y: number) => ground(at.x + x * c - y * s, at.y + x * s + y * c);
                const rl = floor(rearX, track), rr = floor(rearX, -track);
                const fl = floor(frontX, track), fr = floor(frontX, -track);
                root.position.z = ((rl + rr) * frontX - (fl + fr) * rearX) / (2 * wheelbase);
                root.rotation.set(Math.atan2(rl + fl - rr - fr, 4 * track),
                    Math.atan2(rl + rr - fl - fr, 2 * wheelbase), at.heading, 'ZYX');
            }
            if (showGrip && !parked && !seated) {
                if (kind === 'Stroller') for (let hand = 0; hand < 2; hand++) {
                    point.fromArray(peopleGrips.Stroller[hand === 0 ? 'R' : 'L'].position);
                    reach(person, hand, root.localToWorld(point));
                }
                else {
                    const mark = peopleGrips.ShoppingTrolley.handle;
                    point.fromArray(mark.position);
                    reach(person, 1, root.getObjectByName(mark.part)!.localToWorld(point));
                }
            }
        } else if (kind === 'Cane') {
            const phase = (person.phase / (2 * Math.PI) + .75) % 1;
            const supporting = !moving || seated || phase < .59;
            const swing = supporting ? 0 : (phase - .59) / .41;
            const advance = !moving || seated ? .02 : person.strideLength * .62;
            nextPos.set(pos.x + advance * c + .33 * s, pos.y + advance * s - .33 * c, 0);
            nextPos.z = ground(nextPos.x, nextPos.y);
            if ((!this.planted && supporting) || !root.visible) this.plant.copy(nextPos);
            this.planted = supporting;
            root.position.copy(this.plant).lerp(nextPos, swing * swing * (3 - 2 * swing));
            if (!supporting) root.position.z = ground(root.position.x, root.position.y) + .09 * Math.sin(Math.PI * swing);
            root.rotation.set(0, 0, heading);
            root.scale.z = seated ? .83 : 1;
            if (showGrip) reach(person, 0, root.localToWorld(point.fromArray(peopleGrips.Cane.handle.position)));
        } else if (kind === 'Ball' && cart) {
            root.position.set(cart.x, cart.y, ground(cart.x, cart.y) + .10);
            root.rotation.set(0, person.phase, cart.heading);
        } else if (kind === 'Umbrella' || kind === 'Phone') {
            const dx = kind === 'Umbrella' ? .19 : .12 + .17 * engagement, dy = kind === 'Umbrella' ? -.18 : .23 - .11 * engagement;
            const height = pedestrianHeight(person), rig = pedestrianRig(person);
            const z = kind === 'Umbrella' ? height - .28 :
                person.size.hipZ + (height - .34 - person.size.hipZ) * engagement;
            root.position.set(pos.x + dx * c - dy * s, pos.y + dx * s + dy * c, pos.z + z);
            root.rotation.set(0, kind === 'Phone' ? -.4 : 0, heading);
            if (kind === 'Phone' && showGrip && rig?.head) {
                rig.head.getWorldPosition(point);
                person.root.worldToLocal(point);
                point.add(nextPos.set(.044, -.115, .048));
                nextPos.set(.15, -.16 * height, .50 * height).lerp(point, engagement);
                person.root.localToWorld(nextPos);
                root.parent?.worldToLocal(nextPos);
                root.position.copy(nextPos);
                root.rotation.set(0, .24 * (1 - engagement) - .12, heading + Math.PI / 2, 'ZYX');
            }
            if (showGrip) reach(person, kind === 'Umbrella' || rig?.head ? 0 : 1, root.localToWorld(point.fromArray(
                peopleGrips[kind][kind === 'Umbrella' ? 'handle' : 'hand'].position)));
        } else if (kind === 'Ball' && person.stride === 'skip' && moving) {
            const cycle = person.phase / (4 * Math.PI);
            if (Math.floor(cycle) !== this.lastCycle || !root.visible) {
                this.lastCycle = Math.floor(cycle);
                this.kick.set(pos.x + .24 * c, pos.y + .24 * s, 0);
                this.kickHeading = heading;
            }
            const u = cycle % 1;
            const distance = person.strideLength * 4 * (1 - (1 - u) ** 1.4);
            root.position.set(this.kick.x + distance * Math.cos(this.kickHeading), this.kick.y + distance * Math.sin(this.kickHeading), 0);
            root.position.z = ground(root.position.x, root.position.y) + .10 + .12 * Math.sin(Math.PI * u) ** 2;
            root.rotation.set(0, distance / .1, this.kickHeading);
        } else {
            // The hand drives the bag or carried ball. The bag hangs down and tilts gently with the stride.
            if (showGrip) {
                worldGrip(person, 0, point);
                root.parent?.worldToLocal(point);
            } else {
                const { shoulderY, hipZ } = person.size, swing = .07 * Math.sin(person.phase);
                point.set(pos.x + c * swing + s * shoulderY, pos.y + s * swing - c * shoulderY, pos.z + hipZ + .06);
            }
            root.rotation.set(0, kind === 'ShoppingBag' ? .14 * Math.sin(person.phase) : 0, heading);
            const local = peopleGrips[kind][kind === 'Ball' ? 'L' : 'handle'];
            root.position.copy(point.sub(nextPos.fromArray(local.position).applyEuler(root.rotation)));
        }
        root.visible = true;
    }
}
