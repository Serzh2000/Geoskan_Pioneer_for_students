import * as THREE from 'three';
import infraKit from '../../assets/models/props/infra-ru-v1.mesh.json';

export type WheelSurface = (x: number, y: number) => number;

/** Seat the chassis on the line through its front and rear axles. Independent wheels follow local curvature. */
export function roadChassisPose(
    surface: WheelSurface, x: number, y: number, heading: number, rear: number, front: number
): { z: number; pitch: number } {
    const hx = Math.cos(heading), hy = Math.sin(heading);
    const z0 = surface(x + hx * rear, y + hy * rear), z1 = surface(x + hx * front, y + hy * front);
    const grade = (z1 - z0) / (front - rear);
    return { z: z0 - grade * rear, pitch: -Math.atan(grade) };
}

/** A round tyre touches a slope a little ahead of or behind the point directly below its axle. */
export function roadWheelZ(surface: WheelSurface, x: number, y: number, heading: number, radius: number): number {
    const dx = Math.cos(heading) * .25, dy = Math.sin(heading) * .25;
    const grade = (surface(x + dx, y + dy) - surface(x - dx, y - dy)) * 2;
    return surface(x, y) + radius * Math.hypot(1, grade) + .002;
}

/** Pose a standalone vehicle, keeping each axle on the same surface as the road mesh. */
export function placeRoadVehicle(mesh: THREE.Object3D, surface: WheelSurface, x: number, y: number, heading: number): void {
    const wheels = mesh.userData.wheels as THREE.Object3D[];
    const radius = mesh.userData.wheelRadius as number, scale = mesh.scale.x;
    const moved = Math.cos(heading) * (x - mesh.position.x) + Math.sin(heading) * (y - mesh.position.y);
    const pose = roadChassisPose(surface, x, y, heading, wheels[0].position.x * scale, wheels[wheels.length - 1].position.x * scale);
    mesh.position.set(x, y, pose.z);
    mesh.rotation.set(0, pose.pitch, heading, 'ZYX');
    mesh.updateMatrix();
    const axle = new THREE.Vector3(), verticalScale = Math.cos(pose.pitch) * scale;
    for (const wheel of wheels) {
        wheel.position.z = radius;
        axle.copy(wheel.position).applyMatrix4(mesh.matrix);
        wheel.position.z += (roadWheelZ(surface, axle.x, axle.y, heading, radius * scale) - axle.z) / verticalScale;
        if (Math.abs(moved) < 5) wheel.rotation.y += moved / (radius * scale);
    }
}

/** Group the FireTruck's tyre, rim and hub cap around their authored pivot. */
function attachFireTruckWheels(truck: THREE.Group): THREE.Group[] {
    const wheels = new Map<string, THREE.Group>();
    const parts = truck.children.slice();
    // createLandscapeAsset emits one mesh per infra-kit part in the asset's order.
    const pivots: Record<string, { asset: string; position: number[] }> = infraKit.meta.pivots;
    for (const [index, { name }] of infraKit.assets.FireTruck.entries()) {
        const pivot = pivots[name];
        if (pivot?.asset !== 'FireTruck') continue;
        let wheel = wheels.get(name);
        if (!wheel) {
            wheel = new THREE.Group();
            wheel.name = name;
            wheel.position.fromArray(pivot.position);
            wheels.set(name, wheel);
            truck.add(wheel);
        }
        const part = parts[index];
        wheel.add(part);
        part.position.sub(wheel.position);
    }
    return [...wheels.values()].sort((a, b) => a.position.x - b.position.x);
}

/** Prepare the truck's wheels for independent animation. */
export function detachTruckWheels(truck: THREE.Group, kind: 'fire' | 'repair'): THREE.Group[] {
    if (kind === 'fire') return attachFireTruckWheels(truck);
    // The repair kit combines its wheels and body pieces by material.
    const axles = [-2.6, 1, 2.9];
    const track = 1.05;
    const hubOffset = .18;
    const wheels = axles.flatMap(x => [-track, track].map(y => {
        const pivot = new THREE.Group();
        pivot.position.set(x, y, .55);
        return pivot;
    }));
    for (const mesh of [...truck.children]) {
        if (!(mesh instanceof THREE.Mesh) || Array.isArray(mesh.material)) continue;
        if (!['DarkRoof', 'GalvSteel'].includes(mesh.material.name)) continue;
        const geometry = mesh.geometry as THREE.BufferGeometry;
        const index = geometry.index!, pos = geometry.attributes.position, isTyre = mesh.material.name === 'DarkRoof';
        const island = new Map<string, number>(), parent: number[] = [];
        const root = (i: number): number => parent[i] === i ? i : (parent[i] = root(parent[i]));
        const canonical = Array.from({ length: pos.count }, (_, i) => {
            const key = `${pos.getX(i)},${pos.getY(i)},${pos.getZ(i)}`;
            const existing = island.get(key);
            if (existing !== undefined) return existing;
            island.set(key, i); parent[i] = i; return i;
        });
        for (let i = 0; i < index.count; i += 3) {
            const a = root(canonical[index.getX(i)]);
            parent[root(canonical[index.getX(i + 1)])] = a;
            parent[root(canonical[index.getX(i + 2)])] = a;
        }
        const parts = new Map<number, { bounds: THREE.Box3; indices: number[] }>();
        const point = new THREE.Vector3();
        for (let i = 0; i < index.count; i++) {
            const v = index.getX(i), key = root(canonical[v]);
            let part = parts.get(key);
            if (!part) parts.set(key, part = { bounds: new THREE.Box3(), indices: [] });
            part.indices.push(v);
            part.bounds.expandByPoint(point.fromBufferAttribute(pos, v));
        }
        const bodyIndices: number[] = [];
        for (const part of parts.values()) {
            const center = part.bounds.getCenter(new THREE.Vector3()), size = part.bounds.getSize(new THREE.Vector3());
            const wheel = wheels.find(pivot => Math.abs(center.x - pivot.position.x) < .01 && Math.abs(center.z - .55) < .01 &&
                Math.abs(center.y - pivot.position.y - (isTyre ? 0 : Math.sign(center.y) * hubOffset)) < .01 &&
                Math.abs(size.z - (isTyre ? 1.1 : .54)) < .01 && Math.abs(size.y - (isTyre ? .36 : .05)) < .01);
            if (!wheel) { bodyIndices.push(...part.indices); continue; }
            const piece = geometry.clone().setIndex(part.indices);
            const child = new THREE.Mesh(piece, mesh.material);
            child.position.copy(wheel.position).negate();
            child.castShadow = mesh.castShadow; child.receiveShadow = mesh.receiveShadow;
            wheel.add(child);
        }
        mesh.geometry = geometry.clone().setIndex(bodyIndices);
        mesh.userData.sharedGeometry = false;
    }
    truck.add(...wheels);
    return wheels;
}
