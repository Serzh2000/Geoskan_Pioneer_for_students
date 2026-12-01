import Clipper from 'clipper-lib';
import {clip,project,surface,metres,bufferedBoundary,inside} from './geometry.mjs';

// Only coarse landscape masses survive this export. No collision or navigable world extension.
export function horizon(raw,city,core){
    const outer=bufferedBoundary(city,1050),belt=[];
    const difference=new Clipper.Clipper();
    difference.AddPaths(outer,Clipper.PolyType.ptSubject,true);
    difference.AddPaths(core,Clipper.PolyType.ptClip,true);
    difference.Execute(Clipper.ClipType.ctDifference,belt,Clipper.PolyFillType.pftNonZero,Clipper.PolyFillType.pftNonZero);
    const polygons=[],roads=[];
    const covered=new Set();
    for(const e of raw.elements)if(e.type==='relation' && e.tags?.type==='multipolygon'){
        for(const m of e.members??[])if(m.role!=='inner' && m.type==='way')for(const k of ['building','landuse','natural'])if(e.tags[k])covered.add(m.ref+'/'+k);
    }
    for(const e of raw.elements){
        const t=e.tags??{};if(e.type==='node')continue;
        if(e.type==='way' && ['motorway','motorway_link','trunk','trunk_link'].includes(t.highway) && e.geometry?.length){
            const paths=clip([e.geometry.map(project)],belt,false).map(r=>metres(r));
            for(const line of paths)if(line.length>=2)roads.push({line,width:t.highway.endsWith('link')?5:11});
        }
        const kind=t.building&&!covered.has(e.id+'/building')?'building':
            (t.landuse==='forest'||t.natural==='wood')?'wood':['farmland','meadow','grassland'].includes(t.landuse??t.natural)?'field':null;
        if(!kind || (kind!=='building' && (covered.has(e.id+'/natural')||covered.has(e.id+'/landuse'))))continue;
        const rings=surface(e);if(!rings.length || rings.every(r=>r.every(p=>inside(p,core))))continue;
        const cut=clip(rings,belt,true);
        if(!cut.length || Math.abs(cut.reduce((s,r)=>s+Clipper.Clipper.Area(r),0))<(kind==='building'?7000:40000))continue;
        const contours=cut.map(p=>Clipper.Clipper.CleanPolygon(p,12)).filter(p=>p.length>=3).map(p=>metres(p,true));
        if(!contours.length)continue;
        const h=kind==='building'?Math.min(110,Number.parseFloat(t.height)||3*(Number.parseFloat(t['building:levels'])||(['apartments','residential'].includes(t.building)?8:2))):kind==='wood'?6:0;
        polygons.push({kind,height:h,rings:contours});
    }
    return {polygons,roads};
}
