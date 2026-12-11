import * as THREE from 'three';
import { Batches, shells, vertex, type Batch, type Prism } from './kudrovo/shells.js';
import { extent, SpatialGrid, solidMaps, type Bounds, type Rings, type Solid, type XY } from './kudrovo/spatial.js';
import { IndexedLandscape } from './kudrovo/tiles.js';
import { addTrees } from './kudrovo/trees.js';
import type { FacadeStyle } from './kudrovo/facade-atlas.js';
import type { Building, Plan } from './kudrovo/plan.js';

export type CityTile = Pick<Plan,'buildings'|'roads'|'zones'|'water'> & {land?:Rings[];trees?:XY[]};

const palette = (id: string, family: string, wall: string, surface: string, bay: number): FacadeStyle => ({
    id, label: id, family, wall, surface, bay, secondary: wall, accent:'#ab8873', base:'#a59b90',
    roof:'#747979', frame:'#e2ded5', glass:'#647f8b', pattern:family==='home'?'loggias':'frames'
});
export const regionalStyles = [
    palette('apartment','home','#c2b5a6','panel',3.3), palette('brick-home','home','#bc9985','brick',3),
    palette('office','office','#a7b2b4','plaster',3.5), palette('workshop','industrial','#a4a5a1','panel',4.4),
    palette('classroom','education','#d2b898','brick',3.35), palette('house','residential','#c9b8a0','plaster',3.1)
];
function prism(building: Building): Prism {
    const bounds = extent(building.rings), [x0,y0,x1,y1] = bounds;
    let style = 5, floors = 1;
    if (['apartments','residential','dormitory'].includes(building.kind)) {
        style = parseInt(building.id.slice(1),10)%3===0 ? 1 : 0;
        floors = building.kind==='residential' ? 3 : 5;
    } else if (['school','kindergarten','college','university'].includes(building.kind)) { style=4; floors=3; }
    else if (['office','commercial','retail','hotel'].includes(building.kind)) { style=2; floors=2; }
    else if (['warehouse','industrial','garage','garages','hangar'].includes(building.kind)) style=3;
    const bottom=Math.max(0,building.minHeight ?? 0);
    const top=Math.max(bottom+.3,building.height ?? 3*(building.levels ?? floors));
    return {...building,bounds,x:(x0+x1)/2,y:(y0+y1)/2,area:(x1-x0)*(y1-y0),bottom,top,
        style:regionalStyles[style].id,source:building.height!=null?'height':building.levels!=null?'levels':'type'};
}

const colors = {
    base:new THREE.Color('#b1b29e'),
    road:new THREE.Color('#737778'),path:new THREE.Color('#c0b8a6'),water:new THREE.Color('#79a0ac'),
    park:new THREE.Color('#8ea377'),wood:new THREE.Color('#758e6d'),sand:new THREE.Color('#c5b394'),
    sports:new THREE.Color('#87a48e'), hard:new THREE.Color('#c2bdaf')
};
export function regionalGroundMaterial(central:Bounds) {
    const material = new THREE.MeshLambertMaterial({vertexColors:true,side:THREE.DoubleSide});
    // The authored central district owns its ground, including the banks under the Palace Bridge.
    material.onBeforeCompile = shader => {
        shader.uniforms.centralExtent={value:new THREE.Vector4(...central)};
        shader.vertexShader='varying vec2 regionalXY;\n'+shader.vertexShader.replace('#include <begin_vertex>',
            '#include <begin_vertex>\nregionalXY=uv;');
        shader.fragmentShader='uniform vec4 centralExtent; varying vec2 regionalXY;\n'+shader.fragmentShader.replace(
            '#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif(all(greaterThanEqual(regionalXY,centralExtent.xy))&&all(lessThanEqual(regionalXY,centralExtent.zw))) discard;');
    };
    return material;
}
function polygon(batch:Batch,rings:Rings,z:number,color:THREE.Color) {
    const loops=rings.map(ring=>ring.slice(0,-1).map(([x,y])=>new THREE.Vector2(x,y))).filter(loop=>loop.length>=3);
    if (!loops.length) return;
    const faces=THREE.ShapeUtils.triangulateShape(loops[0],loops.slice(1));
    const ids=loops.flat().map(({x,y})=>vertex(batch,x,y,z,color,x,y));
    for(const [a,b,c] of faces) batch.index.push(ids[a],ids[b],ids[c]);
}
function roadSegment(a:XY,b:XY,width:number):Rings {
    const dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);
    if (!len) return [];
    const nx=-dy*width/(2*len), ny=dx*width/(2*len);
    const start:XY=[a[0]-nx,a[1]-ny];
    return [[start,[b[0]-nx,b[1]-ny],[b[0]+nx,b[1]+ny],[a[0]+nx,a[1]+ny],start]];
}

