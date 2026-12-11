import { jest } from '@jest/globals';
import type { AnimatedPedestrian, loadAnimatedPedestrian } from '../public/modules/world/animated-pedestrian.js';
import * as THREE from 'three';
import { DEFAULT_ATMOSPHERE, type AtmosphereState } from '../public/modules/world/atmosphere-model.js';
import { civilianOutfit, peopleGrips } from '../public/modules/world/person-model.js';
import { createStreetWalkers, usesStreetSkeletalRig } from '../public/modules/environment/kudrovo/pedestrians.js';
import { backgroundOuting, outingPose, streetOuting, type Outing } from '../public/modules/environment/kudrovo/street-routines.js';
import type { StreetWalk } from '../public/modules/environment/kudrovo/footpaths.js';

const climate: AtmosphereState = { ...DEFAULT_ATMOSPHERE, mode: 'clock', hour: 12, season: 'summer' };
const path = (y: number): StreetWalk => ({ points: [[0,y],[80,y]], metres: [0,80], length: 80, park: false });

function sceneFor(activity: Outing['activity'], load?: typeof loadAnimatedPedestrian) {
    let index = 0;
    while (index < 300) {
        const outing = streetOuting(index, false, climate, 'closed');
        if (outing?.activity === activity && (!load || outing.members.every(member => member.profile === 'Adult'))) break;
        index++;
    }
    if (index === 300) throw new Error('Missing street activity ' + activity);
    const walks = Array.from({ length: index + 1 }, (_, i) => path(i === index ? 0 : 500 * (i + 1)));
    const outing = streetOuting(index, false, climate, 'closed')!, root = new THREE.Group();
    root.position.set(124, -35, 2);
    const update = createStreetWalkers(root, walks, () => climate, [], load);
    const at = (time: number) => outingPose(walks[index], index, outing, time, 'closed', 0)!;
    function render(time: number, height = 3) {
        const { x, y } = at(time);
        update(time, root.localToWorld(new THREE.Vector3(x, y, height)));
        root.updateWorldMatrix(true, true);
        return root.children.filter(n => n.visible && n.userData.activity === activity);
    }
    return { outing, index, root, at, render };
}
function joints(root: THREE.Object3D, segment: string) {
    const list: THREE.Mesh[] = [];
    root.traverse(n => { if (n.name === segment && (n as THREE.Mesh).isMesh) list.push(n as THREE.Mesh); });
    return list;
}

test('a complete background block contains each street activity, with the original 100-person cast', () => {
    const groups = Array.from({ length: 71 }, (_, i) => backgroundOuting(i));
    const activities = groups.map(g => g.activity);
    expect(groups.flatMap(g => g.members)).toHaveLength(100);
    for (const [activity, count] of [['runner',5], ['shopping',7], ['phone',3], ['look',2], ['couple',11]] as const) {
        expect(activities.filter(a => a === activity)).toHaveLength(count);
    }
});

test('a passing runner leaves the floor with both shoes and lands between flights', () => {
    const { at, render, root } = sceneFor('runner');
    let start = 0;
    while (at(start).speed < 2.4 || at(start + 2).speed < 2.4) start += 2;
    let airborne = 0, contacts = 0, landings = 0, flying = false, deepestSupport = 0;
    for (let frame = 0; frame < 110; frame++) {
        const [runner] = render(start + frame / 60);
        const shoes = joints(runner, 'foot').map(foot => new THREE.Box3().setFromObject(foot, true).min.z);
        const low = Math.min(...shoes) - root.position.z;
        if (low > .016) { airborne++; flying = true; }
        if (low < .008) {
            if (flying) landings++;
            contacts++; flying = false;
            const support = shoes[0] < shoes[1] ? 0 : 1;
            deepestSupport = Math.max(deepestSupport, joints(runner, 'shin')[support].parent!.rotation.y);
        }
        expect(low).toBeGreaterThan(-.008);
    }
    expect(airborne).toBeGreaterThan(12);
    expect(contacts).toBeGreaterThan(45);
    expect(landings).toBeGreaterThanOrEqual(3);
    expect(deepestSupport).toBeLessThan(50 * Math.PI / 180);
});

