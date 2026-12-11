import * as THREE from 'three';
import { jest } from '@jest/globals';
import type { BehaviorFrame, PersonPose } from '../public/modules/environment/kudrovo/behavior-pilot.js';
import { createPilotProp } from '../public/modules/environment/kudrovo/behavior-props.js';
import { createPilotRig } from '../public/modules/environment/kudrovo/behavior-rig.js';
import type { PilotSite } from '../public/modules/environment/kudrovo/behavior-site.js';
import { createPilotView } from '../public/modules/environment/kudrovo/behavior-view.js';
import { createPerson, poseNow } from '../public/modules/world/actors.js';
import { peopleGrips } from '../public/modules/world/person-model.js';

const site: PilotSite = {
    vehicle: { id: 'road', points: [[-30, 0], [30, 0]], width: 8 },
    crossing: { id: 'crossing', points: [[0, -5], [0, 5]], width: 2 },
    routes: [], signal: [0, 0], stop: [12, 6], center: [0, 0],
};

const metrics = {
    crossingsStarted: 0, crossingsCompleted: 0, carsStopped: 0, carsPassed: 0, blockedSteps: 0, recoveries: 0,
    maxUnplannedWait: 0, droneReactions: 0, droneYields: 0, benchVisits: 0, benchDenials: 0, queueAdvances: 0,
};

const standing: PersonPose = {
    id: 1, identity: 2, activity: 'walk', state: 'idle', clip: 'idle', phase: .22, routeId: 'walk',
    speed: 0, radius: .28, x: 0, y: 0, z: .02, heading: 0, lookPitch: 0,
};

it('uses the snapshot for vehicle pose and all crossing lamps and removes their resources with the map', () => {
    const scene = new THREE.Group(), map = new THREE.Group();
    map.position.set(17, 31, 0);
    map.rotation.z = .7;
    scene.add(map);
    const view = createPilotView(map, site);
    const frame: BehaviorFrame = { time: 1, metrics, signal: { vehicle: 'green', pedestrian: 'wait' }, people: [standing], vehicles: [
        { id: 0, kind: 'sedan', x: -2, y: -2, z: .01, heading: .21, speed: 4, length: 4.7, width: 1.8, visible: true },
    ] };
    const eye = map.localToWorld(new THREE.Vector3(3, 1, 2));
    view.update(frame, eye);
    expect(view.heightOf(standing.id)).toBeGreaterThan(1.5);
    expect(view.heightOf(standing.id + 1)).toBeUndefined();
    const car = view.group.children.find(child => child.userData.pilotVehicleId === 0)!;
    expect(car.position.toArray()).toEqual([-2, -2, .01]);
    expect(car.rotation.z).toBe(.21);
    const signals = view.group.getObjectByName('Регулируемый переход')!;
    const lamps = (key: string, state: string) => signals.children.find(child => child.userData[key] === state) as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
    const red = lamps('vehicleSignal', 'red'), green = lamps('vehicleSignal', 'green'), walk = lamps('pedestrianSignal', 'walk');
    const darkRed = red.material.color.getHex(), darkWalk = walk.material.color.getHex(), brightGreen = green.material.color.getHex();
    view.update({ ...frame, time: 2, signal: { vehicle: 'red', pedestrian: 'walk' } }, eye);
    expect(red.material.color.getHex()).not.toBe(darkRed);
    expect(walk.material.color.getHex()).not.toBe(darkWalk);
    expect(green.material.color.getHex()).not.toBe(brightGreen);
    const release = jest.spyOn(walk.geometry, 'dispose');
    scene.remove(map);
    view.dispose();
    expect(release).toHaveBeenCalledTimes(1);
    expect(map.children).toHaveLength(0);
    expect(view.heightOf(standing.id)).toBeUndefined();
});

