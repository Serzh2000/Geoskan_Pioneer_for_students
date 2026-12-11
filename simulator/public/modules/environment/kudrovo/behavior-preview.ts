import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { createEmptyPilotLandscape, createPilotLandscape } from './behavior-runtime.js';
import type { Plan } from './plan.js';
import rules from './behavior-pilot.json';
import { inside, solidMaps } from './spatial.js';
import { nearestStation, prepareTrack, trackPoint } from './behavior-geometry.js';
import { getQualitySetting, initialTier, QUALITY_TIERS, tierOfSetting } from '../../scene/core/quality.js';

const labels = {dog:'Выгул собаки',parcel:'Курьер с посылкой',worker:'Уборка двора',family:'Семейная прогулка',
    conversation:'Беседа',run:'Пробежка',walk:'Прогулка',crossing:'Пешеходный переход',bus_stop:'Остановка',phone:'Телефон'};
const byId = <T extends HTMLElement>(id:string) => document.getElementById(id) as T;
const status = byId<HTMLOutputElement>('status');
async function start() {
    const query = new URLSearchParams(location.search), input = byId<HTMLInputElement>('seed');
    const n = Number(query.get('seed') ?? rules.seed);
    const seed = Number.isInteger(n) && n>=0 && n<=0xffffffff ? n : rules.seed;
    input.value = String(seed);
    const response = await fetch(new URL('../../../assets/maps/kudrovo/kudrovo-plan.json',import.meta.url));
    if (!response.ok) throw new Error('Не удалось открыть план Кудрово');
    const source: Plan = await response.json(), empty = query.has('empty');
    const {landscape,site,pilot,actors} = empty ? createEmptyPilotLandscape(source) : createPilotLandscape(source,seed);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xc5d4dc);
    scene.fog = new THREE.Fog(0xc5d4dc,110,295);
    const renderer = new THREE.WebGLRenderer({antialias:true,powerPreference:'high-performance'});
    const gl = renderer.getContext(), gpuInfo = gl.getExtension('WEBGL_debug_renderer_info');
    const gpuName = String(gl.getParameter(gpuInfo ? gpuInfo.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    byId('viewport').append(renderer.domElement);
    scene.add(landscape,new THREE.HemisphereLight(0xfff8eb,0x9ba69a,1.75));
    const sunlight = new THREE.DirectionalLight(0xffefd9,1.9);
    sunlight.position.set(-17,-31,49);
    scene.add(sunlight);
    const camera = new THREE.PerspectiveCamera(46,1,.08,330);
    camera.up.set(0,0,1);
    const controls = new OrbitControls(camera,renderer.domElement);
    controls.minDistance=.7; controls.maxDistance=260; controls.maxPolarAngle=Math.PI*.495;
    const select = byId<HTMLSelectElement>('activity');
    for(const [key,label] of Object.entries(labels)) select.add(new Option(label,key));
    if(query.get('activity')==='area' || (query.get('activity') && Object.hasOwn(labels,query.get('activity')!))) select.value=query.get('activity')!;
    const target = new THREE.Vector3(), delta = new THREE.Vector3();
    const solids=solidMaps.get(landscape);
    const road=prepareTrack(site.vehicle),roadAtStop=trackPoint(road,nearestStation(road,site.stop).s);
    const stopView=Math.atan2(roadAtStop.y-site.stop[1],roadAtStop.x-site.stop[0]);
    let selectedId:number|undefined;
    function subject(){
        const group=pilot?.frame.people.filter(p=>p.activity===select.value)??[];
        const previous=group.find(p=>p.id===selectedId);
        if(previous)return previous;
        if(select.value==='bus_stop')group.sort((a,b)=>Math.hypot(a.x-site.stop[0],a.y-site.stop[1])-Math.hypot(b.x-site.stop[0],b.y-site.stop[1]));
        const person=group.find(p=>p.clip==='phone' || p.clip==='talk' || p.state==='crossing') ?? group[0];
        selectedId=person?.id;
        return person;
    }
    function obstructed(dx:number,dy:number,dz:number){
        for(let i=1;i<=10;i++){
            const x=target.x+dx*i/10,y=target.y+dy*i/10,z=target.z+dz*i/10;
            if(solids?.nearby(x,y,.1,s=>s.bottom<z && s.top>z && inside(s.rings,x,y)))return true;
        }
        return false;
    }
    function frame(reset:boolean) {
        const people=pilot?.frame.people ?? [];
        const actor = subject();
        if(actor){
            target.set(actor.x,actor.y,actor.z+.93);
            const companion=actor.dog ?? (actor.groupId===undefined?undefined:people.find(p=>p.id!==actor.id && p.groupId===actor.groupId));
            if(companion){target.x=(target.x+companion.x)/2;target.y=(target.y+companion.y)/2;}
        }
        else target.set(site.center[0],site.center[1],1.2);
        let wideDistance=0;
        if(select.value==='area' && people.length){
            const xs=people.map(p=>p.x),ys=people.map(p=>p.y);
            const x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys);
            target.set((x0+x1)/2,(y0+y1)/2,0);
            wideDistance=(Math.max((x1-x0)/camera.aspect,y1-y0)+14)/(2*Math.tan(THREE.MathUtils.degToRad(camera.fov/2)));
        }
        if(reset) {
            camera.position.copy(target);
            if(actor) {
                const stop=actor.activity==='bus_stop';
                const angle=stop ? stopView+.24 : actor.dog ? Math.atan2(actor.dog.y-actor.y,actor.dog.x-actor.x)+1.12 : actor.heading+.52;
                const dist=stop ? 6.3 : actor.dog || actor.groupId!==undefined ? 4.8:3.7;
                for(const turn of [0,-1.04,1.04,-2.09,2.09,Math.PI]){
                    const dx=dist*Math.cos(angle+turn),dy=dist*Math.sin(angle+turn);
                    if(!obstructed(dx,dy,.85)){
                        camera.position.add(delta.set(dx,dy,.85));break;
                    }
                }
                if(camera.position.distanceToSquared(target)<.01)camera.position.add(delta.set(.1,.1,3.6));
            }else if(wideDistance)camera.position.add(delta.set(0,-.25,1).normalize().multiplyScalar(wideDistance));
            else camera.position.add(delta.set(-29,-11,34));
        }else camera.position.add(delta.subVectors(target,controls.target));
        controls.target.copy(target); controls.update();
    }
    function resize(){
        const dpr = window.devicePixelRatio || 1;
        const tier = tierOfSetting(getQualitySetting()) ?? initialTier(gpuName, innerWidth*innerHeight*dpr*dpr);
        renderer.setPixelRatio(Math.min(dpr,QUALITY_TIERS[tier].pixelRatioCap));
        renderer.setSize(innerWidth,innerHeight);
        camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();
    }
    resize(); frame(true); select.onchange=()=>{selectedId=undefined;status.dataset.focusReady='false';frame(true);};
    addEventListener('resize',resize);
    let paused=query.has('paused'), last=performance.now(), sampleStart=0;
    const pause=byId<HTMLButtonElement>('pause');
    function pauseLabel(){pause.textContent=paused?'Продолжить':'Пауза';}
    pauseLabel();pause.onclick=()=>{paused=!paused;pauseLabel();};
    byId('restart').onclick=()=>location.reload();
    const review=byId<HTMLFormElement>('review');
    review.onsubmit=e=>{e.preventDefault();query.set('seed',input.value);query.set('activity',select.value);location.search=query.toString();};
    review.hidden=false;
    const timings:number[]=[], cpu:number[]=[];
    const clock=byId('clock');
    renderer.setAnimationLoop(now=>{
        const elapsed=Math.max(0,now-last);last=now;
        const before=performance.now();
        if(!paused && pilot)landscape.stepStreetActors?.(pilot.frame.time,Math.min(elapsed/1000,.2),[]);
        const cost=performance.now()-before;
        if(select.value && select.value!=='area')frame(false);
        landscape.updateStreetWalkers?.(pilot?.frame.time ?? 0,camera.position);
        renderer.render(scene,camera);
        const f=pilot?.frame, people=f?.people??[], time=f?.time??0;
        const focused=selectedId===undefined ? undefined : people.find(p=>p.id===selectedId);
        if(focused)status.dataset.focusReady=String(actors?.group.children.some(o=>o.userData.pilotPersonId===focused.id && o.userData.renderLevel==='hero'));
        status.textContent=!f?'Двор без жителей':people.length+' жителей · '+(f.signal.pedestrian==='walk'?'переход открыт':'пешеходы ждут');
        clock.textContent=Math.floor(time/60)+':'+String(Math.floor(time%60)).padStart(2,'0');
        if(query.has('bench') && !status.dataset.benchmark){
            if(!sampleStart)sampleStart=now;
            // Allow cold compilation, model loading and LOD promotion to settle before measurement.
            if(now-sampleStart>10000){timings.push(elapsed);cpu.push(cost);}
            if(timings.length===240){
                const sorted=[...timings].sort((a,b)=>a-b);cpu.sort((a,b)=>a-b);
                const gl=renderer.getContext(),ext=gl.getExtension('WEBGL_debug_renderer_info');
                const memory=(performance as Performance & {memory?:{usedJSHeapSize:number}}).memory;
                status.dataset.benchmark=JSON.stringify({seed,people:people.length,activities:new Set(people.map(p=>p.activity)).size,
                    frames:timings.length,fps:1000*timings.length/timings.reduce((a,b)=>a+b,0),frameP95Ms:sorted[227],behaviorP95Ms:cpu[227],
                    triangles:renderer.info.render.triangles,calls:renderer.info.render.calls,geometries:renderer.info.memory.geometries,textures:renderer.info.memory.textures,
                    heapBytes:memory?.usedJSHeapSize,width:renderer.domElement.width,height:renderer.domElement.height,gpu:ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER)});
            }
        }
    });
}
start().catch(error=>{status.textContent=String(error instanceof Error ? error.message : error);console.error(error);});
