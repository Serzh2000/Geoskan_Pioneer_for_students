import district from '../../assets/maps/petersburg/district.json';
import region from '../../assets/maps/petersburg/city/index.json';
import border from '../../assets/maps/petersburg/city/palace-border.json';
import { createIndexedCity } from './kudrovo/scene.js';
import type { Building, Plan } from './kudrovo/plan.js';
import { addPetersburgDetails, petersburgFacades } from './petersburg-architecture.js';
import { PETERSBURG_MAP, PETERSBURG_DATUM } from './petersburg-datum.js';
import { attachRegionalMap, type RegionIndex } from './petersburg-stream.js';

export { PETERSBURG_MAP, PETERSBURG_DATUM } from './petersburg-datum.js';
export const PETERSBURG_LABEL = 'Санкт-Петербург';

const districtPlan = district as unknown as Plan;
const borderBuildings=border as unknown as Record<string,Building[]>;
declare const __PETERSBURG_TILES__: string;
const tileDirectory=typeof __PETERSBURG_TILES__==='string'?__PETERSBURG_TILES__:'/assets/maps/petersburg/city/tiles';

export function createPetersburg() {
    // Some buildings span the former district cut. Draw their complete footprints once, with the central styles.
    const used=new Set<string>();
    const buildings=districtPlan.buildings.flatMap(building=>{
        const id=building.id.split('-')[0], full=borderBuildings[id];
        if(!full?.length) return [building];
        if(used.has(id)) return [];
        used.add(id);
        return full.map(part=>({...building,...part}));
    });
    const plan = petersburgFacades({...districtPlan,buildings});
    const scene = createIndexedCity(plan, {
        start: [0, 0], label: PETERSBURG_LABEL, type: PETERSBURG_MAP, teachingMarkers: false
    });
    scene.userData.gnssDatum = PETERSBURG_DATUM;
    addPetersburgDetails(scene, plan, districtPlan.buildings);
    attachRegionalMap(scene,region as unknown as RegionIndex,
        new URL('../../assets/maps/petersburg/city/overview.webp',import.meta.url).href,
        key=>tileDirectory+'/'+key+'.json.gz',
        new Set(districtPlan.buildings.map(h=>h.id.split('-')[0])));
    return scene;
}
