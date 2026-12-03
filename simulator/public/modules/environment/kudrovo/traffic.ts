import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { atmosphereState } from '../../world/atmosphere-settings.js';
import { vehicleParts } from '../../world/car-model.js';
import { createTrafficOnRoadPlan, type TrafficAgent } from '../../world/traffic.js';
import { VEHICLES, type VehicleKind } from '../../world/vehicle-kinds.js';
import type { WorldSolid } from '../../world/runtime.js';
import type { Vector3 } from '../../core/state.js';
import type { Road } from './plan.js';
import { trafficRoads } from './traffic-roads.js';

const RANGE = 200, MAX_VISIBLE = 12;
const bodyColors = [0x7294a8, 0xddd9ce, 0x414f5d, 0x974547, 0x3c4041, 0xb7b2a7, 0x7d8977].map(c => new THREE.Color(c));

/** Generic scene density; hours are on the simulator clock. */
export function trafficAtHour(hour: number) {
    return .38 + .62 * (.5 + .5 * Math.cos((hour - 12) * Math.PI / 12));
}

function tint(source: THREE.BufferGeometry, hex: number) {
    const geometry = source.clone(), color = new THREE.Color(hex);
    const colors = new Float32Array(geometry.getAttribute('position').count * 3);
    for (let i = 0; i < colors.length; i += 3) color.toArray(colors, i);
    return geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

/** Wheels, glass and lamps are opaque parts of one batch. Only the body paint varies per instance. */
function vehicleBatch(kind: VehicleKind, group: THREE.Group, paint: THREE.Material, finish: THREE.Material) {
    const parts = vehicleParts(kind);
    const details = [parts.trim.clone(), tint(parts.glass, 0x475f6a), tint(parts.headlight, 0xf0eaca), tint(parts.taillight, 0xab2730)];
    for (const { position, orientation } of parts.wheels) {
        details.push(parts.wheel.clone().applyQuaternion(orientation).translate(position.x, position.y, position.z));
    }
    const merged = mergeGeometries(details)!;
    for (const detail of details) detail.dispose();
    const body = new THREE.InstancedMesh(parts.paint.clone(), paint, MAX_VISIBLE);
    const fittings = new THREE.InstancedMesh(merged, finish, MAX_VISIBLE);
    for (const mesh of [body, fittings]) {
        mesh.name = 'Автомобили · ' + kind;
        mesh.frustumCulled = false;
        mesh.userData.collidable = false;
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.count = 0;
        group.add(mesh);
    }
    body.setColorAt(0, bodyColors[0]);
    body.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    const triangles = (body.geometry.index!.count + merged.index!.count) / 3;
    return { body, fittings, triangles, count: 0 };
}

export function createStreetTraffic(root: THREE.Group, roads: readonly Road[], readClimate = () => atmosphereState) {
    const traffic = createTrafficOnRoadPlan(trafficRoads(roads), { count: 60, seed: 233, signals: false, passengerOnly: true });
    const fleet = traffic.agents.slice(), enabled = new Uint8Array(fleet.length).fill(1);
    const group = new THREE.Group();
    group.name = 'Дорожное движение';
    group.userData.collidable = false;
    root.add(group);
    const paint = new THREE.MeshStandardMaterial({ roughness: .48, metalness: .14 });
    const finish = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .62 });
    const batches = new Map<VehicleKind, ReturnType<typeof vehicleBatch>>();
    const eye = new THREE.Vector3(), matrix = new THREE.Matrix4();
    const distances = new Float64Array(fleet.length), nearby: TrafficAgent[] = [];
    const stats = { fleet: fleet.length, active: 0, visible: 0, movingNearby: 0, draws: 0, triangles: 0 };
    root.userData.streetTraffic = stats;

    function step(delta: number, dronePositions: readonly Vector3[]) {
        const climate = readClimate(), target = Math.round(fleet.length * trafficAtHour(climate.mode === 'theme' ? 12 : climate.hour));
        for (let i = 0; i < fleet.length; i++) {
            const want = Number(i < target), car = fleet[i];
            if (enabled[i] === want) continue;
            // Avoid adding or removing a body near a drone, even with a distant free camera.
            if (dronePositions.some(pos => (car.x - pos.x) ** 2 + (car.y - pos.y) ** 2 + pos.z ** 2 < (RANGE + 25) ** 2)) continue;
            if (traffic.setActive(car, Boolean(want))) enabled[i] = want;
        }
        const steps = Math.ceil(delta / .05);
        for (let i = 0; i < steps; i++) traffic.update(delta / steps);
        stats.active = traffic.agents.length;
    }

    function solidsNear(x: number, y: number, range: number, output: WorldSolid[]) {
        for (const car of traffic.agents) {
            const spec = VEHICLES[car.kind];
            if (Math.abs(car.x - x) > range + spec.length || Math.abs(car.y - y) > range + spec.length) continue;
            output.push({ x: car.x, y: car.y, z0: .01, z1: .01 + spec.height, heading: car.heading,
                halfLength: spec.length / 2, halfWidth: spec.width / 2, round: false });
        }
    }

    function render(worldEye: THREE.Vector3, tier = 1) {
        root.worldToLocal(eye.copy(worldEye));
        const range = tier >= 3 ? 145 : RANGE;
        const limit = tier >= 3 ? 6 : MAX_VISIBLE;

        nearby.length = 0;
        for (const car of traffic.agents) {
            const distance = (car.x - eye.x) ** 2 + (car.y - eye.y) ** 2 + eye.z ** 2;
            if (distance > range * range) continue;
            distances[car.id] = distance;
            nearby.push(car);
        }
        if (nearby.length > limit) {
            nearby.sort((a, b) => distances[a.id] - distances[b.id]);
            nearby.length = limit;
        }
        for (const batch of batches.values()) batch.count = 0;
        stats.movingNearby = stats.draws = stats.triangles = 0;
        for (const car of nearby) {
            let batch = batches.get(car.kind);
            if (!batch) {
                batch = vehicleBatch(car.kind, group, paint, finish);
                batches.set(car.kind, batch);
            }
            const index = batch.count++;
            matrix.makeRotationZ(car.heading).setPosition(car.x, car.y, .01);
            batch.body.setMatrixAt(index, matrix);
            batch.fittings.setMatrixAt(index, matrix);
            batch.body.setColorAt(index, bodyColors[(car.id * 3) % bodyColors.length]);
            if (car.speed > .15) stats.movingNearby++;
            stats.triangles += batch.triangles;
        }
        for (const { body, fittings, count } of batches.values()) {
            body.count = fittings.count = count;
            body.visible = fittings.visible = count > 0;
            if (count) {
                body.instanceMatrix.needsUpdate = fittings.instanceMatrix.needsUpdate = true;
                body.instanceColor!.needsUpdate = true;
                stats.draws += 2;
            }
        }
        stats.visible = nearby.length;
    }
    step(0, []);
    return { step, render, solidsNear };
}
