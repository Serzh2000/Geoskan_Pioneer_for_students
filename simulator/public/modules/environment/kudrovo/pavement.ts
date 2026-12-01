import * as THREE from 'three';
import { cityTint } from './season.js';
import {Batches,vertex} from './shells.js';
import type {IndexedLandscape} from './tiles.js';
import type {Rings,XY} from './spatial.js';

export function addKerbs(root: IndexedLandscape, lines: Rings) {
    const batches = new Batches(), top = new THREE.Color('#b3b0a7'), edge = new THREE.Color('#928f87');
    for (const ring of lines) {
        let distance = 0;
        for (let i = 1; i < ring.length; i++) {
            const a = ring[i-1], b = ring[i], dx = b[0]-a[0], dy = b[1]-a[1], len = Math.hypot(dx,dy);
            if (len < .12) continue;
            const nx = -dy/len*.21, ny = dx/len*.21, batch = batches.at((a[0]+b[0])/2,(a[1]+b[1])/2);
            const next = distance + len;
            const k = vertex(batch,...a,.005,edge,distance);
            vertex(batch,...b,.005,edge,next); vertex(batch,...b,.15,top,next); vertex(batch,...a,.15,top,distance);
            vertex(batch,b[0]+nx,b[1]+ny,.15,top,next); vertex(batch,a[0]+nx,a[1]+ny,.15,top,distance);
            batch.index.push(k,k+1,k+2,k,k+2,k+3,k+3,k+2,k+4,k+3,k+4,k+5);
            distance = next;
        }
    }
    const mat=new THREE.MeshLambertMaterial({vertexColors:true,side:THREE.DoubleSide});
    // UV.x measures distance around the kerb, so concrete joints continue through corners and tile boundaries.
    mat.onBeforeCompile = shader => {
        shader.vertexShader = 'varying float vKerbDistance;\n' + shader.vertexShader.replace(
            '#include <begin_vertex>', '#include <begin_vertex>\nvKerbDistance = uv.x;'
        );
        shader.fragmentShader = 'varying float vKerbDistance;\n' + shader.fragmentShader.replace(
            '#include <color_fragment>', `#include <color_fragment>
            float footprint = max(fwidth(vKerbDistance), 0.001);
            float jointDistance = abs(fract(vKerbDistance + 0.5) - 0.5);
            float joint = 1.0 - smoothstep(0.0, 0.016 + footprint * 0.5, jointDistance);
            diffuseColor.rgb *= 1.0 - 0.3 * joint * (1.0 - smoothstep(0.025, 0.16, footprint));`
        );
    };
    for(const {mesh} of batches.meshes(mat)){
        const lod=new THREE.LOD();lod.position.copy(mesh.position);mesh.position.set(0,0,0);
        lod.addLevel(mesh,0);lod.addLevel(new THREE.Group(),320,.1);root.add(lod);
    }
}

export function shiftedLine(line: XY[], distance: number):XY[] {
    return line.map(([x,y],i)=>{
        const a=line[Math.max(i-1,0)],b=line[Math.min(i+1,line.length-1)];
        const dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy)||1;
        return [x-distance*dy/len,y+distance*dx/len];
    });
}

export type GroundCover = 'asphalt' | 'paving' | 'slabs' | 'soil' | 'grass' | 'gravel';
type GroundFinish = readonly [GroundCover, string];

const taggedSurfaces: Record<string, GroundFinish> = {
    asphalt: ['asphalt', '#767877'],
    paving_stones: ['paving', '#aaa6a0'],
    bricks: ['paving', '#a88f86'],
    sett: ['paving', '#929093'],
    concrete: ['slabs', '#b4b1a9'],
    'concrete:plates': ['slabs', '#aba9a4'],
    compacted: ['soil', '#a99d87'],
    dirt: ['soil', '#a39379'],
    earth: ['soil', '#a39379'],
    ground: ['soil', '#a39379'],
    unpaved: ['soil', '#a39379'],
    mud: ['soil', '#887e6b'],
    sand: ['soil', '#c4b397'],
    gravel: ['gravel', '#aaa397'],
    fine_gravel: ['gravel', '#afa89b'],
    tartan: ['soil', '#a48c85'],
    grass_paver: ['paving', '#939986']
};

