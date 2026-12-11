import * as THREE from 'three';
import type { Person } from '../../world/actors.js';
import { leashSag } from '../../world/people-equipment.js';
import { accessoryMesh, reach } from '../../world/person-accessories.js';
import { box, cyl, material, merged, peopleContacts, peopleEquipment, peopleGrips, peopleModels, peoplePivots } from '../../world/person-model.js';
import type { PersonPose, PilotProp } from './behavior-pilot.js';
import type { HandSide, PilotRig } from './behavior-rig.js';

type Character = { fallback: Person; rig?: PilotRig; height: number };
const FORWARD = new THREE.Vector3(1, 0, 0), UP = new THREE.Vector3(0, 0, 1), DOWN = new THREE.Vector3(0, 0, -1);
const RIGHT_PALM = new THREE.Vector3(0, 1, 0), LEFT_PALM = new THREE.Vector3(0, -1, 0);
const PARCEL_RIGHT = new THREE.Vector3(0, .88, .48), PARCEL_LEFT = new THREE.Vector3(0, -.88, .48);
const DOG_FINGERS = new THREE.Vector3(.35, 0, -.94);
const PHONE_GRIP = peopleGrips.Phone.hand.position;
const BROOM_TOP = 1.36;

function gripTarget(character: Character, side: HandSide, object: THREE.Object3D, target: THREE.Vector3,
    fingers: THREE.Vector3, normal: THREE.Vector3, curl: number) {
    object.localToWorld(target);
    fingers.transformDirection(object.matrixWorld);
    normal.transformDirection(object.matrixWorld);
    if (character.rig?.hold(side, target, fingers, normal, curl)) return target;
    const person = character.fallback;
    reach(person, side, target);
    const marker = peopleGrips[person.outfit!][side === 0 ? 'R' : 'L'];
    return person.elbows[side].localToWorld(target.fromArray(marker.position).multiplyScalar(person.scale));
}

function createDog(parent: THREE.Group, owner: THREE.Group, kind: 'DogSmall' | 'DogLarge') {
    const root = new THREE.Group(), parts = new Map<string, THREE.Mesh>();
    root.name = 'Собака на поводке';
    root.userData.collidable = false;
    parent.add(root);
    for (const name of Object.keys(peopleModels[kind].segments)) {
        const part = accessoryMesh(name), pivot = peoplePivots[name];
        part.position.fromArray(pivot.position);
        (pivot.parent ? parts.get(pivot.parent)! : root).add(part);
        parts.set(name, part);
    }
    const head = parts.get(kind + '_Head')!, tail = parts.get(kind + '_Tail')!;
    const harness = peopleGrips[kind].harness;
    const { leashLength, gaitOrder } = peopleEquipment[kind];
    const paws = gaitOrder.map(limb => {
        const name = kind + '_' + limb;
        return { mesh: parts.get(name)!, contact: new THREE.Vector3().fromArray(peopleContacts[kind][name].position) };
    });
    const stride = kind === 'DogSmall' ? .24 : .36;
    const geometry = new THREE.BufferGeometry(), cord = new THREE.BufferAttribute(new Float32Array(39), 3);
    geometry.setAttribute('position', cord.setUsage(THREE.DynamicDrawUsage));
    const cordMaterial = new THREE.LineBasicMaterial({ color: 0x343132 });
    const leash = new THREE.Line(geometry, cordMaterial);
    leash.name = 'Поводок';
    leash.frustumCulled = false;
    root.add(leash);
    const start = new THREE.Vector3(), end = new THREE.Vector3(), point = new THREE.Vector3(), sagDirection = new THREE.Vector3();
    const direction = new THREE.Vector3(), normal = new THREE.Vector3();

    return {
        update(pose: PersonPose, character: Character, detail: boolean) {
            const dog = pose.dog;
            root.visible = !!dog;
            if (!dog) return;
            root.position.set(dog.x, dog.y, dog.z);
            root.rotation.z = dog.heading;
            const pace = THREE.MathUtils.smoothstep(pose.speed, .045, .28), sniff = 1 - pace;
            const cycle = dog.phase * Math.PI * 2;
            for (let i = 0; i < paws.length; i++) {
                const { mesh, contact } = paws[i], phase = (dog.phase + i * .25) % 1;
                const step = phase < .60 ? .5 - phase / .60 : -.5 + (phase - .60) / .40;
                mesh.rotation.y = -Math.asin(THREE.MathUtils.clamp(step * stride / -contact.z, -.85, .85)) * pace;
                const lift = phase < .60 ? 0 : .042 * Math.sin((phase - .60) / .40 * Math.PI) * pace;
                mesh.position.z = -point.copy(contact).applyEuler(mesh.rotation).z + lift;
            }
            head.rotation.y = .36 * sniff + .035 * Math.sin(cycle);
            head.rotation.z = .11 * Math.sin(cycle * .5) * sniff;
            tail.rotation.z = (.18 + .12 * pace) * Math.sin(cycle * 2);
            leash.visible = detail;
            if (!detail) return;

            const dx = dog.x - pose.x, dy = dog.y - pose.y, c = Math.cos(pose.heading), s = Math.sin(pose.heading);
            const hand = dy * c - dx * s < 0 ? 0 : 1;
            start.set(THREE.MathUtils.clamp(dx * c + dy * s, .07, .22), (hand === 0 ? -1 : 1) * .16 * character.height,
                character.height * .49 + .016 * Math.sin(cycle));
            gripTarget(character, hand, owner, start, direction.copy(DOG_FINGERS), normal.copy(hand === 0 ? RIGHT_PALM : LEFT_PALM), .75);
            root.worldToLocal(start);
            parts.get(harness.part)!.localToWorld(end.fromArray(harness.position));
            root.worldToLocal(end);
            const distance = start.distanceTo(end);
            sagDirection.subVectors(end, start).normalize();
            sagDirection.multiplyScalar(sagDirection.z).add(DOWN).normalize();
            const sag = leashSag(distance, Math.min(leashLength, distance + .27));
            for (let i = 0; i < cord.count; i++) {
                const t = i / (cord.count - 1);
                point.copy(start).lerp(end, t).addScaledVector(sagDirection, 4 * sag * t * (1 - t));
                cord.setXYZ(i, point.x, point.y, Math.max(.015, point.z));
            }
            cord.needsUpdate = true;
        },
        hide() { root.visible = false; },
        dispose() { root.removeFromParent(); geometry.dispose(); cordMaterial.dispose(); },
    };
}

