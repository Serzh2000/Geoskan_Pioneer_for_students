import * as THREE from 'three';
import street from '../../../assets/models/props/street-ru-v1.mesh.json';
import yard from '../../../assets/models/props/yard-ru-v1.mesh.json';
import extra from '../../../assets/models/props/kudrovo-street-v1.mesh.json';
import {segmentCrossing, type Point2} from '../training/geography.js';
import {distanceSquared,extent,inside,SpatialGrid,type XY,type Solid,TILE} from './spatial.js';
import type {Plan} from './plan.js';
import type {IndexedLandscape} from './tiles.js';

type Part={material:string;position:number[];normal:number[];index:number[]};
type Kit={materials:Record<string,{color:number[]}>;assets:Record<string,Part[]>};
const assets={lamp:[yard,'StreetLamp'],double:[extra,'DoubleLamp'],signal:[extra,'TrafficLight'],stop:[street,'BusStop'],bench:[yard,'Bench'],bin:[yard,'Trash'],bike:[extra,'BikeRack'],bollard:[extra,'Bollard']} as const;
type Kind=keyof typeof assets;
export type PilotStopApproach = {anchor:XY; walk:XY; heading:number; width:number};

function intersects(footprint:XY[], rings:XY[][]) {
    if(footprint.some(([x,y])=>inside(rings,x,y)) || rings.some(ring=>ring.some(([x,y])=>inside([footprint],x,y))))return true;
    const point=([x,y]:XY):Point2=>({x,y});
    return footprint.slice(1).some((b,i)=>rings.some(ring=>ring.slice(1).some((d,j)=>
        segmentCrossing(point(footprint[i]),point(b),point(ring[j]),point(d)))));
}

function shelterAt(approach:PilotStopApproach, road:XY, bounds:THREE.Box3, plan:Plan, grid:SpatialGrid<Solid>) {
    const {walk,heading,width,anchor}=approach, nx=-Math.sin(heading), ny=Math.cos(heading);
    const side=Math.sign((road[0]-walk[0])*nx+(road[1]-walk[1])*ny) || 1;
    const existing=-side*((anchor[0]-walk[0])*nx+(anchor[1]-walk[1])*ny);
    // The open front is authored on -Y. Retain the surveyed station along the walk and keep the entire shelter behind it.
    const setback=Math.max(existing,width/2-bounds.min.y+.16);
    const angle=heading+(side>0?Math.PI:0), c=Math.cos(angle), s=Math.sin(angle);
    const x=walk[0]-side*nx*setback, y=walk[1]-side*ny*setback;
    const footprint=([[bounds.min.x,bounds.min.y],[bounds.max.x,bounds.min.y],[bounds.max.x,bounds.max.y],
        [bounds.min.x,bounds.max.y],[bounds.min.x,bounds.min.y]] as XY[]).map(([u,v]):XY=>[x+u*c-v*s,y+u*s+v*c]);
    const reach=Math.max(...footprint.map(([u,v])=>Math.hypot(x-u,y-v)));
    if(grid.nearby(x,y,reach,solid=>solid.bottom<bounds.max.z && solid.top>0 && intersects(footprint,solid.rings)) ||
        plan.zones.some(zone=>zone.fence && intersects(footprint,zone.rings)))throw new Error('Павильон не помещается у тротуара остановки');
    return {x,y,angle};
}

