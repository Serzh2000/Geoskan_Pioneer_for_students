import * as THREE from 'three';
import { gzipSync } from 'node:zlib';
import { jest } from '@jest/globals';
import { attachRegionalMap, decodeCityTile, tileNeighborhood } from '../public/modules/environment/petersburg-stream.js';
import { createPetersburgTile, type CityTile } from '../public/modules/environment/petersburg-tile.js';
import { IndexedLandscape } from '../public/modules/environment/kudrovo/tiles.js';
import { nearbyWalkSlots } from '../public/modules/environment/kudrovo/street-population.js';
import { mapCollision, solidMaps, type Rings } from '../public/modules/environment/kudrovo/spatial.js';

const square=(x:number,y:number,w:number):Rings=>[[[x,y],[x+w,y],[x+w,y+w],[x,y+w],[x,y]]];
const data:CityTile={
    buildings:[{id:'w802',kind:'apartments',levels:4,height:12,rings:[square(20001,3000,48)[0],square(20013,3012,12)[0].reverse()]}],
    roads:[],zones:[],water:[],land:[square(20000,3000,1000)]
};

test('remote camera and aircraft each keep their own tile and neighbours, including across zero',()=>{
    const cells=new Set(['-2_0','-1_0','0_0','1_0','19_3','20_3','21_3','30_0']);
    const near=tileNeighborhood([[-.1,4],[20100,3300]],1000,cells);
    expect([...near].slice(0,2)).toEqual(['-1_0','20_3']);
    expect([...near].sort()).toEqual(['-2_0','-1_0','0_0','19_3','20_3','21_3'].sort());
});

test('accepts compressed tiles with either static host encoding and rejects incomplete responses',async()=>{
    const json=JSON.stringify(data);
    expect(await decodeCityTile(new Response(gzipSync(json)))).toEqual(data);
    expect(await decodeCityTile(new Response(json))).toEqual(data);
    await expect(decodeCityTile(new Response('{}'))).rejects.toThrow();
    await expect(decodeCityTile(new Response(null,{status:404}))).rejects.toThrow();
});

test('a streamed remote apartment has roof, solid walls and an open courtyard after moving the map',()=>{
    const material=new THREE.MeshLambertMaterial();
    const tile=createPetersburgTile(data,[20000,3000,21000,4000],material,material,new Set(),[-500,-500,500,500]);
    const city=new IndexedLandscape();
    city.position.set(5,-8,3);
    city.rotation.z=.4;
    city.streamedSections.add(tile);
    city.add(tile);
    city.updateMatrixWorld(true);
    const grid=solidMaps.get(tile)!;
    function sample(x:number,y:number) {
        const point=city.localToWorld(new THREE.Vector3(x,y,7));
        const caster=new THREE.Raycaster(new THREE.Vector3(point.x,point.y,42),new THREE.Vector3(0,0,-1));
        const hits=caster.intersectObject(city,true);
        return {solid:mapCollision(tile,grid,[point],.1,null),height:hits[0]?.point.z};
    }
    expect(sample(20008,3005)).toEqual({solid:true,height:15});
    expect(sample(20017,3018)).toEqual({solid:false,height:3});
    city.streamedSections.delete(tile);
    tile.removeFromParent();
    expect(sample(20008,3005).height).toBeUndefined();
});

test('a flying aircraft loads collision geometry with no rendered frame and a late tile cannot attach after a jump',async()=>{
    const waiting=new Map<string,{resolve:(v:Response)=>void;signal:AbortSignal}>();
    const fetchTile=jest.spyOn(globalThis,'fetch').mockImplementation((url,opts)=>
        new Promise(resolve=>waiting.set(String(url),{resolve,signal:opts!.signal!})));
    const city=new IndexedLandscape();
    city.userData.worldBounds=[-20,-20,20,20];
    const slots=nearbyWalkSlots([],[]);
    city.addStreetPavements=slots.addPavements;
    const residents=()=>{
        const ids:number[]=[];
        slots(20200,3220,100,({seed})=>ids.push(seed));
        return ids;
    };
    attachRegionalMap(city,{version:1,tileSize:1000,bounds:[0,0,50000,5000],tiles:[[0,0],[20,3]],districts:[]},'',id=>id,new Set());
    const step=(x:number,y:number)=>city.stepStreetActors!(0,.02,[{x,y,z:8}]);
    const tick=()=>new Promise(resolve=>setTimeout(resolve,25));
    try {
        step(0,0);
        await tick();
        step(20010,3001);
        expect(waiting.get('0_0')?.signal.aborted).toBe(true);
        waiting.get('0_0')!.resolve(new Response(JSON.stringify(data)));
        const roads=Array.from({length:8},(_,i)=>({id:'w'+i,kind:'footway',path:true,width:2,
            lines:[[[20150,3200+i*5],[20250,3200+i*5]]]}));
        waiting.get('20_3')!.resolve(new Response(JSON.stringify({...data,roads})));
        await tick();
        step(20010,3001);
        expect([...city.streamedSections].map(section=>section.name)).toEqual(['Санкт-Петербург · 20_3']);
        const [tile]=city.streamedSections;
        expect(tile.userData.pavementCount).toBeUndefined();
        expect(residents().length).toBeGreaterThan(0);
        expect(tile.userData.pavementCount).toBeGreaterThan(0);
        await tick();
        step(0,0);
        expect(city.streamedSections.size).toBe(0);
        expect(residents()).toEqual([]);
        (city.overviewGround as THREE.Mesh).geometry.dispose();
        expect(waiting.get('0_0')?.signal.aborted).toBe(true);
    } finally {fetchTile.mockRestore();}
});
