import * as THREE from 'three';
import type {Plan} from './plan.js';
import {TILE} from './spatial.js';
import {drawShopfront,frontKey,shopAtlasLayout} from './shop-sign-art.js';
type Front=NonNullable<Plan['shops']>[number];
export function addShopfronts(root:THREE.Group,shops:Front[]){
    if(!shops.length || typeof document==='undefined')return;
    const unique=[...new Map(shops.map(s=>[frontKey(s),s])).entries()];
    const {columns:cols,rows,width:cw,height:ch}=shopAtlasLayout(unique.length);
    const canvas=document.createElement('canvas');
    canvas.width=cols*cw; canvas.height=rows*ch;
    const ctx=canvas.getContext('2d'); if(!ctx)return;
    const slots=new Map<string,number>();
    unique.forEach(([key,s],i)=>{
        slots.set(key,i);
        drawShopfront(ctx,s,(i%cols)*cw,Math.floor(i/cols)*ch,cw,ch);
    });
    const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;texture.anisotropy=4;
    const mat=new THREE.MeshLambertMaterial({map:texture});
    mat.onBeforeCompile=s=>{
        s.vertexShader='attribute vec2 storefrontCell;\nattribute float storefrontBottom;\n'+s.vertexShader.replace('#include <uv_vertex>',`#include <uv_vertex>
        vMapUv=(storefrontCell+mix(vec2(.007,storefrontBottom),vec2(.993),uv))/vec2(${cols}.0,${rows}.0);`);
    };
    mat.customProgramCacheKey=()=>'kudrovo-shopfront-'+cols+'x'+rows;
    mat.addEventListener('dispose',()=>texture.dispose());
    const groups=new Map<string,{x:number;y:number;fronts:Front[]}>();
    const cellSize = TILE / 2;
    for(const s of shops){
        const x=(Math.floor(s.point[0]/cellSize)+.5)*cellSize,y=(Math.floor(s.point[1]/cellSize)+.5)*cellSize,key=x+','+y;
        let group=groups.get(key);if(!group)groups.set(key,group={x,y,fronts:[]});group.fronts.push(s);
    }
    for(const b of groups.values()){
        const g=new THREE.PlaneGeometry(1,1),mesh=new THREE.InstancedMesh(g,mat,b.fronts.length),cells:number[]=[],bottoms:number[]=[];
        mesh.name='Витрины и вывески';
        mesh.userData.storefrontIds=b.fronts.map(s=>s.osm);
        b.fronts.forEach((s,i)=>{
            const co=Math.cos(s.angle),si=Math.sin(s.angle),slot=slots.get(frontKey(s))!;
            const plaque=s.display==='plaque';
            const m=new THREE.Matrix4().makeBasis(new THREE.Vector3(co*s.width,si*s.width,0),new THREE.Vector3(0,0,plaque ? .67 : 2.8),new THREE.Vector3(si,-co,0));
            m.setPosition(s.point[0]-b.x,s.point[1]-b.y,plaque ? 2.08 : 1.57);mesh.setMatrixAt(i,m);
            cells.push(slot%cols,rows-1-Math.floor(slot/cols));
            // Address-only sites carry a nameplate; only measured ground-floor POIs use the glazing artwork.
            bottoms.push(plaque ? .765 : .007);
        });
        g.setAttribute('storefrontCell',new THREE.InstancedBufferAttribute(new Float32Array(cells),2));
        g.setAttribute('storefrontBottom',new THREE.InstancedBufferAttribute(new Float32Array(bottoms),1));
        mesh.computeBoundingSphere();const lod=new THREE.LOD();lod.position.set(b.x,b.y,0);lod.addLevel(mesh,0);lod.addLevel(new THREE.Group(),240,.08);root.add(lod);
    }
}
