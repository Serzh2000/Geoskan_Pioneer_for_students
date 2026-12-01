import * as THREE from 'three';
import { DEFAULT_ATMOSPHERE, type AtmosphereState } from '../public/modules/world/atmosphere-model.js';
import { createStreetWalkers } from '../public/modules/environment/kudrovo/pedestrians.js';
import { streetOuting, outingPose, type Outing } from '../public/modules/environment/kudrovo/street-routines.js';
import { civilianOutfit, peopleEquipment, peopleGrips, simplifiedSegment } from '../public/modules/world/person-model.js';
import type { StreetWalk } from '../public/modules/environment/kudrovo/footpaths.js';

function street(activity: Outing['activity']) {
    const climate: AtmosphereState = { ...DEFAULT_ATMOSPHERE, mode: 'clock', hour: 12, season: 'summer', weather: 'clear' };
    const walks: StreetWalk[] = [];
    for (let id = 0; id < 300; id++) {
        const group = streetOuting(id, false, climate, 'closed')!;
        const seed = id * 19 + 11;
        const wanted = group.activity === activity && (activity !== 'resident' || group.members.length === 1 && seed % 3 !== 0);
        const y = wanted ? 0 : (id + 1) * 500;
        const walk: StreetWalk = { points: [[0,y],[80,y]], metres: [0,80], length: 80, park: false };
        walks.push(walk);
        if (!wanted) continue;
        const root = new THREE.Group();
        root.position.set(-19, 37, 3.2);
        const update = createStreetWalkers(root, walks, () => climate);
        const at = (t: number) => outingPose(walk, id, group, t, 'closed', 0)!;
        const frame = (t: number, height = 3) => {
            const p = at(t);
            update(t, root.localToWorld(new THREE.Vector3(p.x, p.y, height)));
            root.updateWorldMatrix(true, true);
            return root.children.find(c => c.userData.activity === activity)!;
        };
        const find = (rest: boolean) => {
            for (let t = 0; t < 300; t += .25) {
                if (rest ? at(t).attention > .99 : at(t).speed > .72 && at(t + .25).speed > .72) return t;
            }
            throw Error('Missing phase ' + activity);
        };
        return { root, climate, frame, find, seed, member:group.members[0] };
    }
    throw Error('Missing role ' + activity);
}

test.each(['parcel', 'photo'] as const)('%s stays between the corresponding hands, including on an offset city', activity => {
    const { frame, find, root, member, climate, seed } = street(activity);
    const item = activity === 'parcel' ? 'Посылка' : 'Фотоаппарат';
    const person = frame(find(false)), object = root.getObjectByName(item)!;
    const lowered = object.position.z;
    if (activity === 'photo') {
        frame(find(true));
        expect(object.position.z - lowered).toBeGreaterThan(.42);
    }
    const arms: THREE.Object3D[] = [];
    person.traverse(p => { if (p.name === 'foreArm') arms.push(p); });
    expect(arms).toHaveLength(2);
    const outfit = civilianOutfit(member.profile, seed, climate.season, false, false, member.sex);
    for (const [i, arm] of arms.entries()) {
        const grip = arm.parent!.localToWorld(new THREE.Vector3().fromArray(peopleGrips[outfit][i ? 'L' : 'R'].position).multiplyScalar(arm.scale.x));
        const local = object.worldToLocal(grip);
        expect(local.y).toBeCloseTo((i ? 1 : -1) * (activity === 'parcel' ? .22 : .055), 2);
        expect(local.z).toBeCloseTo(activity === 'parcel' ? -.125 : -.016, 2);
    }
});

test('a camera disappears with the detailed hands and returns during the same photo stop', () => {
    const { frame, find, root } = street('photo');
    const time = find(true);
    frame(time);
    const camera = root.getObjectByName('Фотоаппарат')!;
    expect(camera.visible).toBe(true);
    for (const height of [33, 75, 105]) {
        frame(time, height);
        expect(camera.visible).toBe(false);
    }
    frame(time);
    expect(camera.visible).toBe(true);
});

