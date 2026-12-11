import * as THREE from 'three';
import { cityTint } from './season.js';
import { windowSampling, type GroundWindows } from './ground-detail.js';
import { asphaltTexture } from '../ground/surface-textures.js';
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

export type GroundCover = 'asphalt' | 'paving' | 'brick' | 'slabs' | 'soil' | 'grass' | 'gravel' | 'wood' | 'metal' | 'rubber' | 'sand';
type GroundFinish = readonly [GroundCover, string];

const taggedSurfaces: Record<string, GroundFinish> = {
    asphalt: ['asphalt', '#767877'],
    paving_stones: ['paving', '#aaa6a0'],
    bricks: ['brick', '#a88f86'],
    sett: ['paving', '#929093'],
    concrete: ['slabs', '#b4b1a9'],
    'concrete:plates': ['slabs', '#aba9a4'],
    compacted: ['soil', '#a99d87'],
    dirt: ['soil', '#a39379'],
    earth: ['soil', '#a39379'],
    ground: ['soil', '#a39379'],
    unpaved: ['soil', '#a39379'],
    mud: ['soil', '#887e6b'],
    sand: ['sand', '#c4b397'],
    gravel: ['gravel', '#aaa397'],
    fine_gravel: ['gravel', '#afa89b'],
    tartan: ['rubber', '#a48c85'],
    rubber: ['rubber', '#a48c85'],
    wood: ['wood', '#a39680'],
    metal: ['metal', '#939493'],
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
    const pavers = kind === 'paving' || kind === 'brick' || kind === 'slabs';
    if (pavers) {
        const height = kind === 'slabs' ? 32 : 16;
        const width = 32;
        for (let y = 0; y < size; y += height) {
            const offset = kind !== 'slabs' && y % (height * 2) ? width / 2 : 0;
            for (let x = -offset; x < size; x += width) {
                ctx.fillStyle = random() < 0.5 ? 'rgba(255,249,234,.09)' : 'rgba(50,45,43,.08)';
                ctx.fillRect(x, y, width, height);
                ctx.fillStyle = 'rgba(61,56,52,.34)';
                ctx.fillRect(x, y, width, 1);
                ctx.fillRect(x, y, 1, height);
            }
        }
    }
    if (kind === 'wood') {
        for (let y=0; y<size; y+=12) {
            ctx.fillStyle = 'rgba(57,42,30,.44)';
            ctx.fillRect(0,y,size,1);
            ctx.fillRect((y*11)%size,y,1,12);
            for (let j=0; j<3; j++) {
                ctx.fillStyle = 'rgba(59,46,35,.17)';
                ctx.fillRect(random()*50,y+2+random()*8,25+random()*60,.7);
            }
        }
    } else if (kind === 'metal') {
        ctx.strokeStyle = 'rgba(58,63,64,.32)';
        ctx.lineWidth = 1.7;
        ctx.beginPath();
        for (let y=0; y<size; y+=8) for (let x=0; x<size; x+=8) {
            const tilt = (x+y)%16===0 ? 2 : -2;
            ctx.moveTo(x+4-tilt,y+2); ctx.lineTo(x+4+tilt,y+6);
        }
        ctx.stroke();
    } else if (kind === 'gravel' || kind === 'soil') {
        const stones = kind === 'gravel' ? 370 : 95;
        for (let i=0; i<stones; i++) {
            ctx.fillStyle = i%3===0 ? 'rgba(65,57,47,.25)' : 'rgba(232,222,203,.20)';
            ctx.beginPath();
            ctx.ellipse(random()*size, random()*size, 1+random()*(kind==='gravel'?2.8:1.4), .6+random()*1.5, random()*3.14, 0, Math.PI*2);
            ctx.fill();
        }
    }
    const grass = kind === 'grass';
    const grain = grass ? 3 : kind === 'gravel' ? 2 : 1;
    for (let i = 0; i < 1800; i++) {
        ctx.fillStyle = i % 2 ? 'rgba(248,242,219,.07)' : 'rgba(40,44,40,.08)';
        ctx.fillRect(random() * size, random() * size, grain, grass ? 4 : grain);
    }
    const pattern = ctx.createPattern(canvas, 'repeat');
    const metresPerPixel = kind === 'slabs' ? .025 : kind === 'brick' ? .00625 : pavers ? .008 : kind==='grass' ? .055 :
        kind==='wood' ? .012 : kind==='soil' || kind==='gravel' ? .016 : .009;
    if (pattern && typeof DOMMatrix !== 'undefined') pattern.setTransform(new DOMMatrix().scale(metresPerPixel));
    return pattern ?? color;
}

