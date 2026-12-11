import * as THREE from 'three';
import type { Person } from '../../world/actors.js';
import type { Weather } from '../../world/atmosphere-model.js';
import { MobileEquipment } from '../../world/people-equipment.js';
import { pedestrianHeight, PersonAccessory, positionParcel, reach } from '../../world/person-accessories.js';
import { box, cyl, material, merged } from '../../world/person-model.js';
import type { Outing, outingPose } from './street-routines.js';

type Role = 'dog' | 'bicycle' | 'scooter' | 'parcel' | 'photo' | 'cane' | 'umbrella';
type Pose = NonNullable<ReturnType<typeof outingPose>>;
const floor = () => 0;
const point = new THREE.Vector3();
const boxGeometry = merged([
    box(.33,.47,.29, 0,0,0, 0xb4885c), box(.334,.065,.294, 0,0,0, 0xd4b990),
    box(.002,.092,.075,.168,-.11,.048,0xe6e1d3),
]);
const cameraGeometry = merged([
    box(.052,.126,.078,0,0,0,0x353a3d),box(.06,.029,.083,.002,-.051,0,0x25292c),
    cyl(.030,.030,.044,0,0,0,0x42494d,12).rotateY(Math.PI/2).translate(.046,0,0),
    cyl(.023,.023,.004,0,0,0,0x476879,12).rotateY(Math.PI/2).translate(.070,0,0),
]);

export function streetAccessory(activity: Outing['activity'], seed: number, solo: boolean) {
    switch (activity) {
        case 'dog': case 'bicycle': case 'scooter': case 'parcel': case 'photo': case 'cane':
            return new StreetAccessory(activity, seed);
        case 'resident':
            if (solo && seed % 3 !== 0) return new StreetAccessory('umbrella', seed);
    }
}

class StreetAccessory {
    readonly root = new THREE.Group();
    private mobile?: MobileEquipment;
    private hand?: PersonAccessory;
    private held?: THREE.Mesh;
    private readonly gear = { x: 0, y: 0, heading: 0, distance: 0 };
    private readonly motion = { pace: 0, day: { gearPose: this.gear, mounted: false, rest: 0 } };

    constructor(readonly role: Role, private readonly seed: number) {
        this.root.userData.collidable = false;
        if (role === 'dog' || role === 'bicycle' || role === 'scooter') {
            const kind = role === 'dog' ? (seed % 2 ? 'DogSmall' : 'DogLarge') : role === 'bicycle' ? 'Bicycle' : 'Scooter';
            this.mobile = new MobileEquipment(kind);
            this.root.add(this.mobile.root);
        } else if (role === 'parcel' || role === 'photo') {
            this.held = new THREE.Mesh(role === 'parcel' ? boxGeometry : cameraGeometry, material);
            this.held.name = role === 'parcel' ? 'Посылка' : 'Фотоаппарат';
            this.held.userData.collidable = false;
            this.root.add(this.held);
        }
    }

    update(person: Person, pose: Pose, lod: number, weather: Weather, travel: number, continuous: boolean, time: number) {
        this.root.visible = this.role !== 'umbrella' || weather === 'rain';
        if (!this.root.visible) return;
        const { position, rotation } = person.root;
        const c = Math.cos(rotation.z), s = Math.sin(rotation.z);
        if (this.mobile) {
            // A dog explores ahead and lingers at a scent. Wheels follow a steady
            // line beside the walking owner; this leaves both feet on the pavement.
            const dog = this.role === 'dog', phase = pose.covered * .72 + this.seed;
            const lead = dog ? .38 + .20 * Math.sin(phase) : .06;
            const side = dog ? -.45 + .07 * Math.cos(phase) : -.40;
            this.gear.x = position.x + lead * c - side * s;
            this.gear.y = position.y + lead * s + side * c;
            this.gear.heading = rotation.z + (dog ? .12 * Math.sin(phase) : 0);
            this.gear.distance = pose.covered + (dog ? .20 * Math.sin(phase) : 0);
            this.motion.pace = pose.speed * (dog ? 1 + .144 * Math.cos(phase) : 1);
            this.motion.day.rest = pose.attention;
            this.mobile.update(person, this.motion, floor, lod, time + this.seed);
        } else if (this.held && this.role === 'parcel') {
            positionParcel(person, this.held, lod === 0);
        } else if (this.held) {
            this.held.visible = lod === 0;
            if (!this.held.visible) return;
            const focus = pose.attention;
            const stature = pedestrianHeight(person);
            const height = THREE.MathUtils.lerp(stature * .61, stature * .925, focus);
            const forward = (.27 - .04 * focus) * stature / 1.75;
            this.held.position.set(position.x + c * forward, position.y + s * forward,
                position.z + height + .014 * Math.sin(person.phase * 2));
            this.held.rotation.set(0, .18 * (1 - focus), rotation.z, 'ZYX');
            for (let hand = 0; hand < 2; hand++) {
                point.set(-.008, hand ? .055 : -.055, -.016);
                reach(person, hand, this.held.localToWorld(point));
            }
            person.head.rotation.y += .10 * focus;
        } else {
            if (!this.hand) {
                this.hand = new PersonAccessory(this.role === 'cane' ? 'Cane' : 'Umbrella', this.seed);
                this.root.add(this.hand.root);
            }
            if (!continuous) this.hand.root.visible = false;
            this.hand.update(person, floor, undefined, false, lod, pose.speed > .06, travel);
        }
    }
    dispose() { this.mobile?.dispose(); }
}
