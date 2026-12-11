import * as THREE from 'three';
import { cityTint } from './season.js';
import { treeGeometry, treeMaterial, type Species } from './foliage.js';
import type {IndexedLandscape} from './tiles.js';
import {distanceSquared,extent,inside,SpatialGrid,TILE,type Solid,type XY,type Rings} from './spatial.js';
import type {Plan} from './plan.js';

type Source='mapped'|'row'|'avenue'|'park'|'forest'|'lawn';
type Tree={x:number;y:number;scale:number;angle:number;species:Species};
function noise(x:number,y:number,salt:number){
    let n=Math.imul(x,1597334677)^Math.imul(y,3812015801)^salt;
    n=Math.imul(n^(n>>>16),2246822507);return ((n^(n>>>13))>>>0)/4294967296;
}

export function addTrees(root:IndexedLandscape,plan:Pick<Plan,'roads'|'streets'|'water'|'zones'|'trees'|'treeRows'>,grid:SpatialGrid<Solid>){
    const byTile=new Map<string,{x:number;y:number;trees:Tree[]}>();
    const centres=new SpatialGrid<XY>(12), excludes=new SpatialGrid<Rings>(64);
    const roads=new SpatialGrid<Plan['roads'][number]>(48);
    const counts={mapped:0,row:0,avenue:0,park:0,forest:0,lawn:0};
    for(const r of plan.roads){const [a,b,c,d]=extent(r.lines),w=r.width/2;roads.add(r,[a-w,b-w,c+w,d+w]);}
    for(const a of [...plan.water,...plan.zones.filter(z=>['pitch','playground','parking','school','kindergarten'].includes(z.kind))]){
        if(a.rings?.length)excludes.add(a.rings,extent(a.rings));
    }
    function place(x:number,y:number,source:Source,salt:number){
        const u=noise(Math.round(x*3),Math.round(y*3),salt);
        if(source!=='mapped'){
            if(Math.abs(x)<8&&y>-8&&y<47)return;
            if(centres.nearby(x,y,4,p=>Math.hypot(p[0]-x,p[1]-y)<4) || excludes.nearby(x,y,0,r=>inside(r,x,y)))return;
            if(roads.nearby(x,y,3,r=>distanceSquared(r.lines,x,y)<(r.width/2+1.35)**2))return;
            if(grid.nearby(x,y,2,s=>s.bottom<4&&(inside(s.rings,x,y)||distanceSquared(s.rings,x,y)<4)))return;
        }
        const young=source==='avenue'||source==='lawn';
        const species:Species=source==='forest'?(u>.55?'Spruce':u>.15?'Pine':'Birch'):u>.51?'Maple':'Birch';
        const scale=young?1.65+.92*u:2.35+2.15*u;
        const ox=(Math.floor(x/TILE)+.5)*TILE,oy=(Math.floor(y/TILE)+.5)*TILE,key=ox+','+oy;
        let tile=byTile.get(key);if(!tile)byTile.set(key,tile={x:ox,y:oy,trees:[]});
        tile.trees.push({x,y,scale,angle:u*Math.PI*2,species});counts[source]++;centres.add([x,y],[x,y,x,y]);
    }
    for(const [x,y] of plan.trees)place(x,y,'mapped',1);
    function row(line:XY[],source:'row'|'avenue',offset:number,seed:number){
        let distance=2+seed%5;
        for(let i=1;i<line.length;i++){const a=line[i-1],q=line[i],dx=q[0]-a[0],dy=q[1]-a[1],len=Math.hypot(dx,dy);
            if(!len)continue;
            for(;distance<len;distance+=8.5)place(a[0]+(dx*distance-dy*offset)/len,a[1]+(dy*distance+dx*offset)/len,source,seed);
            distance-=len;
        }
    }
    for(const l of plan.treeRows??[])row(l,'row',0,42);
    const planted=new Set(['Европейский проспект','Пражская улица','Венская улица']);
    for(const r of plan.roads)if(r.street!=null && planted.has(plan.streets[r.street]) && !r.bridge && !r.layer){
        for(const l of r.lines)row(l,'avenue',r.width/2+3.1,Number(r.id.slice(1)));
    }
    for(const z of plan.zones){
        const forest=z.kind==='forest'||z.kind==='wood',park=z.kind==='park';
        if(!forest&&!park&&z.kind!=='grass')continue;
        const [a,b,c,d]=extent(z.rings),seed=Number(z.id.slice(1)),spacing=forest?8:park?11:25;
        let num=0;
        for(let i=Math.floor(a/spacing);i<=Math.floor(c/spacing);i++)for(let j=Math.floor(b/spacing);j<=Math.floor(d/spacing);j++){
            if(!forest&&!park&&num>=3)break;
            const x=(i+.1+.8*noise(i,j,seed))*spacing,y=(j+.1+.8*noise(i,j,seed+13))*spacing;
            const clearing=.5+.25*Math.sin(x*.061+y*.019)+.25*Math.cos(y*.074-x*.016);
            if(noise(i,j,seed+5)>(forest?.53+.43*clearing:park?.14+.68*clearing:.30) || !inside(z.rings,x,y))continue;
            if(forest && distanceSquared(z.rings,x,y)<7 && noise(i,j,seed+9)>.4)continue;
            const src=forest?'forest':park?'park':'lawn';const before=counts[src];
            place(x,y,src,seed);num+=counts[src]-before;
        }
    }
    const geo=new Map<Species,THREE.BufferGeometry>(),mat=treeMaterial();
    // A single low-poly crown batch per tile replaces leaf and bark geometries at a distance.
    const crown=new THREE.BufferGeometry(),verts:number[]=[],faces:number[]=[];
    for(const rot of [0,Math.PI/2]){
        const base=verts.length/3;for(const [x,z] of [[0,-.92],[-1,-.22],[-.74,.58],[0,1],[.74,.58],[1,-.22]])verts.push(x*Math.cos(rot),x*Math.sin(rot),z);
        for(let i=1;i<5;i++)faces.push(base,base+i,base+i+1);
    }
    crown.setAttribute('position',new THREE.Float32BufferAttribute(verts,3));crown.setIndex(faces);crown.computeBoundingSphere();
    const farMat=new THREE.MeshBasicMaterial({side:THREE.DoubleSide});
    farMat.onBeforeCompile = shader => {
        shader.uniforms.leafTint = cityTint('crown');
        shader.uniforms.needleTint = cityTint('conifer');
        shader.fragmentShader = 'uniform vec4 leafTint, needleTint;\n' + shader.fragmentShader.replace('#include <color_fragment>',
            `#include <color_fragment>
            vec4 crownTint = diffuseColor.r - diffuseColor.b > .04 ? leafTint : needleTint;
            diffuseColor.rgb = mix(diffuseColor.rgb, crownTint.rgb, .83 * crownTint.a);`);
    };
    const colors={Birch:'#879e68',Maple:'#728b54',Pine:'#687f67',Spruce:'#576f62'};
    const matrix=new THREE.Matrix4(),size=new THREE.Vector3(),color=new THREE.Color();
    for(const tile of byTile.values()){
        const near=new THREE.Group(),far=new THREE.Group(),crowns=new THREE.InstancedMesh(crown,farMat,tile.trees.length);
        tile.trees.forEach((t,i)=>{matrix.makeRotationZ(t.angle).scale(size.set(.68*t.scale,.68*t.scale,.72*t.scale)).setPosition(t.x-tile.x,t.y-tile.y,1.45*t.scale);crowns.setMatrixAt(i,matrix);crowns.setColorAt(i,color.set(colors[t.species]));});
        crowns.computeBoundingSphere();far.add(crowns);
        for(const species of Object.keys(colors) as Species[]){
            const trees=tile.trees.filter(t=>t.species===species);if(!trees.length)continue;
            let g=geo.get(species);if(!g){g=treeGeometry(species);geo.set(species,g);}
            const mesh=new THREE.InstancedMesh(g,mat,trees.length);
            trees.forEach((t,i)=>{
                matrix.makeRotationZ(t.angle).scale(size.setScalar(t.scale)).setPosition(t.x-tile.x,t.y-tile.y,0);mesh.setMatrixAt(i,matrix);
                const radius=.11*t.scale,top=g!.boundingBox!.max.z*t.scale;
                function volume(r:number,bottom:number,up:number){
                    const ring:XY[]=Array.from({length:8},(_,k)=>[t.x+r*Math.cos(k*Math.PI/4),t.y+r*Math.sin(k*Math.PI/4)]);ring.push(ring[0]);
                    grid.add({rings:[ring],bottom,top:up},[t.x-r,t.y-r,t.x+r,t.y+r]);
                }
                volume(radius,0,top*.46);volume(Math.max(g!.boundingBox!.max.x,g!.boundingBox!.max.y)*t.scale,top*.46,top);
            });
            mesh.computeBoundingSphere();mesh.castShadow=true;near.add(mesh);
        }
        const r=TILE/2+6;root.addLevels(near,far,[tile.x-r,tile.y-r,tile.x+r,tile.y+r],tile.x,tile.y,310);
    }
    return counts;
}
