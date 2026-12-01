import * as THREE from 'three';
import { insidePolygon, type Point2 } from '../environment/training/geography.js';
import { quad } from '../environment/training/decal-geometry.js';
import type { TrainingLayout } from '../environment/training/layout.js';

export type ActivityPoint = Point2 & { kind: 'swing-seat' | 'slide-entry' | 'sandbox'; z: number };
export type Playground = {
    id: number; polygon: Point2[]; center: Point2; heading: number; elevation: number;
    activities: Array<ActivityPoint & { heading: number; animateSwing?: (angle: number) => void }>;
};
export const SWING_TOP = 2.52;

function swingSeat(marker: THREE.Object3D, point: ActivityPoint): (angle: number) => void {
    const seat = marker.localToWorld(new THREE.Vector3(point.x, point.y, 0));
    const along = marker.localToWorld(new THREE.Vector3(point.x, point.y + 1, 0));
    const segments: Array<{ positions: THREE.BufferAttribute; indices: number[]; xyz: number[]; x: number; y: number; z: number; dx: number; dy: number }> = [];
    for (const child of marker.parent?.children ?? []) {
        const mesh = child as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
        if (!mesh.isMesh || !['red', 'metal'].includes(mesh.material.name)) continue;
        const positions = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
        const center = mesh.worldToLocal(seat.clone()), vector = mesh.worldToLocal(along.clone()).sub(center);
        const dx = vector.x, dy = vector.y, indices: number[] = [], xyz: number[] = [];
        for (let i = 0; i < positions.count; i++) {
            const x = positions.getX(i) - center.x, y = positions.getY(i) - center.y, z = positions.getZ(i) - center.z;
            if (z < .485 || z > SWING_TOP + .01 || mesh.material.name === 'red' && z > .57) continue;
            const forward = x * dx + y * dy, across = x * dy - y * dx;
            if (Math.abs(forward) > .19 || Math.abs(across) > .33) continue;
            indices.push(i); xyz.push(forward, across, z);
        }
        if (indices.length) segments.push({ positions, indices, xyz, x: center.x, y: center.y, z: center.z, dx, dy });
    }
    let last = 0;
    return angle => {
        if (angle === last) return;
        last = angle;
        const c = Math.cos(angle), s = Math.sin(angle);
        for (const { positions, indices, xyz, x, y, z, dx, dy } of segments) {
            for (let i = 0; i < indices.length; i++) {
                const a = xyz[i * 3], b = xyz[i * 3 + 1], h = xyz[i * 3 + 2] - SWING_TOP;
                const d = a * c - h * s;
                positions.setXYZ(indices[i], x + d * dx + b * dy, y + d * dy - b * dx, z + SWING_TOP + a * s + h * c);
            }
            positions.needsUpdate = true;
        }
    };
}
export type DoorAccess = { threshold: Point2; inside: Point2; heading: number };
export const doorAccess = (approach: Point2, outward: number): DoorAccess => {
    const dx = Math.cos(outward), dy = Math.sin(outward);
    return {
        threshold: { x: approach.x - dx * .18, y: approach.y - dy * .18 },
        inside: { x: approach.x - dx * .55, y: approach.y - dy * .55 },
        heading: outward + Math.PI,
    };
};

/** Activity markers use court-local coordinates. Town courts also supply the exact boundary. */
export function readPlaygrounds(terrain: THREE.Group, layout: TrainingLayout): Playground[] {
    const result: Playground[] = [];
    const tmp = new THREE.Vector3(), look = new THREE.Vector3();
    const courts = layout.town?.parcels.filter(p => p.kind === 'court') ?? [];
    terrain.updateWorldMatrix(true, true);
    terrain.traverse(marker => {
        const points = marker.userData.activityPoints as ActivityPoint[] | undefined;
        if (!points?.length) return;
        const convert = (x: number, y: number, z: number) => terrain.worldToLocal(marker.localToWorld(tmp.set(x, y, z)));
        const center3 = convert(0, 0, 0).clone(), center = { x: center3.x, y: center3.y };
        look.copy(convert(1, 0, 0)).sub(center3);
        const heading = Math.atan2(look.y, look.x);
        const town = courts.find(court => insidePolygon(center, court.points));
        const large = points.some(p => p.kind === 'sandbox' && p.x > 3);
        // The stand-alone district courts use either 11 × 8 or 7 × 4 m.
        const polygon = town?.points ?? quad(center, heading, large ? 5.5 : 3.5, large ? 4 : 2);
        const activities = points.map(({ x, y, z, kind }) => {
            const point = convert(x, y, z);
            const slideHeading = x < -2.5 ? 0 : -Math.PI / 2;
            return { x: point.x, y: point.y, z: point.z - center3.z, kind,
                animateSwing: kind === 'swing-seat' ? swingSeat(marker, { x, y, z, kind }) : undefined,
                heading: heading + (kind === 'slide-entry' ? slideHeading : Math.PI / 2) };
        }).filter(p => insidePolygon(p, polygon));
        if (activities.length) result.push({ id: result.length, polygon, center, heading, elevation: center3.z, activities });
    });
    return result;
}
