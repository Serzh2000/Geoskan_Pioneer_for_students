import * as THREE from 'three';
import { Detail, sampled, v } from './person-detail-geometry.js';
import { merged, peopleGeometry, tint } from './person-model.js';

const wheels = new Map<number, THREE.BufferGeometry>(), bodies = new Map<number, THREE.BufferGeometry>();
export function strollerWheel(radius: number) {
    let geometry = wheels.get(radius);
    if (geometry) return geometry;
    const rim = (r: number, tube: number, colour: number) =>
        tint(new THREE.TorusGeometry(r, tube, 7, 24).rotateX(Math.PI / 2).deleteAttribute('uv'), colour);
    const detail = new Detail(), alloy = new THREE.Color(0xa6a7a5), axle = new THREE.Color(0x505963);
    for (let i = 0; i < 5; i++) {
        const theta = i * Math.PI * 2 / 5;
        const at = (r: number, a: number, y: number) => v(r * Math.cos(a), y, r * Math.sin(a));
        detail.tube([at(.012,theta,.004),at(radius * .48,theta + .13,.011),at(radius - .024,theta + .19,0)], [.009,.007,.006], alloy, 5);
    }
    detail.tube([v(0,-.026,0),v(0,.026,0)], .021, axle, 10);
    geometry = merged([rim(radius - .016,.016,0x35383d), rim(radius - .032,.0065,0xa0a5a7), detail.geometry()!]);
    wheels.set(radius, geometry);
    return geometry;
}

export function strollerBody(seed: number) {
    const variant = Math.abs(seed) % 4;
    let geometry = bodies.get(variant);
    if (geometry) return geometry;
    const body = peopleGeometry('Stroller').clone(), colors = body.getAttribute('color');
    const fabric = new THREE.Color([0xbb6849,0x587a6b,0x807295,0x58748a][variant]);
    for (let i = 0; i < colors.count; i++) {
        const red = colors.getX(i);
        if (red > colors.getY(i) * 2.2 && red > .20) {
            const light = red / .52;
            colors.setXYZ(i, fabric.r * light, fabric.g * light, fabric.b * light);
        }
    }
    const detail = new Detail(), piping = fabric.clone().multiplyScalar(.62);
    // Piping follows the cut panels of the Blender canopy, including its forward lip.
    for (const [x, width, rise, overhang] of [[.185,.231,.246,.079],[.086,.236,.262,.025],[-.030,.229,.217,0]]) {
        detail.tube(sampled(17, t => {
            const a = t * Math.PI;
            return v(x + overhang * Math.sin(a), (width + .002) * Math.cos(a), .664 + rise * Math.sin(a));
        }), .0037, piping, 5);
    }
    for (const side of [-1,1]) {
        detail.tube([v(-.445,side*.115,.98),v(-.445,side*.237,.98)], .020, new THREE.Color(0x50443e), 9);
        detail.tube([v(.095,side*.219,.332),v(.095,side*.239,.332)], .024, new THREE.Color(0x959b9a), 9);
    }
    geometry = merged([body, detail.geometry()!]);
    bodies.set(variant,geometry);
    return geometry;
}
