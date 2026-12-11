import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { createPilotLandscape, defaultPilotSeed } from '../public/modules/environment/kudrovo/behavior-runtime.js';
import { distanceSquared, extent, inside, solidMaps, SpatialGrid, type Solid } from '../public/modules/environment/kudrovo/spatial.js';
import type { Plan } from '../public/modules/environment/kudrovo/plan.js';
import type { WorldSolid } from '../public/modules/world/runtime.js';

test('residents and dogs stay clear of built street furniture, trees and façades on the real flight map',()=>{
    const plan: Plan=JSON.parse(readFileSync(new URL('../public/assets/maps/kudrovo/kudrovo-plan.json',import.meta.url),'utf8'));
    const documentDescriptor=Object.getOwnPropertyDescriptor(globalThis,'document');
    Object.defineProperty(globalThis,'document',{configurable:true,value:{
        createElement:()=>({getContext:()=>null}),createElementNS:()=>new EventTarget(),
    }});
    try{
        const {landscape,site,pilot}=createPilotLandscape(plan,defaultPilotSeed);
        const solids=new Set<Solid>(), nearby=new SpatialGrid<Solid>(4);
        solidMaps.get(landscape)!.nearby(...site.center,82,s=>{
            if(s.bottom<1.82 && s.top>.12)solids.add(s);
            return false;
        });
        for(const s of solids)nearby.add(s,extent(s.rings));
        expect(solids.size).toBeGreaterThan(25);
        landscape.updateStreetWalkers!(0,new THREE.Vector3(...site.center,3));
        const bodies: WorldSolid[]=[];
        landscape.streetSolidsNear!(0,...site.center,90,bodies);
        expect(bodies.filter(b=>b.round)).toHaveLength(30);
        expect(bodies.filter(b=>!b.round && b.z1-b.z0<.5)).toHaveLength(2);
        const check=(x:number,y:number,r:number)=>{
            const hit=nearby.nearby(x,y,r,s=>inside(s.rings,x,y)||distanceSquared(s.rings,x,y)<r*r);
            if(hit)throw new Error('Пересечение городского объекта в '+[x,y].join(', ')+' на '+pilot.frame.time+' с');
        };
        for(let i=0;i<3000;i++){
            landscape.stepStreetActors!(pilot.frame.time,.2,[]);
            for(const p of pilot.frame.people){check(p.x,p.y,p.radius);if(p.dog)check(p.dog.x,p.dog.y,.17);}
        }
        expect(pilot.frame.time).toBe(600);
        expect(pilot.frame.metrics.crossingsCompleted).toBeGreaterThan(10);
    }finally{
        if(documentDescriptor)Object.defineProperty(globalThis,'document',documentDescriptor);
        else Reflect.deleteProperty(globalThis,'document');
    }
},30000);
