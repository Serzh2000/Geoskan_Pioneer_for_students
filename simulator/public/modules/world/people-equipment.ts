import * as THREE from 'three';
import type { Person } from './actors.js';
import type { Pedestrian } from './pedestrians.js';
import { accessoryMesh, pedestrianHeight, pedestrianRig, reach, worldGrip, type Ground } from './person-accessories.js';
import { box, ell, material, merged, peopleContacts, peopleEquipment, peopleGrips, peopleModels, peoplePivots } from './person-model.js';
import { isDog, type MobileGear } from './people-routines.js';

const equipmentProxy = new Map<MobileGear, THREE.BufferGeometry>();
const dark = 0x41434a;
function proxy(kind: MobileGear) {
    const existing = equipmentProxy.get(kind);
    if (existing) return existing;
    const dog = isDog(kind), small = kind === 'DogSmall';
    const radius = kind === 'Bicycle' ? .225 : .0825;
    const geometry = dog ? merged([
        ell(.39, .12, .16, 0, 0, .45, 0x7a5030, 7, 4),
        ell(.16, .10, .12, .30, 0, .55, 0x835f39, 6, 3),
        box(.47, .15, .34, -.04, 0, .17, 0x664626),
    ]) : merged([
        ell(radius, .034, radius, -radius * 1.9, 0, radius, dark, 6, 4),
        ell(radius, .034, radius, radius * 1.9, 0, radius, dark, 6, 4),
        box(kind === 'Bicycle' ? .7 : .48, .095, .06, 0, 0, kind === 'Bicycle' ? .40 : .13, 0x42818d),
        box(.045, .045, .59, radius * 1.7, 0, .45, 0x3d535d),
    ]);
    if (small) geometry.scale(.53, .56, .50);
    equipmentProxy.set(kind, geometry);
    return geometry;
}

const target = new THREE.Vector3(), axis = new THREE.Vector3(), bend = new THREE.Vector3(), kneeAt = new THREE.Vector3();
const down = new THREE.Vector3(0, 0, -1), q = new THREE.Quaternion();
function reachFoot(person: Person, side: number, point: THREE.Vector3) {
    if (pedestrianRig(person)?.plantFoot(side ? 1 : 0, point, person.size.sole)) return;
    const hip = person.legs[side], knee = person.knees[side], foot = person.ankles[side];
    target.copy(point); target.z += person.size.sole;
    person.body.worldToLocal(target).sub(hip.position);
    axis.copy(target).normalize();
    const a = person.size.thigh, b = person.size.shin;
    const d = THREE.MathUtils.clamp(target.length(), Math.abs(a - b) + .001, a + b - .001);
    const t = (a * a - b * b + d * d) / (2 * d);
    bend.set(1, 0, 0).addScaledVector(axis, -axis.x).normalize();
    kneeAt.copy(axis).multiplyScalar(t).addScaledVector(bend, Math.sqrt(Math.max(0, a * a - t * t)));
    hip.quaternion.setFromUnitVectors(down, bend.copy(kneeAt).normalize());
    bend.copy(axis).multiplyScalar(d).sub(kneeAt).normalize().applyQuaternion(q.copy(hip.quaternion).invert());
    knee.quaternion.setFromUnitVectors(down, bend);
    foot.quaternion.copy(hip.quaternion).multiply(knee.quaternion).invert();
}

/** Parabolic slack, with its derivative capped so the whole cord fits the specified length. */
export function leashSag(distance: number, limit: number): number {
    return Math.sqrt(Math.max(0, limit * limit - distance * distance)) / 4;
}
const LEASH_MATERIAL = new THREE.LineBasicMaterial({ color: 0x423b34 });
const cordStart = new THREE.Vector3(), cordEnd = new THREE.Vector3(), cordDown = new THREE.Vector3();
const pose = new THREE.Vector3(), steerAxis = new THREE.Vector3();

export class MobileEquipment {
    readonly root = new THREE.Group();
    private readonly detailed = new THREE.Group();
    private readonly simple: THREE.Mesh;
    private readonly parts = new Map<string, THREE.Mesh>();
    private readonly leash?: THREE.Line;
    private lastHeading: number | undefined;