test('a shopping bag follows the carrying hand even on a translated map and stays with the distant silhouette', () => {
    const { root, index, outing, render, at } = sceneFor('shopping');
    const member = outing.members[0], seed = index * 19 + 11;
    const outfit = civilianOutfit(member.profile, seed, climate.season, false, false, member.sex);
    let time = 0;
    while (at(time).speed < 1 || at(time + 2).speed < 1) time += 2;
    let carrying = 0, free = 0;
    for (let f = 0; f < 60; f++) {
        const [shopper] = render(time + f / 40);
        const [right, left] = joints(shopper, 'upperArm'), forearm = joints(shopper, 'foreArm')[0];
        carrying = Math.max(carrying, Math.abs(right.parent!.rotation.y));
        free = Math.max(free, Math.abs(left.parent!.rotation.y));
        const grip = forearm.parent!.localToWorld(new THREE.Vector3().fromArray(peopleGrips[outfit].R.position).multiplyScalar(forearm.scale.x));
        const bag = root.getObjectByName('ShoppingBag')!;
        const handle = bag.localToWorld(new THREE.Vector3().fromArray(peopleGrips.ShoppingBag.handle.position));
        expect(handle.distanceTo(grip)).toBeLessThan(.001);
    }
    expect(free).toBeGreaterThan(carrying * 3);
    render(time + 1, 70);
    expect(root.getObjectByName('ShoppingBag')!.visible).toBe(true);
});

test.each(['phone', 'look'] as const)('%s user stops mid-path and resumes walking after looking', activity => {
    const { outing, index, root, at, render } = sceneFor(activity);
    const stop = outing.stop!;
    const first = 80 * stop.fraction / outing.speed + .65;
    const cycle = 80 / outing.speed + 1.3 + stop.seconds + outing.pause;
    const arrival = (first - index * 5 - 2) % cycle + cycle;
    const middle = arrival + stop.seconds / 2;
    const [walker] = render(middle);
    const position = walker.position.clone(), head = joints(walker, 'head')[0].parent!;
    expect(at(middle)).toMatchObject({ stopped: true, speed: 0, attention: 1 });
    if (activity === 'phone') {
        expect(root.getObjectByName('Phone')!.visible).toBe(true);
        expect(head.rotation.y).toBeGreaterThan(.25);
        render(middle, 75);
        expect(root.getObjectByName('Phone')!.visible).toBe(false);
    } else {
        const yaw = [];
        for (let t = .8; t < stop.seconds - .8; t += .2) { render(arrival + t); yaw.push(head.rotation.z); }
        expect(Math.max(...yaw) - Math.min(...yaw)).toBeGreaterThan(.45);
    }
    render(middle + 1);
    expect(walker.position.distanceTo(position)).toBeLessThan(.001);
    render(arrival + stop.seconds + 2);
    expect(walker.position.distanceTo(position)).toBeGreaterThan(1);
    if (activity === 'phone') expect(root.getObjectByName('Phone')!.visible).toBe(false);
});

test('a walking couple alternates gestures with the arm facing the companion', () => {
    const { at, index, render } = sceneFor('couple');
    const seed = index * 19 + 11;
    const elapsed = (.825 - seed % 13 + 19.2) % 6.4;
    for (const [time, speaker] of [[elapsed, 0], [elapsed + 3.2, 1]]) {
        const residents = render(time), pose = at(time);
        expect(residents).toHaveLength(2);
        const sign = Math.cos(pose.heading - pose.pathHeading);
        const speakingHand = (speaker ? -sign : sign) > 0 ? 1 : 0;
        const elbow = joints(residents[speaker], 'foreArm')[speakingHand].parent!;
        expect(-elbow.rotation.y).toBeGreaterThan(.86);
        const listener = joints(residents[1 - speaker], 'foreArm');
        expect(Math.max(...listener.map(part => -part.parent!.rotation.y))).toBeLessThan(.70);
        expect(residents[0].position.distanceTo(residents[1].position)).toBeCloseTo(.76);
    }
});

