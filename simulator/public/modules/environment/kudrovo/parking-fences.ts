import * as THREE from 'three';
import kit from '../../../assets/models/props/yard-ru-v1.mesh.json';
import {createYardAsset} from '../obstacles/yard-ru.js';
import {propGeometry} from './street-props.js';
import {extent,inside,distanceSquared,SpatialGrid,TILE,type Solid,type XY} from './spatial.js';
import type {Plan} from './plan.js';
import type {IndexedLandscape} from './tiles.js';

/** A schematic metal railing only on tagged parking and commercial polygons. */
export function parkingFences(root:IndexedLandscape,plan:Plan,solids:SpatialGrid<Solid>){
    const fences=plan.zones.filter(z=>z.fence),blocked=plan.zones.filter(z=>['school','kindergarten'].includes(z.kind));
    const roads=new SpatialGrid<Plan['roads'][number]>(48);
    for(const r of plan.roads)roads.add(r,extent(r.lines));
    const tiles=new Map<string,{x:number;y:number;items:THREE.Matrix4[]}>();
    let count=0,spans=0;
    for(const z of fences){
        const a=extent(z.rings);
        if(blocked.some(s=>{const b=extent(s.rings);if(a[0]>b[2]+8||a[2]<b[0]-8||a[1]>b[3]+8||a[3]<b[1]-8)return false;return z.rings.some(r=>r.some(([x,y])=>inside(s.rings,x,y)||distanceSquared(s.rings,x,y)<64));}))continue;
        let visible=false;
        for(const ring of z.rings)for(let i=1;i<ring.length;i++){
            const [x,y]=ring[i-1],[u,v]=ring[i],len=Math.hypot(u-x,v-y);if(len<1)continue;
            const dx=(u-x)/len,dy=(v-y)/len,n=Math.max(1,Math.round(len/2.5)),pitch=len/n;
            for(let j=0;j<n;j++){
                const ax=x+dx*j*pitch,ay=y+dy*j*pitch,cx=ax+dx*pitch/2,cy=ay+dy*pitch/2;
                if(roads.nearby(cx,cy,10,r=>distanceSquared(r.lines,cx,cy)<(r.width/2+.7)**2))continue;
                const ox=(Math.floor(cx/TILE)+.5)*TILE,oy=(Math.floor(cy/TILE)+.5)*TILE,key=ox+','+oy;
                let tile=tiles.get(key);if(!tile)tiles.set(key,tile={x:ox,y:oy,items:[]});
                tile.items.push(new THREE.Matrix4().makeRotationZ(Math.atan2(dy,dx)).scale(new THREE.Vector3(pitch/2.5,1,1)).setPosition(ax-ox,ay-oy,.01));
                const bx=ax+dx*pitch,by=ay+dy*pitch,nx=-dy*.07,ny=dx*.07;
                const r:XY[]=[[ax+nx,ay+ny],[bx+nx,by+ny],[bx-nx,by-ny],[ax-nx,ay-ny],[ax+nx,ay+ny]];
                solids.add({rings:[r],bottom:0,top:1.5},extent([r]));
                spans++;visible=true;
            }
        }
        if(visible)count++;
    }
    const g=propGeometry({materials:kit.materials,assets:{frame:kit.assets.FenceMesh_Span.filter(p=>p.material==='metal')}},'frame');
    const mat=new THREE.MeshLambertMaterial({vertexColors:true});
    // The Blender span has a two-triangle panel with repeat UVs. Use its authored alpha texture.
    const span=tiles.size && typeof Image!=='undefined' ? createYardAsset('FenceMesh_Span') : undefined;
    const originalNet=span?.children.find((part):part is THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial> =>
        part instanceof THREE.Mesh && part.material instanceof THREE.MeshStandardMaterial && part.material.name==='net');
    const netGeometry=originalNet?.geometry.clone(),netMaterial=originalNet?.material;
    if(netMaterial?.map){
        netMaterial.map=netMaterial.map.clone();
        netMaterial.map.anisotropy=4;
    }
    for(const tile of tiles.values()){
        const m=new THREE.InstancedMesh(g,mat,tile.items.length);tile.items.forEach((v,i)=>m.setMatrixAt(i,v));m.computeBoundingSphere();
        m.name='Рамы ограждений';
        const group=new THREE.Group();group.add(m);
        if(netGeometry && netMaterial){
            const wires=new THREE.InstancedMesh(netGeometry,netMaterial,tile.items.length);
            wires.name='Сетка ограждений';
            tile.items.forEach((v,i)=>wires.setMatrixAt(i,v));wires.computeBoundingSphere();group.add(wires);
        }
        const reach=TILE/2+4;
        root.addLevels(group,new THREE.Group(),[tile.x-reach,tile.y-reach,tile.x+reach,tile.y+reach],tile.x,tile.y,240);
    }
    return {mapped:fences.length,rendered:count,spans};
}
