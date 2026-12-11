import * as THREE from 'three';
import type { Bounds } from './spatial.js';

/** Two reusable windows redraw the original vectors around the camera at 8 and 32 texels/metre. */
export function groundDetailWindows(paint: (box: Bounds, density: number, texture?: THREE.CanvasTexture) => THREE.CanvasTexture | null) {
    const layers = [128, 32].map(size => ({
        size, texture: { value: null as THREE.CanvasTexture | null },
        bounds: { value: new THREE.Vector4(0,0,1/size,0) }
    }));
    const eye = new THREE.Vector3(), target = new THREE.Vector3();
    let lastFrame = -1, lastCamera: THREE.Camera | undefined;
    function update(root: THREE.Object3D, camera: THREE.Camera, frame: number) {
        if (lastFrame === frame && lastCamera === camera) return;
        lastFrame = frame; lastCamera = camera;
        camera.getWorldPosition(eye);
        camera.getWorldDirection(target).add(eye);
        root.worldToLocal(eye);
        root.worldToLocal(target).sub(eye).normalize();
        for (const layer of layers) {
            const {size,texture,bounds} = layer, box = bounds.value;
            // Stop updating the close sheets above the altitude where their texels become subpixel.
            box.w = 1 - THREE.MathUtils.smoothstep(Math.abs(eye.z), size*.62, size);
            if (!box.w) continue;
            const aim = Math.min(size*.22, Math.abs(eye.z)/Math.max(.12,-target.z));
            const step = size/4;
            const x = Math.round((eye.x+target.x*aim)/step)*step - size/2;
            const y = Math.round((eye.y+target.y*aim)/step)*step - size/2;
            if (texture.value && x === box.x && y === box.y) continue;
            texture.value = paint([x,y,x+size,y+size],1024/size,texture.value ?? undefined);
            box.set(x,y,1/size,texture.value ? box.w : 0);
        }
    }
    return {
        update,
        uniforms: {
            groundBlock: layers[0].texture, groundBlockBounds: layers[0].bounds,
            groundStreet: layers[1].texture, groundStreetBounds: layers[1].bounds
        },
        dispose() { for (const layer of layers) { layer.texture.value?.dispose(); layer.texture.value = null; } }
    };
}
export type GroundWindows = ReturnType<typeof groundDetailWindows>;

export const windowSampling = `
uniform sampler2D groundBlock, groundStreet;
uniform vec4 groundBlockBounds, groundStreetBounds;
vec3 groundAt(vec3 base, sampler2D ink, vec4 box, vec2 point, vec2 dx, vec2 dy) {
    vec2 uv = (point-box.xy)*box.z;
    vec2 edge = min(uv, 1.-uv);
    float weight = box.w*smoothstep(.016,.11,min(edge.x,edge.y));
    if (weight > 0.) return mix(base,textureGrad(ink,uv,dx*box.z,dy*box.z).rgb,weight);
    return base;
}`;