function parcelMesh() {
    const mesh = new THREE.Mesh(merged([
        box(.32, .43, .28, 0, 0, 0, 0xb99064),
        box(.322, .053, .283, 0, .012, 0, 0xd5b78c),
        box(.104, .076, .0015, .04, -.098, .141, 0xe7e4d5),
        box(.040, .035, .0025, .053, -.101, .142, 0x4d4c46),
    ]), material);
    mesh.name = 'Посылка';
    return mesh;
}

function broomMesh() {
    const bristles = Array.from({ length: 9 }, (_, i) => box(.082, .032, .097, 0,
        (i - 4) * .031, .055 + (i % 3) * .003, i % 2 ? 0x806241 : 0x65523c));
    const mesh = new THREE.Mesh(merged([
        ...bristles,
        box(.075, .29, .041, 0, 0, .111, 0x4e5c55),
        cyl(.014, .014, BROOM_TOP - .11, 0, 0, (BROOM_TOP + .11) / 2, 0xa6845a),
        cyl(.016, .016, .15, 0, 0, BROOM_TOP - .08, 0x414c4c),
    ]), material);
    mesh.name = 'Метла';
    return mesh;
}

export function createPilotProp(parent: THREE.Group, owner: THREE.Group, kind: PilotProp, identity: number) {
    if (kind === 'dog') return createDog(parent, owner, identity % 2 ? 'DogSmall' : 'DogLarge');
    const held = kind === 'parcel' ? parcelMesh() : kind === 'tools' ? broomMesh() : accessoryMesh('Phone');
    if (kind === 'phone') held.name = 'Телефон';
    held.userData.collidable = false;
    held.castShadow = true;
    owner.add(held);
    const point = new THREE.Vector3(), axis = new THREE.Vector3(), normal = new THREE.Vector3(), head = new THREE.Vector3();
    let engaged = 0, time = -1;

    return {
        update(pose: PersonPose, character: Character, detail: boolean, seconds: number) {
            held.visible = detail;
            if (!detail) { time = -1; return; }
            const height = character.height, cycle = pose.phase * 2 * Math.PI;
            if (kind === 'parcel') {
                const scale = THREE.MathUtils.clamp(height / 1.70, .88, 1.07);
                held.scale.setScalar(scale);
                held.rotation.set(0, -.03, .021 * Math.sin(cycle));
                held.position.set(.32 * scale, 0, height * .655 + .012 * Math.sin(2 * cycle));
                gripTarget(character, 0, held, point.set(-.032, -.206, -.065), axis.copy(FORWARD), normal.copy(PARCEL_RIGHT), .28);
                gripTarget(character, 1, held, point.set(-.032, .206, -.065), axis.copy(FORWARD), normal.copy(PARCEL_LEFT), .28);
            } else if (kind === 'tools') {
                const working = pose.state === 'idle';
                const sweep = Math.sin(cycle), bob = .014 * Math.sin(2 * cycle);
                held.position.set(working ? .50 + .09 * Math.cos(2 * cycle) : .44, working ? .24 * sweep : -.34, working ? .023 : .15 + bob);
                const handleX = working ? .16 : .09, handleY = working ? -.08 : -.30;
                axis.set(handleX - held.position.x, handleY - held.position.y, height * .71 - held.position.z).normalize();
                held.quaternion.setFromUnitVectors(UP, axis);
                gripTarget(character, 0, held, point.set(0, 0, BROOM_TOP * (working ? .87 : .82)), axis.copy(FORWARD), normal.copy(RIGHT_PALM), .95);
                if (working) gripTarget(character, 1, held, point.set(0, 0, BROOM_TOP * .95), axis.copy(FORWARD), normal.copy(LEFT_PALM), .8);
            } else {
                const calling = pose.clip === 'phone' ? 1 : 0;
                engaged = time < 0 || seconds < time ? calling : THREE.MathUtils.lerp(engaged, calling, Math.min(1, (seconds - time) * 7));
                time = seconds;
                (character.rig?.head ?? character.fallback.head).getWorldPosition(head);
                owner.worldToLocal(head);
                head.add(point.set(.044, -.115, .048));
                held.position.set(.055 + .031 * Math.sin(cycle), -.16 * height, .47 * height).lerp(head, engaged);
                held.rotation.set(0, .24 * (1 - engaged) - .12, Math.PI / 2, 'ZYX');
                gripTarget(character, 0, held, point.fromArray(PHONE_GRIP), axis.copy(UP), normal.copy(FORWARD), .34);
            }
        },
        hide() { held.visible = false; time = -1; },
        dispose() {
            held.removeFromParent();
            if (kind !== 'phone') held.geometry.dispose();
        },
    };
}
