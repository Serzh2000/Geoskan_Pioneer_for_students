import { jest } from '@jest/globals';
import * as THREE from 'three';
import { groundDetailWindows } from '../public/modules/environment/kudrovo/ground-detail.js';
import { roadFinish } from '../public/modules/environment/kudrovo/pavement.js';
import type { Bounds } from '../public/modules/environment/kudrovo/spatial.js';

test('close colour sheets cross map tiles, follow the camera in map space and reuse bounded texture storage', () => {
    const paints: {box:Bounds;density:number;texture:THREE.CanvasTexture}[] = [];
    const windows = groundDetailWindows((box,density,reuse) => {
        const texture = reuse ?? new THREE.CanvasTexture(null as unknown as HTMLCanvasElement);
        paints.push({box,density,texture});
        return texture;
    });
    const root = new THREE.Group();
    root.position.set(100,-200,7);
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(350,50,11); camera.lookAt(350,50,7);
    windows.update(root,camera,1);
    expect(paints.map(p=>p.density)).toEqual([8,32]);
    expect(paints.every(p=>p.box[0]<250 && p.box[2]>250 && (p.box[2]-p.box[0])*p.density===1024)).toBe(true);
    camera.position.x += .1;
    windows.update(root,camera,2);
    expect(paints).toHaveLength(2);
    camera.position.x += 160;
    windows.update(root,camera,3);
    expect(paints).toHaveLength(4);
    expect(paints[2].texture).toBe(paints[0].texture);
    expect(paints[3].texture).toBe(paints[1].texture);
    camera.position.z = 160;
    windows.update(root,camera,4);
    expect(paints).toHaveLength(4);
    expect(windows.uniforms.groundBlockBounds.value.w).toBe(0);
    expect(windows.uniforms.groundStreetBounds.value.w).toBe(0);
    const released = jest.fn();
    for (const p of paints.slice(0,2)) p.texture.addEventListener('dispose',released);
    windows.dispose(); windows.dispose();
    expect(released).toHaveBeenCalledTimes(2);
});

test.each([['wood','wood'],['metal','metal'],['rubber','rubber'],['tartan','rubber'],['sand','sand'],['fine_gravel','gravel']])(
    'mapped %s uses its corresponding material', (tag,kind) => expect(roadFinish(tag,'footway',true)[0]).toBe(kind)
);