it('anchors a slack leash to the visible hand and harness while articulating the dog', () => {
    const map = new THREE.Group(), owner = new THREE.Group();
    map.position.set(21, -5, .3);
    map.rotation.z = .46;
    map.add(owner);
    const fallback = createPerson('civilian', 5, { silhouetteOnly: true });
    owner.add(fallback.root);
    poseNow(fallback, 'idle', 0);
    const prop = createPilotProp(map, owner, 'dog', 2);
    const dogPose = { x: .45, y: -.64, z: 0, heading: .16, phase: .29 };
    const pose: PersonPose = { ...standing, activity: 'dog', prop: 'dog', speed: 1.1, dog: dogPose };
    const character = { fallback, height: fallback.size.height };
    prop.update(pose, character, true, 0);
    const dog = map.getObjectByName('DogLarge')!;
    const head = map.getObjectByName('DogLarge_Head')!, paw = map.getObjectByName('DogLarge_Fore_R')!;
    const walkHead = head.rotation.y, walkPaw = paw.rotation.y;
    const leash = map.getObjectByName('Поводок') as THREE.Line;
    const cord = leash.geometry.getAttribute('position');
    const at = (i: number) => new THREE.Vector3().fromBufferAttribute(cord, i);
    const hand = fallback.elbows[0].localToWorld(new THREE.Vector3().fromArray(peopleGrips[fallback.outfit!].R.position).multiplyScalar(fallback.scale));
    const harness = dog.localToWorld(new THREE.Vector3().fromArray(peopleGrips.DogLarge.harness.position));
    expect(leash.localToWorld(at(0)).distanceTo(hand)).toBeLessThan(1e-6);
    expect(leash.localToWorld(at(cord.count - 1)).distanceTo(harness)).toBeLessThan(1e-6);
    expect(at((cord.count - 1) / 2).z).toBeLessThan(at(0).lerp(at(cord.count - 1), .5).z - .035);
    prop.update({ ...pose, speed: 0 }, character, true, 1);
    expect(head.rotation.y).toBeGreaterThan(walkHead + .25);
    expect(paw.rotation.y).not.toBe(walkPaw);
    prop.dispose();
    expect(map.getObjectByName('Поводок')).toBeUndefined();
});

it('keeps both skeletal hands on the carried parcel under a transformed map', () => {
    const map = new THREE.Group(), owner = new THREE.Group(), model = new THREE.Group();
    map.position.set(-41, 18, .65);
    map.rotation.z = .65;
    map.add(owner);
    owner.rotation.z = -.8;
    owner.add(model);
    const hands = (['r', 'l'] as const).map((side, i) => {
        const arm = new THREE.Bone(), elbow = new THREE.Bone(), hand = new THREE.Bone(), middle = new THREE.Bone();
        arm.position.set(0, i ? .18 : -.18, 1.34);
        elbow.position.y = .26;
        hand.position.y = .24;
        middle.position.y = .078;
        hand.name = 'hand_' + side;
        middle.name = 'middle_01_' + side;
        model.add(arm); arm.add(elbow); elbow.add(hand); hand.add(middle);
        return hand;
    });
    const rig = createPilotRig({ root: model, getHand: side => hands[side], update() {}, dispose() {} });
    const fallback = createPerson('civilian', 2, { silhouetteOnly: true });
    const prop = createPilotProp(map, owner, 'parcel', 2);
    const pose: PersonPose = { ...standing, activity: 'parcel', prop: 'parcel' };
    prop.update(pose, { fallback, rig, height: 1.7 }, true, 0);
    const parcel = owner.getObjectByName('Посылка')!;
    for (const [i, hand] of hands.entries()) {
        const sign = i === 0 ? -1 : 1;
        const contact = hand.localToWorld(new THREE.Vector3(sign * .014, .078 * .62, 0));
        const box = parcel.localToWorld(new THREE.Vector3(-.032, sign * .206, -.065));
        expect(contact.distanceTo(box)).toBeLessThan(1e-4);
    }
    rig.restore();
    for (const hand of hands) expect(hand.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(1e-5);
    prop.dispose();
});
