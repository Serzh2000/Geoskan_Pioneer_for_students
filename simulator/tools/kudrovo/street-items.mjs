import {inside,project,metres} from './geometry.mjs';

export function streetItems(raw,mask) {
    const items=[];
    for(const e of raw.elements){
        if(e.type!=='node'||!e.tags)continue;
        const t=e.tags;
        const kind=t.highway==='street_lamp'?'lamp':t.highway==='traffic_signals'?'signal':
            t.highway==='bus_stop'||t.public_transport==='platform'?'stop':t.amenity==='bench'?'bench':
            t.amenity==='waste_basket'?'bin':t.amenity==='bicycle_parking'?'bike':t.barrier==='bollard'?'bollard':null;
        if(kind && inside(project(e),mask))items.push({kind,point:metres([project(e)])[0]});
    }
    return items;
}