/** Untagged sidewalks keep a neutral finish. Vehicular asphalt depends on the road class. */
export function roadFinish(surface: string | undefined, kind: string, path: boolean): GroundFinish {
    const tagged = surface && taggedSurfaces[surface];
    if (tagged && (path || surface !== 'asphalt')) return tagged;
    if (path) return ['paving', '#b0aaa0'];
    if (kind === 'track' && surface !== 'asphalt') return ['soil', '#a29981'];
    if (kind === 'service') return ['asphalt', '#747472'];
    return ['asphalt', ['trunk', 'motorway', 'primary'].includes(kind) ? '#56595a' : '#626569'];
}

// Each material swatch is baked into the existing map tiles once. Dimensions are in metres.
export function groundPattern(kind: GroundCover, color: string): CanvasPattern | string {
    const canvas = document.createElement('canvas');
    const size = 128;
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return color;
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, size, size);
    let state = 54321;
    const random = () => ((state = Math.imul(state,1664525) + 1013904223 >>> 0) / 4294967296);
    const pavers = kind === 'paving' || kind === 'slabs';
    if (pavers) {
        const height = kind === 'slabs' ? 32 : 16;
        const width = 32;
        for (let y = 0; y < size; y += height) {
            const offset = kind === 'paving' && y % (height * 2) ? width / 2 : 0;
            for (let x = -offset; x < size; x += width) {
                ctx.fillStyle = random() < 0.5 ? 'rgba(255,249,234,.09)' : 'rgba(50,45,43,.08)';
                ctx.fillRect(x, y, width, height);
                ctx.fillStyle = 'rgba(61,56,52,.34)';
                ctx.fillRect(x, y, width, 1);
                ctx.fillRect(x, y, 1, height);
            }
        }
    }
    const grass = kind === 'grass';
    const grain = grass ? 3 : kind === 'gravel' ? 2 : 1;
    for (let i = 0; i < 1800; i++) {
        ctx.fillStyle = i % 2 ? 'rgba(248,242,219,.07)' : 'rgba(40,44,40,.08)';
        ctx.fillRect(random() * size, random() * size, grain, grass ? 4 : grain);
    }
    const pattern = ctx.createPattern(canvas, 'repeat');
    const metresPerPixel = kind === 'slabs' ? 0.04 : pavers ? 0.016 : 0.055;
    if (pattern && typeof DOMMatrix !== 'undefined') pattern.setTransform(new DOMMatrix().scale(metresPerPixel));
    return pattern ?? color;
}

export function softenTiles(material:THREE.MeshLambertMaterial) {
    material.onBeforeCompile=shader=>{
        shader.uniforms.lawnTint = cityTint('lawn');
        shader.vertexShader='varying vec2 vGroundWorld;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvGroundWorld=(modelMatrix*vec4(position,1.)).xy;');
        shader.fragmentShader='uniform vec4 lawnTint; varying vec2 vGroundWorld;\n'+shader.fragmentShader.replace('#include <map_fragment>',`#include <map_fragment>
        vec2 p=vGroundWorld;
        float broad=sin(.099*p.x+.054*p.y+sin(.021*p.y))*.027 + sin(.046*p.y-.058*p.x)*.022;
        float uneven=sin(.41*p.x+.29*p.y+sin(.27*p.x))*.012;
        // Only resolve individual grains where the pixel covers less than one cell.
        float footprint = max(length(dFdx(p)), length(dFdy(p)));
        float nearGrain = 1.0 - smoothstep(.015, .048, footprint);
        float variation = broad + uneven;
        if (nearGrain > 0.0) {
            vec3 hash = fract(floor(p.xyx * 26.0) * vec3(.1031, .1030, .0973));
            hash += dot(hash, hash.yzx + 33.33);
            float grain = fract((hash.x + hash.y) * hash.z);
            variation += (grain - .5) * .16 * nearGrain;
        }
        float lawn = smoothstep(.008,.064,diffuseColor.g-max(diffuseColor.r,diffuseColor.b));
        diffuseColor.rgb=mix(diffuseColor.rgb,lawnTint.rgb,lawnTint.a*lawn)*(1.+variation);`);
    };
    material.customProgramCacheKey=()=>'kudrovo-ground-season-v3';
}