test('on each visible parcel silhouette both forearms reach the side grips of the box', () => {
    const { frame, find, root, seed, member, climate } = street('parcel');
    const t = find(false), outfit = civilianOutfit(member.profile, seed, climate.season, false, false, member.sex);
    const vertex = new THREE.Vector3(), gripPoint = new THREE.Vector3();
    for (const [lod, height] of [[1,33],[2,75],[3,105]] as const) {
        for (const time of [t, t + .37, t + .72]) {
            const person = frame(time, height), box = root.getObjectByName('Посылка')!;
            const proxy = person.children.find(c => c instanceof THREE.Mesh && c.visible) as THREE.Mesh;
            const baked = proxy.geometry.getAttribute('position');
            let first = 0, grips = 0;
            person.traverse(segment => {
                const name = segment.userData.personSegment as string | undefined;
                if (!name) return;
                const count = simplifiedSegment(outfit, name, lod).getAttribute('position').count;
                if (name.startsWith('foreArm')) {
                    gripPoint.set(-.02, name.endsWith('_L') ? .22 : -.22, -.125);
                    let gap = Infinity;
                    for (let i = first; i < first + count; i++) {
                        box.worldToLocal(proxy.localToWorld(vertex.fromBufferAttribute(baked, i)));
                        gap = Math.min(gap, vertex.distanceTo(gripPoint));
                    }
                    expect(gap).toBeLessThan(.095);
                    grips++;
                }
                first += count;
            });
            expect(grips).toBe(2);
            expect(first).toBe(baked.count);
        }
    }
});

test('a walking dog articulates its paws and lowers its head while the owner waits, with a slack leash', () => {
    const { root, frame, find } = street('dog');
    const t = find(false), owner = frame(t);
    const dog = (root.getObjectByName('DogLarge') ?? root.getObjectByName('DogSmall'))!;
    const paws = peopleEquipment[dog.name as 'DogLarge' | 'DogSmall'].gaitOrder.map(name => dog.getObjectByName(dog.name + '_' + name)!);
    const line = dog.children.find(p => (p as THREE.Line).isLine) as THREE.Line;
    expect(line.visible).toBe(true);
    const head = dog.getObjectByName(dog.name + '_Head')!;
    const path = line.geometry.getAttribute('position');
    expect(path.getZ(4)).toBeLessThan((path.getZ(0) + path.getZ(8)) / 2);
    expect(paws.length).toBeGreaterThan(0);
    const pose = paws.map(p => p.rotation.y);
    frame(t + .09);
    expect(paws.some((p,i) => Math.abs(pose[i] - p.rotation.y) > .01)).toBe(true);
    const rest = find(true);
    frame(rest);
    const before = owner.position.clone();
    frame(rest + .2);
    expect(owner.position.distanceTo(before)).toBeLessThan(.001);
    expect(head.rotation.y).toBeGreaterThan(.25);
    expect(paws.every(p => p.rotation.y === 0)).toBe(true);
});

test.each(['bicycle','scooter'] as const)('%s wheels follow distance alongside the pedestrian', activity => {
    const { root, frame, find } = street(activity);
    const t = find(false), person = frame(t), kind = activity === 'bicycle' ? 'Bicycle' : 'Scooter';
    const vehicle = root.getObjectByName(kind)!;
    const wheel = vehicle.getObjectByName(kind + '_Front')!;
    const rotation = wheel.rotation.y;
    expect(vehicle.position.distanceTo(person.position)).toBeCloseTo(Math.hypot(.06,.40));
    frame(t + .2);
    expect(wheel.rotation.y).toBeGreaterThan(rotation + .4);
});

test('rain opens an umbrella on the same passer-by, clearing the sky hides it again', () => {
    const { root, frame, find, climate } = street('resident');
    const t = find(false), person = frame(t);
    expect(root.getObjectByName('Umbrella')).toBeUndefined();
    climate.weather = 'rain';
    expect(frame(t + .05)).toBe(person);
    const umbrella = root.getObjectByName('Umbrella')!;
    expect(umbrella.parent!.visible).toBe(true);
    climate.weather = 'clear';
    frame(t + .10);
    expect(umbrella.parent!.visible).toBe(false);
});
