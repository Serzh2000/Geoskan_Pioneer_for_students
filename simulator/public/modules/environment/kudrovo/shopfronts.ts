import * as THREE from 'three';
import type {Plan} from './plan.js';
import {TILE} from './spatial.js';
type Front=NonNullable<Plan['shops']>[number];
function fascia(shop:Front){
    if(/хлеб|пирог|буше|пекар/i.test(shop.name??''))return '#806a4a';
    if(/аптек|здрав|сбер|вкусвилл/i.test(shop.name??'')||shop.kind==='pharmacy')return '#4a7564';
    if(shop.kind==='bank'||shop.kind==='post_office')return '#475e81';
    if(['cafe','restaurant','fast_food'].includes(shop.kind))return '#876a61';
    return '#52666d';
}
export function addShopfronts(root:THREE.Group,shops:Front[]){
    if(!shops.length || typeof document==='undefined')return;
    const canvas=document.createElement('canvas'),cols=8,cw=256,ch=128;
    const unique=[...new Map(shops.map(s=>[(s.name??'')+'/'+fascia(s),s])).values()];
    const rows=Math.ceil(unique.length/cols);
    canvas.width=cols*cw;canvas.height=rows*ch;
    const ctx=canvas.getContext('2d');if(!ctx)return;
    const slots=new Map<string,number>();
    unique.forEach((s,i)=>{
        slots.set((s.name??'')+'/'+fascia(s),i);const x=(i%cols)*cw,y=Math.floor(i/cols)*ch;
        ctx.fillStyle='#a3babd';ctx.fillRect(x,y,cw,ch);
        const gradient=ctx.createLinearGradient(x,y+42,x+130,y+125);
        gradient.addColorStop(0,'#c2d2d0');gradient.addColorStop(.48,'#879b9c');gradient.addColorStop(1,'#62797a');
        ctx.fillStyle=gradient;ctx.fillRect(x+3,y+36,cw-6,ch-40);
        ctx.fillStyle='#667579';for(let j=0;j<=4;j++)ctx.fillRect(x+j*63,y+36,3,ch-38);
        ctx.fillRect(x+2,y+63,cw-4,2);
        ctx.fillStyle=fascia(s);ctx.fillRect(x,y,cw,36);
        if(s.name){ctx.font='600 25px Arial, sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle='#f1efe3';ctx.fillText(s.name,x+cw/2,y+18,cw-14);}
    });
    const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;texture.anisotropy=4;
    const mat=new THREE.MeshLambertMaterial({map:texture});
    mat.onBeforeCompile=s=>{
        s.vertexShader='attribute vec2 storefrontCell;\n'+s.vertexShader.replace('#include <uv_vertex>',`#include <uv_vertex>
        vMapUv=(storefrontCell+mix(vec2(.007),vec2(.993),uv))/vec2(${cols}.0,${rows}.0);`);
    };
    mat.customProgramCacheKey=()=>'kudrovo-shopfront-'+rows;
    mat.addEventListener('dispose',()=>texture.dispose());
    const groups=new Map<string,{x:number;y:number;fronts:Front[]}>();
    for(const s of shops){
        const x=(Math.floor(s.point[0]/TILE)+.5)*TILE,y=(Math.floor(s.point[1]/TILE)+.5)*TILE,key=x+','+y;
        let group=groups.get(key);if(!group)groups.set(key,group={x,y,fronts:[]});group.fronts.push(s);
    }
    for(const b of groups.values()){
        const g=new THREE.PlaneGeometry(1,1),mesh=new THREE.InstancedMesh(g,mat,b.fronts.length),cells:number[]=[];
        b.fronts.forEach((s,i)=>{
            const co=Math.cos(s.angle),si=Math.sin(s.angle),slot=slots.get((s.name??'')+'/'+fascia(s))!;
            const m=new THREE.Matrix4().makeBasis(new THREE.Vector3(co*s.width,si*s.width,0),new THREE.Vector3(0,0,2.8),new THREE.Vector3(si,-co,0));
            m.setPosition(s.point[0]-b.x,s.point[1]-b.y,1.65);mesh.setMatrixAt(i,m);
            cells.push(slot%cols,rows-1-Math.floor(slot/cols));
        });
        g.setAttribute('storefrontCell',new THREE.InstancedBufferAttribute(new Float32Array(cells),2));
        mesh.computeBoundingSphere();const lod=new THREE.LOD();lod.position.set(b.x,b.y,0);lod.addLevel(mesh,0);lod.addLevel(new THREE.Group(),240,.08);root.add(lod);
    }
}