export function createPetersburgTile(data:CityTile,bounds:Bounds,facade:THREE.Material,ground:THREE.Material,
    centralIds:ReadonlySet<string>,central:Bounds) {
    const root=new IndexedLandscape(), solids=new SpatialGrid<Solid>(90), terrain=new Batches(2048);
    solidMaps.set(root,solids);
    const batch=terrain.at((bounds[0]+bounds[2])/2,(bounds[1]+bounds[3])/2);
    for(const land of data.land??[]) polygon(batch,land,0,colors.base);
    const houses=data.buildings.filter(b=>!centralIds.has(b.id.split('-')[0])).map(prism);
    for (const house of houses) solids.add(house,house.bounds);
    shells(root,houses,facade,houses,regionalStyles,solids);
    const trees=(data.trees??[]).filter(([x,y])=>x<central[0]||x>central[2]||y<central[1]||y>central[3]);
    if(trees.length) addTrees(root,{trees,streets:[],zones:[],roads:[],water:[]},solids);
    for (const area of data.zones) {
        const color = ['forest','wood','scrub'].includes(area.kind) ? colors.wood :
            area.surface==='sand' ? colors.sand : area.kind==='pitch' ? colors.sports :
            area.kind==='pedestrian' ? colors.hard : colors.park;
        polygon(batch,area.rings,.006,color);
    }
    for (const water of data.water) if(water.rings) polygon(batch,water.rings,.009,colors.water);
    const roads=[...data.roads].sort((a,b)=>(a.layer??0)-(b.layer??0));
    for (const road of roads) {
        if ((road.layer??0)<0 || road.covered) continue;
        const bridge = road.bridge || (road.layer??0)>0;
        const top=bridge ? 4.5*Math.max(1,road.layer??1) : road.path ? .014 : .02;
        for (const line of road.lines) for (let i=1;i<line.length;i++) {
            const rings=roadSegment(line[i-1],line[i],road.width);
            if (!rings.length) continue;
            const color=road.path?colors.path:colors.road;
            const corners=rings[0];
            const k=vertex(batch,...corners[0],top,color,...corners[0]);
            for(let j=1;j<4;j++) vertex(batch,...corners[j],top,color,...corners[j]);
            batch.index.push(k,k+1,k+2,k,k+2,k+3);
            if (bridge) {
                const box=extent(rings);
                if (box[0]<central[0]||box[2]>central[2]||box[1]<central[1]||box[3]>central[3])
                    solids.add({rings,top,bottom:top-.45},box);
            }
        }
    }
    for (const {mesh,bounds:box} of terrain.meshes(ground)) {
        // Query the detailed district for surfaces in its authored rectangle as well as masking its colour.
        const original=mesh.raycast;
        const local=new THREE.Vector3();
        mesh.raycast=function(caster,hits) {
            const first=hits.length;
            original.call(this,caster,hits);
            for(let i=hits.length-1;i>=first;i--) {
                root.worldToLocal(local.copy(hits[i].point));
                if(local.x>=central[0]&&local.x<=central[2]&&local.y>=central[1]&&local.y<=central[3]) hits.splice(i,1);
            }
        };
        root.addSurface(mesh,box);
    }
    return root;
}