    constructor(readonly kind: MobileGear) {
        this.root.name = kind; this.root.userData.collidable = false;
        this.root.add(this.detailed);
        for (const name of Object.keys(peopleModels[kind].segments)) {
            const piece = accessoryMesh(name), pivot = peoplePivots[name];
            const parent = pivot.parent ? this.parts.get(pivot.parent) : undefined;
            piece.position.fromArray(pivot.position);
            (parent ?? this.detailed).add(piece); this.parts.set(name, piece);
        }
        this.simple = new THREE.Mesh(proxy(kind), material);
        this.simple.userData.collidable = false; this.root.add(this.simple);
        if (isDog(kind)) {
            const geometry = new THREE.BufferGeometry();
            geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(27), 3));
            this.leash = new THREE.Line(geometry, LEASH_MATERIAL);
            this.leash.frustumCulled = false; this.leash.userData.collidable = false;
            this.root.add(this.leash);
        }
        this.root.visible = false;
    }

    update(person: Person, ped: { pace: number; day?: Pick<NonNullable<Pedestrian['day']>, 'gearPose' | 'mounted' | 'rest'> }, ground: Ground, lod: number, idlePhase = 0) {
        const day = ped.day!, gear = day.gearPose!;
        const kind = this.kind, dog = isDog(kind);
        const z = ground(gear.x, gear.y);
        this.root.position.set(gear.x, gear.y, z); this.root.rotation.z = gear.heading;
        this.root.visible = true; this.simple.visible = lod >= 2; this.detailed.visible = lod < 2;
        if (this.leash) this.leash.visible = lod < 2;
        if (lod >= 2) return;
        if (dog) {
            const spec = peopleEquipment[kind], stride = kind === 'DogSmall' ? .25 : .42;
            const moving = ped.pace > .07 && !(day.rest && day.rest > 0);
            for (const [i, limb] of spec.gaitOrder.entries()) {
                const name = kind + '_' + limb, paw = this.parts.get(name)!;
                const phase = (gear.distance / stride + (ped.pace > 1.45 ? (i % 2) * .5 : i * .25)) % 1;
                const step = phase < .60 ? .5 - phase / .60 : -.5 + (phase - .60) / .40;
                const contact = peopleContacts[kind][name].position;
                paw.rotation.y = moving ? -Math.asin(THREE.MathUtils.clamp(step * stride / -contact[2], -.85, .85)) : 0;
                paw.position.z = peoplePivots[name].position[2];
                if (lod === 0) {
                    paw.localToWorld(pose.fromArray(contact));
                    this.root.parent?.worldToLocal(pose);
                    paw.position.z += ground(pose.x, pose.y) - pose.z +
                        (moving && phase > .6 ? .045 * Math.sin((phase - .60) / .4 * Math.PI) : 0);
                }
            }
            const sniffing = THREE.MathUtils.clamp(day.rest ?? 0, 0, 1);
            const head = this.parts.get(kind + '_Head')!;
            head.rotation.y = sniffing * (.34 + .045 * Math.sin(idlePhase * 3.8));
            head.rotation.z = sniffing * .11 * Math.sin(idlePhase * 1.8);
            this.parts.get(kind + '_Tail')!.rotation.z = .29 * Math.sin(gear.distance * 10) +
                sniffing * .12 * Math.sin(idlePhase * 4.2);
            this.updateLeash(person, spec.leashLength, lod === 0);
            return;
        }
        const bike = kind === 'Bicycle';
        const radius = peopleEquipment[kind].wheelRadius;
        this.parts.get(kind + '_Rear')!.rotation.y = gear.distance / radius;
        this.parts.get(kind + '_Front')!.rotation.y = gear.distance / radius;
        const steering = this.parts.get(kind + '_Steer')!, delta = gear.heading - (this.lastHeading ?? gear.heading);
        steering.quaternion.setFromAxisAngle(steerAxis.fromArray(peoplePivots[steering.name].axis),
            THREE.MathUtils.clamp(delta * 4, -.30, .30));
        this.lastHeading = gear.heading;
        const crank = this.parts.get(kind + '_Crank');
        if (crank && day.mounted) {
            crank.rotation.y = gear.distance * 3.2;
            for (const sign of ['L', 'R']) this.parts.get(kind + '_Pedal_' + sign)!.rotation.y = -crank.rotation.y;
        }
        if (lod !== 0) return;
        for (const [i, side] of ['R', 'L'].entries()) {
            if (!day.mounted && i > 0) continue;
            const hand = peopleGrips[kind][day.mounted ? side : 'L'];
            reach(person, i, steering.localToWorld(pose.fromArray(hand.position)));
        }
        if (!day.mounted) return;
        if (bike) {
            for (const [i, side] of ['R', 'L'].entries()) {
                const pedal = peopleGrips.Bicycle['pedal_' + side];
                reachFoot(person, i, this.parts.get(pedal.part)!.localToWorld(pose.fromArray(pedal.position)));
            }
        } else {
            reachFoot(person, 0, this.root.localToWorld(pose.fromArray(peopleEquipment.Scooter.deck)));
            const phase = gear.distance % 1.45 / 1.45;
            this.root.localToWorld(pose.set(.2 - .48 * phase, .17, 0));
            pose.z = ground(pose.x, pose.y) + (phase < .58 ? 0 : .16 * Math.sin((phase - .58) / .42 * Math.PI));
            reachFoot(person, 1, pose);
        }
    }

    private updateLeash(person: Person, limit: number, gripDog: boolean) {
        if (gripDog) reach(person, 0, person.root.localToWorld(pose.set(.19, -.28, pedestrianHeight(person) * .51)));
        worldGrip(person, 0, cordStart);
        this.root.worldToLocal(cordStart);
        cordEnd.fromArray(peopleGrips[this.kind].harness.position);
        const distance = cordStart.distanceTo(cordEnd);
        cordDown.subVectors(cordEnd, cordStart).normalize();
        cordDown.multiplyScalar(cordDown.z).add(down).normalize();
        const sag = leashSag(distance, limit);
        const position = this.leash!.geometry.getAttribute('position');
        for (let i = 0; i < position.count; i++) {
            const t = i / (position.count - 1);
            pose.copy(cordStart).lerp(cordEnd, t).addScaledVector(cordDown, 4 * sag * t * (1 - t));
            position.setXYZ(i, pose.x, pose.y, Math.max(.01, pose.z));
        }
        position.needsUpdate = true;
    }

    dispose() { this.leash?.geometry.dispose(); }
}