export function propGeometry(pack:Kit,name:string) {
    const p:number[]=[],n:number[]=[],rgb:number[]=[],idx:number[]=[];
    for(const part of pack.assets[name]){
        const off=p.length/3,color=pack.materials[part.material].color;
        for(let i=0;i<part.position.length;i+=3)rgb.push(color[0],color[1],color[2]);
        for(const v of part.index)idx.push(off+v);
        for(const v of part.position)p.push(v);
        for(const v of part.normal)n.push(v);
    }
    const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(n,3));g.setAttribute('color',new THREE.Float32BufferAttribute(rgb,3));g.setIndex(idx);g.computeBoundingBox();return g;
}
export function streetProps(root:IndexedLandscape,plan:Plan,grid:SpatialGrid<Solid>,activeSignal?:XY,seatApproach?:XY[],activeStop?:PilotStopApproach) {
    const groups=new Map<string,{x:number;y:number;kind:Kind;matrices:THREE.Matrix4[]}>();
    const geometry=new Map<Kind,THREE.BufferGeometry>();
    const counts:{osm:Record<string,number>;rule:Record<string,number>}={osm:{},rule:{}};
    const lampIndex=new SpatialGrid<XY>(48), furniture=new SpatialGrid<XY>(16);
    const shelters=new SpatialGrid<XY>(32);
    const excluded=plan.zones.filter(z=>['school','kindergarten'].includes(z.kind));
    const avoid=new SpatialGrid<typeof excluded[number]>(80);
    for(const z of excluded)avoid.add(z,extent(z.rings));
    function shape(kind:Kind) {
        let mesh=geometry.get(kind);
        if(!mesh){const [pack,name]=assets[kind];geometry.set(kind,mesh=propGeometry(pack,name));}
        return mesh;
    }
    function put(kind:Kind,x:number,y:number,angle:number,source:'osm'|'rule'){
        if(Math.abs(x)<7&&y>-6&&y<47 || avoid.nearby(x,y,0,z=>inside(z.rings,x,y)))return;
        if(grid.nearby(x,y,.25,s=>s.bottom<2 && inside(s.rings,x,y)))return;
        const lamp=kind==='lamp'||kind==='double';
        const index=lamp?lampIndex:kind==='stop'?shelters:furniture;
        const r=lamp?(source==='rule'?23:1):kind==='stop'?13:source==='rule'?2:.22;
        if(index.nearby(x,y,r,p=>Math.hypot(p[0]-x,p[1]-y)<r))return;
        index.add([x,y],[x,y,x,y]);
        const cx=(Math.floor(x/TILE)+.5)*TILE,cy=(Math.floor(y/TILE)+.5)*TILE;
        const key=cx+','+cy+','+kind;
        let b=groups.get(key);if(!b)groups.set(key,b={x:cx,y:cy,kind,matrices:[]});
        b.matrices.push(new THREE.Matrix4().makeRotationZ(angle).setPosition(x-cx,y-cy,0));
        counts[source][kind]=(counts[source][kind]??0)+1;
        const mesh=shape(kind);
        if(lamp||kind==='signal'||kind==='bollard'){
            const r=kind==='bollard'?.095:.14;
            const ring:XY[]=Array.from({length:8},(_,i)=>[x+r*Math.cos(i*Math.PI/4),y+r*Math.sin(i*Math.PI/4)]);
            ring.push(ring[0]);grid.add({rings:[ring],bottom:0,top:mesh.boundingBox!.max.z},[x-r,y-r,x+r,y+r]);
        }
    }
    const lanes=plan.roads.filter(r=>!r.path&&!r.layer&&!r.bridge&&r.lines.length);
    const roadIndex=new SpatialGrid<typeof lanes[number]>(64);
    for(const r of lanes)roadIndex.add(r,extent(r.lines));
    function nearest(x:number,y:number){
        let min=Infinity,angle=0,foot:XY=[x,y],width=0;
        roadIndex.nearby(x,y,16,r=>{for(const l of r.lines)for(let i=1;i<l.length;i++){
            const a=l[i-1],b=l[i],dx=b[0]-a[0],dy=b[1]-a[1],f=Math.min(1,Math.max(0,((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy||1)));
            const q:XY=[a[0]+f*dx,a[1]+f*dy],d=Math.hypot(q[0]-x,q[1]-y);
            if(d<min){min=d;angle=Math.atan2(dy,dx);foot=q;width=r.width;}
        }return false});return {angle,foot,width,min};
    }
    for(const s of plan.streetItems??[]){
        if(s.kind==='signal' && activeSignal && Math.hypot(s.point[0]-activeSignal[0],s.point[1]-activeSignal[1])<.2)continue;
        const [x,y]=s.point,n=nearest(x,y);
        if(s.kind==='bench' && seatApproach?.length===2 && Math.hypot(x-seatApproach[1][0],y-seatApproach[1][1])<.1){
            put('bench',x,y,Math.atan2(seatApproach[0][1]-y,seatApproach[0][0]-x)+Math.PI/2,'osm');
            continue;
        }
        if(s.kind==='stop' && activeStop && Math.hypot(x-activeStop.anchor[0],y-activeStop.anchor[1])<.1){
            const position=shelterAt(activeStop,n.foot,shape('stop').boundingBox!,plan,grid);
            put('stop',position.x,position.y,position.angle,'osm');
            continue;
        }
        // Signal nodes and bus-stop nodes can mark the road centre instead of the fixture.
        if((s.kind==='signal'||s.kind==='stop') && n.min<n.width/2){
            const side=n.width/2+(s.kind==='stop'?2:.6);
            put(s.kind,n.foot[0]-side*Math.sin(n.angle),n.foot[1]+side*Math.cos(n.angle),n.angle,'osm');
        }else put(s.kind,x,y,n.angle,'osm');
    }
    for(const r of lanes.filter(r=>['primary','secondary','tertiary','residential','living_street','service'].includes(r.kind))){
        const major=r.kind==='primary'||r.kind==='secondary';
        for(const line of r.lines){
            let offset=8+Number(r.id.slice(1))%21;
            for(let i=1;i<line.length;i++){
                const a=line[i-1],b=line[i],dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);if(!len)continue;
                for(;offset<len;offset+=30){
                    for(const side of major?[-1,1]:[1]){
                        const w=(r.width/2+.9)*side,x=a[0]+dx*offset/len-dy*w/len,y=a[1]+dy*offset/len+dx*w/len;
                        if(!roadIndex.nearby(x,y,12,o=>o!==r&&distanceSquared(o.lines,x,y)<(o.width/2+.3)**2))put(major?'double':'lamp',x,y,Math.atan2(dy,dx),'rule');
                    }
                }offset-=len;
            }
        }
    }
    const junctions=new Map<string,{p:XY,names:Set<number>,angle:number,width:number}>();
    for(const r of lanes.filter(r=>['primary','secondary','tertiary'].includes(r.kind)&&r.street!=null)){
        for(const line of r.lines)for(let i=0;i<line.length;i++){const p=line[i],q=line[i+1]??line[i-1];if(!q)continue;
            const key=p.join(',');let j=junctions.get(key);
            if(!j)junctions.set(key,j={p,names:new Set(),angle:Math.atan2(q[1]-p[1],q[0]-p[0]),width:r.width});
            j.names.add(r.street!);
        }
    }
    const signalPoints=(plan.streetItems??[]).filter(s=>s.kind==='signal').map(s=>s.point);
    for(const j of junctions.values())if(j.names.size>=2 && !signalPoints.some(p=>Math.hypot(p[0]-j.p[0],p[1]-j.p[1])<35)){
        const w=j.width/2+1.2,x=j.p[0]-w*Math.sin(j.angle)+5*Math.cos(j.angle),y=j.p[1]+w*Math.cos(j.angle)+5*Math.sin(j.angle);
        if(!roadIndex.nearby(x,y,12,o=>distanceSquared(o.lines,x,y)<(o.width/2)**2)){put('signal',x,y,j.angle,'rule');signalPoints.push(j.p);}
    }
    for(const h of plan.buildings.filter(h=>h.kind==='apartments'&&h.entrances)){
        const edges=h.rings[0].slice(1).map((p,i)=>({p,a:h.rings[0][i]})).sort((u,v)=>Math.hypot(v.p[0]-v.a[0],v.p[1]-v.a[1])-Math.hypot(u.p[0]-u.a[0],u.p[1]-u.a[1]));
        const e=edges[0];if(!e)continue;
        const ang=Math.atan2(e.p[1]-e.a[1],e.p[0]-e.a[0]),x=(e.a[0]+e.p[0])/2+2.8*Math.sin(ang),y=(e.a[1]+e.p[1])/2-2.8*Math.cos(ang);
        if(!roadIndex.nearby(x,y,10,o=>distanceSquared(o.lines,x,y)<(o.width/2+1)**2)){
            put('bench',x,y,ang,'rule');put('bin',x+2.7*Math.cos(ang),y+2.7*Math.sin(ang),ang,'rule');
        }
    }
    for(const z of plan.zones.filter(z=>z.kind==='playground'||z.kind==='recreation_ground')){
        const p=z.rings[0][0],q=z.rings[0][1];if(!q)continue;
        const angle=Math.atan2(q[1]-p[1],q[0]-p[0]);
        put('bench',p[0],p[1],angle,'rule');put('bin',p[0]+2.5*Math.cos(angle),p[1]+2.5*Math.sin(angle),angle,'rule');
    }
    const material=new THREE.MeshLambertMaterial({vertexColors:true});
    for(const b of groups.values()){
        const mesh=new THREE.InstancedMesh(geometry.get(b.kind)!,material,b.matrices.length);
        mesh.userData.streetKind=b.kind;
        b.matrices.forEach((m,i)=>mesh.setMatrixAt(i,m));mesh.computeBoundingSphere();
        const near=new THREE.Group();near.add(mesh);const reach=TILE/2+9;
        root.addLevels(near,new THREE.Group(),[b.x-reach,b.y-reach,b.x+reach,b.y+reach],b.x,b.y,['bench','bin','bike','bollard'].includes(b.kind)?170:385);
    }
    return counts;
}
