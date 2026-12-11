import * as THREE from 'three';
import kit from '../../../assets/models/props/trees-ru-v2.mesh.json';
import { propGeometry } from './street-props.js';
import { cityTint } from './season.js';

export type Species = 'Birch' | 'Maple' | 'Pine' | 'Spruce';

/** Rejoin the split normals of the leaf clumps. Trunks retain the authored bark and hard edges. */
export function treeGeometry(species: Species) {
    const geometry = propGeometry(kit, species);
    const normals = geometry.getAttribute('normal');
    const colors = geometry.getAttribute('color');
    const mask = new Float32Array(normals.count);
    const grouped = new Map<string, {normal: THREE.Vector3; color: THREE.Vector3; count: number}>();
    const vertexKeys: [number, string][] = [];
    const n = new THREE.Vector3();
    let offset = 0;
    for (const part of kit.assets[species]) {
        const count = part.position.length / 3;
        if (part.material.startsWith('leaf_')) {
            for (let i = 0; i < count; i++) {
                const vertex = offset + i, j = i * 3;
                const key = part.position[j] + ',' + part.position[j+1] + ',' + part.position[j+2];
                let sum = grouped.get(key);
                if (!sum) grouped.set(key, sum = {normal: new THREE.Vector3(), color: new THREE.Vector3(), count: 0});
                sum.normal.add(n.fromBufferAttribute(normals, vertex));
                sum.color.add(n.fromBufferAttribute(colors, vertex));
                sum.count++;
                vertexKeys.push([vertex, key]);
                mask[vertex] = species === 'Spruce' || species === 'Pine' ? -1 : 1;
            }
        }
        offset += count;
    }
    for (const sum of grouped.values()) {
        sum.normal.normalize();
        sum.color.divideScalar(sum.count);
    }
    for (const [vertex, key] of vertexKeys) {
        const sum = grouped.get(key)!;
        n.fromBufferAttribute(normals, vertex).lerp(sum.normal, .9).normalize();
        normals.setXYZ(vertex, n.x, n.y, n.z);
        n.fromBufferAttribute(colors, vertex).lerp(sum.color, .88);
        colors.setXYZ(vertex, n.x + .028, n.y + .022, n.z + .009);
    }
    geometry.setAttribute('crownMask', new THREE.BufferAttribute(mask, 1));
    return geometry;
}

/** One opaque, mipmapped swatch for all nearby trees. Repeat at the edges to keep the pattern seamless. */
export function treeMaterial() {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    if (typeof document === 'undefined') return mat;
    const canvas = document.createElement('canvas'), size = 128;
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return mat;
    ctx.fillStyle = '#767676';
    ctx.fillRect(0, 0, size, size);
    let seed = 12017;
    const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    for (let i = 0; i < 680; i++) {
        const x = random() * size, y = random() * size, radius = 1.5 + random() * 4;
        const angle = random() * Math.PI, grey = Math.round(54 + random() * 157);
        ctx.fillStyle = `rgb(${grey},${grey},${grey})`;
        for (const dx of [-size, 0, size]) for (const dy of [-size, 0, size]) {
            const cx = x + dx, cy = y + dy;
            if (cx < -radius || cy < -radius || cx > size+radius || cy > size+radius) continue;
            ctx.beginPath(); ctx.ellipse(cx, cy, radius * .52, radius, angle, 0, 2 * Math.PI); ctx.fill();
        }
    }
    const map = new THREE.CanvasTexture(canvas);
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.anisotropy = 4;
    mat.addEventListener('dispose', () => map.dispose());
    mat.onBeforeCompile = shader => {
        shader.uniforms.crownSwatch = { value: map };
        shader.uniforms.leafTint = cityTint('crown');
        shader.uniforms.needleTint = cityTint('conifer');
        const crownInputs = 'varying vec3 vCrownPoint, vCrownNormal; varying vec2 vCrownDetail; varying float vSeasonLeaf;\n';
        shader.vertexShader = 'attribute float crownMask;\n' + crownInputs + shader.vertexShader.replace(
            '#include <project_vertex>', `#include <project_vertex>
            float incidence = abs(dot(normalize(transformedNormal), normalize(-mvPosition.xyz)));
            vSeasonLeaf = crownMask;
            vCrownPoint = position * 2.8;
            vCrownNormal = normal;
            vCrownDetail = vec2(abs(crownMask) * (1.0 - smoothstep(25.0, 75.0, -mvPosition.z)),
                abs(crownMask) * (1.0 - smoothstep(.10,.64,incidence)) * (1.0 - smoothstep(12.0,38.0,-mvPosition.z)));`
        );
        shader.fragmentShader = 'uniform sampler2D crownSwatch; uniform vec4 leafTint, needleTint;\n' + crownInputs + shader.fragmentShader.replace(
            '#include <color_fragment>', `#include <color_fragment>
            vec4 tint = vSeasonLeaf > 0.0 ? leafTint : needleTint;
            diffuseColor.rgb = mix(diffuseColor.rgb,tint.rgb,tint.a * abs(vSeasonLeaf) * .83);
            vec3 crownDx = dFdx(vCrownPoint), crownDy = dFdy(vCrownPoint);
            if (vCrownDetail.x > 0.0) {
                // Reuse the same leaf swatch on all three planes. The facing plane retains detail at grazing angles.
                vec3 weight = vCrownNormal * vCrownNormal;
                weight *= weight;
                weight /= max(dot(weight,vec3(1.0)),.0001);
                float leaf = weight.x * textureGrad(crownSwatch,vCrownPoint.yz,crownDx.yz,crownDy.yz).r +
                    weight.y * textureGrad(crownSwatch,vCrownPoint.xz,crownDx.xz,crownDy.xz).r +
                    weight.z * textureGrad(crownSwatch,vCrownPoint.xy,crownDx.xy,crownDy.xy).r;
                if (leaf < vCrownDetail.y * .70) discard;
                diffuseColor.rgb *= mix(1.0, 0.46 + leaf * 1.12, vCrownDetail.x);
            }`
        );
    };
    return mat;
}
