import * as THREE from 'three';
import { obstacleHasCollision, sampleSegmentPoints, worldSolidHit } from '../public/modules/physics/collisions.js';
import { GATE_RING_CENTER_HEIGHT, GATE_RING_RADIUS, GATE_RING_TUBE_RADIUS } from '../public/modules/shared/gate-geometry.js';
import { OBJECT_TYPE } from '../public/modules/shared/object-types.js';
import { droneCollisionClearance } from '../public/modules/physics/constants.js';

const at = (x: number, y: number, z: number) => [new THREE.Vector3(x, y, z)];

function treeMap(variant: number) {
    const ground = new THREE.Mesh(new THREE.BufferGeometry());
    ground.userData.trainingTrees = [{ x: 0, y: 0, z: 0, radius: 1.5, height: 4, variant }];
    const root = new THREE.Group();
    root.userData.type = 'карта';
    root.add(ground);
    return root;
}

test('под кроной дерева проходит дрон, ствол и крона твёрдые', () => {
    const tree = treeMap(1);
    expect(obstacleHasCollision(tree, at(1.2, 0, 0.5))).toBe(false);   // под кроной, вдали от ствола
    expect(obstacleHasCollision(tree, at(0.1, 0, 0.5))).toBe(true);    // ствол
    expect(obstacleHasCollision(tree, at(1.2, 0, 2.5))).toBe(true);    // крона
});

test('куст остаётся сплошным от земли', () => {
    expect(obstacleHasCollision(treeMap(4), at(1.2, 0, 0.3))).toBe(true);
});

test('люди и машины живого мира', () => {
    const car = { x: 0, y: 0, z: 0, heading: 0, halfLength: 2.35, halfWidth: 0.9, z1: 1.45, z0: 0, round: false };
    const person = { x: 10, y: 0, z0: 0, z1: 1.8, heading: 0, halfLength: 0.25, halfWidth: 0.25, round: true };
    expect(worldSolidHit([car], at(2.0, 0, 1))).toBe(car);
    expect(worldSolidHit([car], at(0, 2.0, 1))).toBeNull();
    expect(worldSolidHit([car], at(0, 1.03, 1), 'pioneer-basic')).toBe(car);
    expect(worldSolidHit([car], at(0, 1.03, 1), 'pioneer-mini2')).toBeNull();
    expect(worldSolidHit([car], at(0, 0, 2.5))).toBeNull();       // выше крыши
    expect(worldSolidHit([person], at(10.3, 0, 1))).toBe(person);
    expect(worldSolidHit([person], at(10.6, 0, 1))).toBeNull();
    expect(worldSolidHit([car], sampleSegmentPoints(new THREE.Vector3(-5, 0, 1), new THREE.Vector3(5, 0, 1)))).toBe(car);
});

test('the conservative guard radius covers a corner of each airframe at a wall', () => {
    const wall = new THREE.Group();
    wall.userData.collisionBoxes = [[0, -2, 0, 1, 2, 3]];
    expect(obstacleHasCollision(wall, at(-0.168, 0, 0.02), null, 'pioneer-basic')).toBe(true);
    expect(obstacleHasCollision(wall, at(-0.172, 0, 0.02), null, 'pioneer-basic')).toBe(false);
    expect(obstacleHasCollision(wall, at(-0.108, 0, 0.02), null, 'pioneer-mini2')).toBe(true);
    expect(obstacleHasCollision(wall, at(-0.111, 0, 0.02), null, 'pioneer-mini2')).toBe(false);
    const banked = droneCollisionClearance('pioneer-basic', { pitch: 0, roll: Math.PI / 6 });
    expect(obstacleHasCollision(wall, at(-0.19, 0, 0.02), null, banked)).toBe(true);
});

test('both drones fit through the gate centre and Mini 2 needs less side clearance', () => {
    const gate = new THREE.Group();
    gate.userData.type = OBJECT_TYPE.GATE;
    const centre = at(0, 0, GATE_RING_CENTER_HEIGHT);
    const nearRim = at(0, GATE_RING_RADIUS - GATE_RING_TUBE_RADIUS - 0.125, GATE_RING_CENTER_HEIGHT);
    expect(obstacleHasCollision(gate, centre, null, 'pioneer-basic')).toBe(false);
    expect(obstacleHasCollision(gate, centre, null, 'pioneer-mini2')).toBe(false);
    expect(obstacleHasCollision(gate, nearRim, null, 'pioneer-basic')).toBe(true);
    expect(obstacleHasCollision(gate, nearRim, null, 'pioneer-mini2')).toBe(false);
});
