import * as THREE from 'three';
import type {Plan} from './plan.js';
import {extent,inside,type Bounds} from './spatial.js';
import {softenTiles} from './pavement.js';
import {Batches,roof,vertex} from './shells.js';

export function addHorizon(root:THREE.Group,horizon:Plan['horizon'],bounds:Bounds) {
    const [a,b,c,d]=bounds,cx=(a+c)/2,cy=(b+d)/2;
    const ground=new THREE.Mesh(new THREE.PlaneGeometry(c-a+11000,d-b+11000),new THREE.MeshLambertMaterial({color:'#acb49b'}));
    softenTiles(ground.material);
    ground.name='Кудрово · дальняя земля';ground.position.set(cx,cy,-1.35);root.add(ground);
    let calls=1;
    if(horizon){
        const batch=new Batches(),g=batch.at(0,0);
        const colors={building:new THREE.Color('#afaeaa'),wood:new THREE.Color('#7c9077'),field:new THREE.Color('#afb391')};
        const asphalt=new THREE.Color('#707676');
        for(const item of horizon.polygons){
            const z=item.height-.55,col=colors[item.kind],side=col.clone().multiplyScalar(.85);
            roof(g,item.rings,z,col);
            if(item.kind==='wood'){
                const [x0,y0,x1,y1]=extent(item.rings);
                for(let ix=Math.floor(x0/18);ix<=Math.ceil(x1/18);ix++)for(let iy=Math.floor(y0/18);iy<=Math.ceil(y1/18);iy++){
                    const seed=Math.abs(Math.sin(ix*17.9+iy*53.1)),x=(ix+.72*seed)*18,y=(iy+.75*Math.cos(ix*12.1-iy*2.3))*18;
                    if(!inside(item.rings,x,y))continue;
                    const r=5+seed*3,shade=col.clone().multiplyScalar(.83+seed*.17);
                    const k=vertex(g,x-r,y,z,shade);vertex(g,x,y-r,z,shade);vertex(g,x+r,y,z,shade);vertex(g,x,y+r,z,shade);
                    vertex(g,x,y,z+3+seed*3,col);g.index.push(k,k+1,k+4,k+1,k+2,k+4,k+2,k+3,k+4,k+3,k,k+4);
                }
            }
            if(item.height)for(const ring of item.rings)for(let i=1;i<ring.length;i++){
                const p=ring[i-1],q=ring[i],k=vertex(g,...p,-1,side);
                vertex(g,...q,-1,side);vertex(g,...q,z,side);vertex(g,...p,z,side);g.index.push(k,k+1,k+2,k,k+2,k+3);
            }
        }
        for(const r of horizon.roads)for(let i=1;i<r.line.length;i++){
            const [x,y]=r.line[i-1],[u,v]=r.line[i],len=Math.hypot(u-x,v-y);if(!len)continue;
            const nx=-(v-y)*r.width/(2*len),ny=(u-x)*r.width/(2*len),k=vertex(g,x+nx,y+ny,-.25,asphalt);
            vertex(g,x-nx,y-ny,-.25,asphalt);vertex(g,u-nx,v-ny,-.25,asphalt);vertex(g,u+nx,v+ny,-.25,asphalt);g.index.push(k,k+1,k+2,k,k+2,k+3);
        }
        for(const {mesh} of batch.meshes(new THREE.MeshLambertMaterial({vertexColors:true,side:THREE.DoubleSide}))){
            mesh.name='Кудрово · пояс OSM';root.add(mesh);calls++;
        }
    }
    // Normalised panoramic silhouette follows only horizontal camera translation.
    const pos:number[]=[],rgb:number[]=[],indices:number[]=[];
    const bottom=new THREE.Color('#acb6b1'),top=new THREE.Color('#bbc4c2');
    const count=240;
    for(let i=0;i<count;i++){
        const angle=i/count*2*Math.PI,next=(i+1)/count*2*Math.PI,west=Math.cos(angle)<-.4;
        const variation=Math.abs(Math.sin(i*77.941)*Math.cos(i*.51));
        const h=west?.012+variation*.032:.007+variation*.009;
        const k=pos.length/3;
        for(const [r,z] of [[angle,-.12],[next,-.12],[next,h],[angle,h]])pos.push(Math.cos(r),Math.sin(r),z);
        rgb.push(...bottom.toArray(),...bottom.toArray(),...top.toArray(),...top.toArray());indices.push(k,k+1,k+2,k,k+2,k+3);
    }
    const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
    g.setAttribute('color',new THREE.Float32BufferAttribute(rgb,3));g.setIndex(indices);
    const ring=new THREE.Mesh(g,new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.DoubleSide,depthWrite:false,fog:false}));
    ring.name='Кудрово · панорама';ring.renderOrder=-50;ring.frustumCulled=false;
    const eye=new THREE.Vector3();
    ring.onBeforeRender=(_r,_s,camera)=>{
        camera.getWorldPosition(eye);root.worldToLocal(eye);ring.position.set(eye.x,eye.y,-1);
        ring.scale.setScalar(Math.min(4800,((camera as THREE.PerspectiveCamera).far??4000)*.85));ring.updateMatrixWorld(true);
    };
    root.add(ring);return calls+1;
}
