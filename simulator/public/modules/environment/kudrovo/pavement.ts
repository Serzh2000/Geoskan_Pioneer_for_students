import * as THREE from 'three';
import {Batches,vertex} from './shells.js';
import type {IndexedLandscape} from './tiles.js';
import type {Rings,XY} from './spatial.js';

export function addKerbs(root: IndexedLandscape, lines: Rings) {
    const batches=new Batches(), top=new THREE.Color('#b9b7aa'), edge=new THREE.Color('#97968c');
    for(const ring of lines)for(let i=1;i<ring.length;i++){
        const a=ring[i-1],b=ring[i],dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);
        if(len<.12)continue;
        const nx=-dy/len*.21,ny=dx/len*.21, batch=batches.at((a[0]+b[0])/2,(a[1]+b[1])/2);
        const k=vertex(batch,...a,.005,edge);
        vertex(batch,...b,.005,edge);vertex(batch,...b,.15,top);vertex(batch,...a,.15,top);
        vertex(batch,b[0]+nx,b[1]+ny,.15,top);vertex(batch,a[0]+nx,a[1]+ny,.15,top);
        batch.index.push(k,k+1,k+2,k,k+2,k+3,k+3,k+2,k+4,k+3,k+4,k+5);
    }
    const mat=new THREE.MeshLambertMaterial({vertexColors:true,side:THREE.DoubleSide});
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

// Motifs use metres in the tile painter. Large-scale variation is anchored separately in world space.
export function groundPattern(kind:string,color:string):CanvasPattern|string {
    const canvas=document.createElement('canvas');canvas.width=canvas.height=128;
    const ctx=canvas.getContext('2d');if(!ctx)return color;
    ctx.fillStyle=color;ctx.fillRect(0,0,128,128);
    let state=54321;
    const random=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296);
    const paved=kind==='paving',grass=kind==='grass',asphalt=kind==='asphalt';
    for(let i=0;i<1000;i++){
        ctx.fillStyle=i%2?'rgba(255,246,211,.10)':'rgba(42,44,38,.12)';
        ctx.fillRect(random()*128,random()*128,grass?2.4:1.6,grass?4:1.5);
    }
    if(paved){
        ctx.strokeStyle='rgba(59,56,50,.29)';ctx.lineWidth=1.4;ctx.beginPath();
        for(let y=0;y<128;y+=16){ctx.moveTo(0,y);ctx.lineTo(128,y);for(let x=y%32===0?0:16;x<=128;x+=32){ctx.moveTo(x,y);ctx.lineTo(x,y+16);}}ctx.stroke();
    }
    if(asphalt){ctx.fillStyle='rgba(49,51,52,.12)';ctx.fillRect(19,53,31,12);}
    const pattern=ctx.createPattern(canvas,'repeat');
    if(pattern && typeof DOMMatrix!=='undefined')pattern.setTransform(new DOMMatrix().scale(paved?.018:.084));
    return pattern??color;
}

export function softenTiles(material:THREE.MeshLambertMaterial) {
    material.onBeforeCompile=shader=>{
        shader.vertexShader='varying vec2 vGroundWorld;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvGroundWorld=(modelMatrix*vec4(position,1.)).xy;');
        shader.fragmentShader='varying vec2 vGroundWorld;\n'+shader.fragmentShader.replace('#include <map_fragment>',`#include <map_fragment>
        vec2 p=vGroundWorld;
        float broad=sin(.099*p.x+.054*p.y+sin(.021*p.y))*.027 + sin(.046*p.y-.058*p.x)*.022;
        float uneven=sin(.41*p.x+.29*p.y+sin(.27*p.x))*.012;
        diffuseColor.rgb*=1.+broad+uneven;`);
    };
    material.customProgramCacheKey=()=>'kudrovo-ground-metres-v1';
}
