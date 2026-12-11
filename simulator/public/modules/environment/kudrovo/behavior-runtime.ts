import { createIndexedCity } from './scene.js';
import type { Plan } from './plan.js';
import { createBehaviorPilot } from './behavior-pilot.js';
import { attachDistrict, localPilotSite, pilotFurniture } from './behavior-district.js';
export { defaultPilotSeed, localPilotSite } from './behavior-district.js';

export function createEmptyPilotLandscape(source: Plan) {
    const site = localPilotSite(source);
    const landscape = createIndexedCity(source, {...pilotFurniture(site), streetActors() {}});
    return {landscape, site, pilot:undefined, actors:undefined};
}

export function createPilotLandscape(source: Plan, seed: number) {
    const site = localPilotSite(source);
    const pilot = createBehaviorPilot(site,{seed});
    let actors: ReturnType<typeof attachDistrict> | undefined;
    const landscape = createIndexedCity(source, {...pilotFurniture(site), streetActors(root) {
        actors = attachDistrict(root,site,pilot);
    }});
    return {landscape, site, pilot, actors:actors as ReturnType<typeof attachDistrict> | undefined};
}
