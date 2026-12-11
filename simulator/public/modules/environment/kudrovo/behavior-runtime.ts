import { createIndexedCity } from './scene.js';
import { START, type Plan } from './plan.js';
import { loadBehaviorSite, type PilotRoute, type PilotSite } from './behavior-site.js';
import { createBehaviorPilot } from './behavior-pilot.js';
import { nearestStation, prepareTrack, segmentAt, trackPoint } from './behavior-geometry.js';
import { createPilotView } from './behavior-view.js';
import type { XY } from './spatial.js';
import { VEHICLES } from '../../world/vehicle-kinds.js';
import rules from './behavior-pilot.json';
export const defaultPilotSeed = rules.seed;

/** Use the original OSM centrelines. Map rendering may split or clip the paved surfaces. */
export function localPilotSite(source: Plan): PilotSite {
    const site = loadBehaviorSite(source);
    const local = ([x,y]: XY): XY => [x-START[0], y-START[1]];
    const path = (route: PilotRoute) => ({ ...route, points: route.points.map(local) });
    return { routes:site.routes.map(path), crossing:path(site.crossing), vehicle:path(site.vehicle),
        center:local(site.center), signal:local(site.signal), stop:local(site.stop),
        parcel:site.parcel && local(site.parcel), work:site.work && local(site.work),
        bench:site.bench && local(site.bench), benchAccess:site.benchAccess && path(site.benchAccess) };
}

function pilotFurniture(site: PilotSite) {
    const approach = site.routes.map(prepareTrack).filter(track=>track.length>=6)
        .map(track=>({track,...nearestStation(track,site.stop)})).sort((a,b)=>a.distance-b.distance)[0];
    if (!approach || approach.distance > 4) throw new Error('Нет подхода к автобусной остановке');
    const {track,s} = approach, walk = trackPoint(track,s);
    return {activeSignal:site.signal, seatApproach:site.benchAccess?.points,
        activeStop:{anchor:site.stop,walk:[walk.x,walk.y] as XY,heading:track.bearings[segmentAt(track,s)],width:track.width}};
}

export function createEmptyPilotLandscape(source: Plan) {
    const site = localPilotSite(source);
    const landscape = createIndexedCity(source, {...pilotFurniture(site), streetActors() {}});
    return {landscape, site, pilot:undefined, actors:undefined};
}

export function createPilotLandscape(source: Plan, seed: number) {
    const site = localPilotSite(source);
    const pilot = createBehaviorPilot(site,{seed});
    let actors: ReturnType<typeof createPilotView> | undefined;
    const landscape = createIndexedCity(source, {...pilotFurniture(site), streetActors(root) {
        const view = createPilotView(root,site);
        actors = view;
        root.stepStreetActors = (_time, dt, drones) => {
            let nearest: typeof drones[number] | undefined, best = Infinity;
            for (const drone of drones) {
                const d = Math.hypot(drone.x-site.center[0],drone.y-site.center[1],drone.z);
                if (d<best) { best=d; nearest=drone; }
            }
            pilot.step(dt, nearest);
        };
        root.updateStreetWalkers = (_time, eye) => view.update(pilot.frame, eye);
        root.streetSolidsNear = (_time, x, y, range, output) => {
            for (const p of pilot.frame.people) {
                if (Math.hypot(p.x-x,p.y-y)<=range+p.radius) {
                    const standingHeight = view.heightOf(p.id) ?? (p.activity==='family' && p.groupMember===1?1.4:1.75);
                    output.push({x:p.x,y:p.y,z0:p.z,z1:p.z+standingHeight*(p.clip==='sit'?.74:1),
                        heading:p.heading, halfLength:p.radius,halfWidth:p.radius,round:true});
                }
                if (p.dog && Math.hypot(p.dog.x-x,p.dog.y-y)<=range+.4)
                    output.push({x:p.dog.x,y:p.dog.y,z0:p.dog.z,z1:p.dog.z+.42,heading:p.dog.heading,
                        halfLength:.32,halfWidth:.14,round:false});
            }
            for (const v of pilot.frame.vehicles) {
                if (!v.visible || Math.hypot(v.x-x,v.y-y)>range+v.length) continue;
                output.push({x:v.x,y:v.y,z0:v.z,z1:v.z+VEHICLES[v.kind].height,heading:v.heading,
                    halfLength:v.length/2,halfWidth:v.width/2,round:false});
            }
        };
    }});
    return {landscape, site, pilot, actors:actors as ReturnType<typeof createPilotView> | undefined};
}
