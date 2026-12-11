import * as THREE from 'three';
import { facadeMaterial } from './kudrovo/facade-atlas.js';
import { IndexedLandscape } from './kudrovo/tiles.js';
import { pedestrianNetwork } from './kudrovo/footpaths.js';
import { solidMaps, type Bounds, type XY } from './kudrovo/spatial.js';
import { createPetersburgTile, regionalGroundMaterial, regionalStyles, type CityTile } from './petersburg-tile.js';

export interface RegionIndex {
    version:number;
    tileSize:number;
    bounds:Bounds;
    tiles:XY[];
    districts:{id:string;name:string;point:XY}[];
}
export function tileNeighborhood(points:readonly XY[],size:number,available:ReadonlySet<string>) {
    const targets=new Set<string>();
    // Start under each aircraft/camera first, then fetch the neighbours which provide time to cross a seam.
    for(let ring=0;ring<=1;ring++) for (const [ix,iy] of points)
        for (let dx=-ring;dx<=ring;dx++) for (let dy=-ring;dy<=ring;dy++) {
            if(Math.max(Math.abs(dx),Math.abs(dy))!==ring) continue;
            const key=(Math.floor(ix/size)+dx)+'_'+(Math.floor(iy/size)+dy);
            if(available.has(key)) targets.add(key);
        }
    return targets;
}
export async function decodeCityTile(response:Response):Promise<CityTile> {
    if (!response.ok) throw Error('Не удалось загрузить участок Петербурга');
    const data=new Uint8Array(await response.arrayBuffer());
    // Some static hosts also send Content-Encoding: gzip, which fetch transparently decodes.
    const json=data[0]===0x1f && data[1]===0x8b ?
        new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))) : new Response(data);
    const tile=await json.json();
    if (!['buildings','roads','zones','water'].every(key=>Array.isArray(tile[key]))) throw Error('Некорректный участок Петербурга');
    return tile;
}

