import * as THREE from 'three';
import { addRoadPaint } from '../public/modules/environment/kudrovo/road-paint.js';
import type { Road } from '../public/modules/environment/kudrovo/plan.js';

test.each([0, -1.214, Math.PI/2])('road paint stays inside the kerb and leaves the crossing clear at angle %f', angle => {
    const c = Math.cos(angle), s = Math.sin(angle), width = 9.75;
    const road: Road = { id: 'road', path: false, kind: 'residential', width, lanes: 2,
        lines: [[[-35*c,-35*s], [0,0], [35*c,35*s]]] };
    const root = new THREE.Group();
    addRoadPaint(root, [{ kind:'crossing', point:[0,0], angle, width }], [road]);
    root.updateMatrixWorld(true);
    const offsets: number[] = [];
    let laneQuads = 0;
    for (const child of root.children as THREE.Mesh<THREE.BufferGeometry>[]) {
        const p = child.geometry.getAttribute('position');
        for (let i = 0; i < p.count; i += 4) {
            const vertices = Array.from({length:4}, (_,j) => new THREE.Vector3().fromBufferAttribute(p,i+j).applyMatrix4(child.matrixWorld));
            const along = vertices.map(v => v.x*c + v.y*s);
            const across = vertices.map(v => v.y*c - v.x*s);
            const lo = Math.min(...along), hi = Math.max(...along), left = Math.min(...across), right = Math.max(...across);
            if (lo < 0 && hi > 0) {
                expect(hi-lo).toBeCloseTo(3.6,3);
                expect(right-left).toBeCloseTo(.50,3);
                expect(Math.max(-left, right)).toBeLessThan(width/2);
                offsets.push((left+right)/2);
            } else {
                expect(lo > 1.8 || hi < -1.8).toBe(true);
                expect(right-left).toBeCloseTo(.22,3);
                laneQuads++;
            }
            const normal = vertices[1].clone().sub(vertices[0]).cross(vertices[2].clone().sub(vertices[0]));
            expect(normal.z).toBeGreaterThan(0);
        }
    }
    offsets.sort((a,b)=>a-b);
    expect(offsets).toHaveLength(9);
    expect(offsets[0]+offsets[8]).toBeCloseTo(0,3);
    for (let i=1; i<offsets.length; i++) expect(offsets[i]-offsets[i-1]).toBeCloseTo(1,3);
    expect(laneQuads).toBeGreaterThan(4);
});
