import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { instantiatePedestrian, preparePedestrianRig } from '../public/modules/world/animated-pedestrian.js';
import { easeTurn, turnFoot } from '../public/modules/world/pedestrian-turn.js';
import { outingPose, type Outing } from '../public/modules/environment/kudrovo/street-routines.js';
import type { StreetWalk } from '../public/modules/environment/kudrovo/footpaths.js';

const route: StreetWalk = { points: [[0,0],[20,0]], metres: [0,20], length: 20, park: false };
const group: Outing = { activity: 'resident', members: [{ profile:'Adult', sex:'male', identity:0 }], speed:1.25, pause:4 };

test('a passer-by rounds the end of the path without drifting sideways or losing distance', () => {
    const at = (t: number) => outingPose(route, 0, group, t, 'closed', 0, true)!;
    const start = 20 / group.speed + .65 - 2;
    const middle = at(start + 2);
    expect(at(start)).toMatchObject({ x:20, y:-.24, speed:0, turning:false });
    expect(middle.turn?.progress).toBeCloseTo(.5);
    expect(middle.x).toBeCloseTo(20.24);
    expect(middle.y).toBeCloseTo(0);
    expect(at(start + 4).y).toBeCloseTo(.24);
    let previous = at(start);
    for (let i = 1; i <= 241; i++) {
        const pose = at(start + i / 60);
        const path = Math.hypot(pose.x - previous.x, pose.y - previous.y);
        expect(path).toBeCloseTo(pose.covered - previous.covered, 4);
        if (path > .001) {
            const direction = Math.atan2(pose.y - previous.y, pose.x - previous.x);
            expect(Math.cos(direction - pose.heading)).toBeGreaterThan(.998);
        }
        previous = pose;
    }
});

test.each([Math.PI, -Math.PI])('a real city rig alternates stance and swing on a %f radian turn', async angle => {
    const parser = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).register(() => ({
        name:'geometry-only', loadMaterial:async () => new THREE.MeshBasicMaterial()
    }));
    const bytes = readFileSync('public/assets/models/people/city/C095.glb');
    const model = instantiatePedestrian(preparePedestrianRig(await parser.parseAsync(Uint8Array.from(bytes).buffer, '')), 1.75);
    const feet = [1,-1].map(side => model.root.getObjectByName(side > 0 ? 'foot_l' : 'foot_r')!);
    const radius = .24, origin = new THREE.Group();
    origin.position.set(8, -1, .2);
    origin.rotation.z = -.7;
    origin.add(model.root);
    const position = (index: number) => feet[index].getWorldPosition(new THREE.Vector3());
    const sample = (progress: number) => {
        const heading = angle * easeTurn(progress);
        model.root.rotation.z = heading;
        model.root.position.set(radius * Math.sign(angle) * Math.sin(heading), -radius * Math.sign(angle) * Math.cos(heading), 0);
        model.update('idle', 0, 0, 0, undefined, { phase:progress, turn:{ progress, angle, radius } });
    };
    for (let i = 0; i < 4; i++) {
        const t = (i + .5) / 4, side = i % 2 ? -Math.sign(angle) : Math.sign(angle);
        const active = side > 0 ? 0 : 1;
        expect(turnFoot({ progress:t, angle }, side).lift).toBeCloseTo(1);
        sample(t - .035);
        const planted = position(1-active);
        sample(t);
        const lifted = position(active);
        expect(lifted.z - position(1-active).z).toBeGreaterThan(.035);
        sample(t + .035);
        expect(position(1-active).distanceTo(planted)).toBeLessThan(.012);
        sample(t);
        expect(position(active).distanceTo(lifted)).toBeLessThan(.00001);
    }
    model.dispose();
});