let lawnScan: THREE.Texture | undefined;
function loadLawnScan() {
    if (!lawnScan) {
        lawnScan = new THREE.TextureLoader().load(new URL('../../../assets/maps/kudrovo/lawn-detail.webp', import.meta.url).href);
        lawnScan.wrapS = lawnScan.wrapT = THREE.RepeatWrapping;
        lawnScan.anisotropy = 8;
        // These channels encode brightness and greenness relative to the original scan's mean.
        lawnScan.colorSpace = THREE.NoColorSpace;
        lawnScan.userData.shared = true;
    }
    return lawnScan;
}

export function softenTiles(material:THREE.MeshLambertMaterial, tileOrigin?: THREE.Vector2, windows?:GroundWindows) {
    const detail = tileOrigin ? loadLawnScan() : null;
    material.onBeforeCompile=shader=>{
        shader.uniforms.lawnTint = cityTint('lawn');
        if (detail) {
            shader.uniforms.lawnDetail = { value: detail };
            shader.uniforms.pavementGrain = { value: asphaltTexture() };
            shader.uniforms.tileOrigin = { value: tileOrigin };
            shader.uniforms.scanReady = { get value() { return detail.image ? 1 : 0; } };
        }
        if (windows) Object.assign(shader.uniforms,windows.uniforms);
        const position = detail ? 'position.xy + tileOrigin' : '(modelMatrix * vec4(position,1.)).xy';
        shader.vertexShader=(detail ? 'uniform vec2 tileOrigin;\n' : '')+'varying vec2 vGroundWorld;\n'+
            shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvGroundWorld=' + position + ';');
        shader.fragmentShader=(windows ? windowSampling+'\n' : '')+(detail ? 'uniform sampler2D lawnDetail, pavementGrain; uniform float scanReady;\n' : '')+
            'uniform vec4 lawnTint; varying vec2 vGroundWorld;\n'+shader.fragmentShader.replace('#include <map_fragment>',`#include <map_fragment>
        vec2 p=vGroundWorld;
        ${windows ? `vec2 dx=dFdx(p), dy=dFdy(p);
        diffuseColor.rgb=groundAt(diffuseColor.rgb,groundBlock,groundBlockBounds,p,dx,dy);
        diffuseColor.rgb=groundAt(diffuseColor.rgb,groundStreet,groundStreetBounds,p,dx,dy);` : ''}
        float broad=sin(.099*p.x+.054*p.y+sin(.021*p.y))*.027 + sin(.046*p.y-.058*p.x)*.022;
        float uneven=sin(.41*p.x+.29*p.y+sin(.27*p.x))*.012;
        // Only resolve individual grains where the pixel covers less than one cell.
        float footprint = max(length(dFdx(p)), length(dFdy(p)));
        float nearGrain = 1.0 - smoothstep(.015, .048, footprint);
        float lawn = smoothstep(.008,.064,diffuseColor.g-max(diffuseColor.r,diffuseColor.b));
        ${detail ? 'nearGrain = 0.0;' : ''}
        float variation = broad + uneven;
        if (nearGrain > 0.0) {
            vec3 hash = fract(floor(p.xyx * 26.0) * vec3(.1031, .1030, .0973));
            hash += dot(hash, hash.yzx + 33.33);
            float grain = fract((hash.x + hash.y) * hash.z);
            variation += (grain - .5) * .16 * nearGrain;
        }
        diffuseColor.rgb=mix(diffuseColor.rgb,lawnTint.rgb,lawnTint.a*lawn)*(1.+variation);
        ${detail ? `
        // The colour tile locates the lawn. Its metre-scale resolution never resamples the scan.
        vec2 meadowUv = p*.5 + .045*vec2(sin(.61*p.y+.29*p.x), sin(.53*p.x-.17*p.y));
        vec2 blades = texture2D(lawnDetail, meadowUv).rg - vec2(128./255.);
        float grassCover = lawn * scanReady * (1. - smoothstep(.62,.9,lawnTint.a));
        diffuseColor.rgb *= max(vec3(.20),vec3(1.) + grassCover * (
            blades.x*vec3(1.67) + blades.y*vec3(-.87,.45,-.61)));
        float water = smoothstep(.022,.085,diffuseColor.b-diffuseColor.r) * smoothstep(.01,.044,diffuseColor.b-diffuseColor.g);
        float stone = texture2D(pavementGrain,p/1.6).r - .75;
        diffuseColor.rgb *= 1. + stone*.65*(1.-lawn)*(1.-water);
        float ripple = sin(p.x*14.+p.y*6.+3.5*sin(p.y*1.8+p.x)) * sin(p.y*.73-p.x*1.38);
        ripple += .55*sin(p.y*11.-p.x*8.+2.*sin(p.x*2.2+p.y*1.9));
        diffuseColor.rgb *= 1. + water*.038*ripple*(1.-smoothstep(.04,.14,footprint));` : ''}`);
    };
    material.customProgramCacheKey=()=> detail ? 'kudrovo-lawn-scan-v1' : 'kudrovo-ground-season-v3';
}