test('rig eligibility includes age-matched residents and preserves equipment', () => {
    const outings = Array.from({ length: 71 }, (_, i) => backgroundOuting(i));
    const adults = outings.flatMap(outing => outing.members).filter(member => member.profile === 'Adult');
    expect(adults).toHaveLength(60);
    const animated = outings.flatMap(outing => outing.members.filter(member => usesStreetSkeletalRig(member, outing)));
    expect(animated.filter(member => member.profile === 'Adult')).toHaveLength(41);
    expect(animated.filter(member => member.profile !== 'Adult')).toHaveLength(17);
    expect(animated.some(member => member.profile === 'Schoolkid' && member.sex === 'female')).toBe(true);
    expect(animated.some(member => member.profile === 'Elder' && member.sex === 'female')).toBe(true);
    expect(animated.some(member => member.profile === 'Teen' && member.sex === 'male')).toBe(true);
    expect(animated.some(member => member.profile === 'Child')).toBe(false);
    expect(outings.filter(outing => ['phone', 'shopping', 'bicycle'].includes(outing.activity))
        .every(outing => outing.members.every(member => !usesStreetSkeletalRig(member, outing)))).toBe(true);
});

test('a two-adult outing animates both walkers and turns their gaze inward', async () => {
    const made: AnimatedPedestrian[] = [];
    const load = async () => {
        const model = { root: new THREE.Group(), update: jest.fn<AnimatedPedestrian['update']>(), dispose: jest.fn() };
        made.push(model);
        return model;
    };
    const { at, render } = sceneFor('couple', load);
    let t = 1;
    while (at(t).speed < .7 || at(t + .2).speed < .7) t += .25;
    render(t);
    await Promise.resolve();
    const walkers = render(t + .1);
    expect(made).toHaveLength(2);
    expect(walkers.map(actor => actor.userData.animatedPedestrian)).toEqual([true, true]);
    expect(walkers[0].position.distanceTo(walkers[1].position)).toBeCloseTo(.76);
    const updates = made.map(rig => jest.mocked(rig.update).mock.lastCall!);
    expect(updates.map(call => call[0])).toEqual(['walk', 'walk']);
    expect(updates[0][3]! * updates[1][3]!).toBeLessThan(0);
    for (let i = 1; i <= 65; i++) render(t + .1 + i / 10);
    const speaking = made.map(rig => jest.mocked(rig.update).mock.calls.map(call => call[4]?.weight ?? 0));
    expect(speaking.every(samples => samples.some(weight => weight > .8))).toBe(true);
    expect(speaking[0].every((weight, frame) => weight === 0 || speaking[1][frame] === 0)).toBe(true);
});

test('a looking adult holds position and uses skeletal idle before walking away', async () => {
    const rig = { root: new THREE.Group(), update: jest.fn<AnimatedPedestrian['update']>(), dispose: jest.fn() };
    const { at, render } = sceneFor('look', async () => rig);
    let t = 1;
    while (!at(t).stopped || at(t).attention < .99) t += .25;
    const [before] = render(t);
    await Promise.resolve();
    const start = before.position.clone();
    render(t + .1);
    expect(rig.update.mock.lastCall?.[0]).toBe('idle');
    expect(Math.abs(rig.update.mock.lastCall?.[3] ?? 0)).toBeGreaterThan(.02);
    expect(before.position.distanceTo(start)).toBeLessThan(.001);
    while (at(t).speed < .8) t += .25;
    render(t);
    expect(rig.update.mock.lastCall?.[0]).toBe('walk');
    expect(before.position.distanceTo(start)).toBeGreaterThan(.1);
});