type LocalPoint={x:number;y:number;z:number};
/** The overview is always available. Detailed tiles follow the current view and independently moving aircraft. */
export function attachRegionalMap(root:IndexedLandscape,index:RegionIndex,overviewUrl:string,
    urlForTile:(key:string)=>string,centralIds:Set<string>) {
    const central=root.userData.worldBounds as Bounds;
    root.userData.worldBounds=index.bounds;
    root.userData.collidableRadius=Math.max(...index.bounds.map(Math.abs))*1.5;
    root.userData.districtViews=[{name:'Дворцовая площадь',point:[0,0]},...index.districts.map(({name,point})=>({name,point}))];
    root.userData.tileCount=index.tiles.length;
    const tileIds=new Map(index.tiles.map(([x,y],i)=>[x+'_'+y,i]));
    const available=new Set(tileIds.keys());
    const facade=facadeMaterial(regionalStyles,true), ground=regionalGroundMaterial(central);
    const sections=new Map<string,IndexedLandscape>(), pending=new Map<string,AbortController>();
    const retry=new Map<string,number>();
    let wanted=new Set<string>(), signature='', inactive=false, drones:readonly LocalPoint[]=[];
    let eye:XY|null=null,lastPoll=-Infinity;
    const [x0,y0,x1,y1]=index.bounds, size=index.tileSize;
    const material=new THREE.MeshBasicMaterial({color:0xffffff});
    const overview=new THREE.Mesh(new THREE.PlaneGeometry(x1-x0,y1-y0),material);
    overview.name='Санкт-Петербург · обзор города';
    overview.position.set((x0+x1)/2,(y0+y1)/2,-.08);
    overview.frustumCulled=false;
    root.add(overview);
    root.overviewGround=overview;
    function discard(tile:IndexedLandscape) {
        tile.removeFromParent();
        root.streamedSections.delete(tile);
        const own=new Set<THREE.Material>();
        tile.traverse(o=>{
            if (!(o instanceof THREE.Mesh)) return;
            if (o instanceof THREE.InstancedMesh) o.dispose();
            o.geometry.dispose();
            for(const m of Array.isArray(o.material)?o.material:[o.material]) if(m!==facade && m!==ground) own.add(m);
        });
        for(const m of own) m.dispose();
    }
    const ready=new Map<string,CityTile>();
    function request(key:string) {
        const controller=new AbortController();
        pending.set(key,controller);
        fetch(urlForTile(key),{signal:controller.signal}).then(decodeCityTile).then(data=>{
            if (!inactive && !controller.signal.aborted && wanted.has(key)) ready.set(key,data);
        }).catch(()=>{
            if (!controller.signal.aborted) retry.set(key,performance.now()+5000);
        }).finally(()=>{if (pending.get(key)===controller) pending.delete(key);});
    }
    const local=new THREE.Vector3();
    let previousFrame=-1, lastStatus='';
    function update() {
        const now=performance.now();
        if(inactive||now-lastPoll<16) return;
        lastPoll=now;
        const points:XY[]=drones.map(p=>[p.x,p.y]);
        if (eye) points.unshift(eye);
        const key=points.map(([x,y])=>Math.floor(x/size)+','+Math.floor(y/size)).join('/');
        if(key!==signature) {
            signature=key;
            wanted=tileNeighborhood(points,size,available);
            for(const [id,controller] of pending) if (!wanted.has(id)) controller.abort();
            for(const id of ready.keys()) if(!wanted.has(id)) ready.delete(id);
            for(const [id,tile] of sections) if(!wanted.has(id)) {discard(tile); sections.delete(id);}
        }
        const next=ready.entries().next().value;
        if (next) {
            const [id,data]=next;
            ready.delete(id);
            const [x,y]=id.split('_').map(Number);
            const bounds:Bounds=[x*size,y*size,(x+1)*size,(y+1)*size];
            const tile=createPetersburgTile(data,bounds,facade,ground,centralIds,central);
            const solids=solidMaps.get(tile);
            if(solids && root.addStreetPavements && data.roads.some(road=>road.path)) {
                const release=root.addStreetPavements(tileIds.get(id)!,bounds,()=>{
                    const paths=pedestrianNetwork(data,solids,central).pavements;
                    tile.userData.pavementCount=paths.length;
                    return paths;
                });
                tile.addEventListener('removed',release);
            }
            tile.name='Санкт-Петербург · '+id;
            sections.set(id,tile); root.streamedSections.add(tile); root.add(tile);
            tile.updateWorldMatrix(true,true);
        }
        for(const id of wanted) {
            if (pending.size+ready.size>=3) break;
            if(!sections.has(id)&&!pending.has(id)&&!ready.has(id)&&(retry.get(id)??0)<=now) request(id);
        }
        root.userData.loadedTiles=sections.size;
        const outstanding=wanted.size-sections.size;
        const status=outstanding ? [...wanted].some(id=>retry.has(id)&&!sections.has(id)) ?
            'Повторяем загрузку участков карты…' : 'Загружаем улицы и здания…' : '';
        if(status!==lastStatus) {
            lastStatus=status;
            const field=typeof document!=='undefined' && document.getElementById?.('petersburg-tile-status');
            if(field) field.textContent=status;
        }
    }
    overview.onBeforeRender=(renderer,_scene,camera)=>{
        if (!(camera instanceof THREE.PerspectiveCamera)||camera.parent||previousFrame===renderer.info.render.frame) return;
        previousFrame=renderer.info.render.frame;
        root.worldToLocal(camera.getWorldPosition(local));
        eye=local.z<2400 ? [local.x,local.y] : null;
        update();
    };
    const step=root.stepStreetActors;
    root.stepStreetActors=(t,dt,positions)=>{drones=positions;step?.(t,dt,positions);update();};
    if (typeof Image!=='undefined') {
        const texture=new THREE.TextureLoader().load(overviewUrl);
        texture.colorSpace=THREE.SRGBColorSpace;
        texture.anisotropy=4;
        material.map=texture;
        material.alphaTest=.1;
    }
    overview.geometry.addEventListener('dispose',()=>{
        inactive=true;
        for(const controller of pending.values()) controller.abort();
        ready.clear(); retry.clear();
        facade.dispose(); facade.map?.dispose(); ground.dispose();
    });
}
