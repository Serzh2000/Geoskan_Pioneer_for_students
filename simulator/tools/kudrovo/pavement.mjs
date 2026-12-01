import Clipper from 'clipper-lib';
import {project,metres,inside} from './geometry.mjs';

// Union before extracting the outline: junctions and connecting driveways share one edge.
export function pavement(plan, raw, mask) {
    const roads = new Map(plan.roads.map(r => [r.id,r]));
    const borders = new Clipper.Clipper();
    for (const r of roads.values()) {
        if (r.bridge || r.layer || r.covered || ['track','steps','path','bridleway'].includes(r.kind)) continue;
        const paths=(r.surfaceLines??r.lines).map(line=>line.map(([x,y])=>({X:Math.round(x*10),Y:Math.round(y*10)})));
        const offset=new Clipper.ClipperOffset(2,3), outlines=[];
        offset.AddPaths(paths,Clipper.JoinType.jtRound,Clipper.EndType.etOpenRound);
        offset.Execute(outlines,r.width*5);
        borders.AddPaths(outlines,Clipper.PolyType.ptSubject,true);
    }
    const contours=[];
    borders.Execute(Clipper.ClipType.ctUnion,contours,Clipper.PolyFillType.pftNonZero,Clipper.PolyFillType.pftNonZero);
    plan.kerbs=contours.filter(p=>Math.abs(Clipper.Clipper.Area(p))>200).map(p=>metres(p,true));

    const points=new Map(raw.elements.filter(e=>e.type==='node' && ['crossing','traffic_signals'].includes(e.tags?.highway) && inside(project(e),mask))
        .map(e=>[e.id,{point:metres([project(e)])[0],kind:e.tags.highway}]));
    const painted=new Set(), marks=[];
    function mark(x,y,dx,dy,width,kind) {
        if(marks.some(m=>m.kind===kind && Math.hypot(m.point[0]-x,m.point[1]-y)<3))return;
        marks.push({point:[x,y],kind,angle:Math.round(Math.atan2(dy,dx)*1000)/1000,width});
    }
    for (const e of raw.elements) {
        const road=roads.get('w'+e.id);
        if(e.type!=='way' || !road || road.path || road.bridge || road.layer || !e.geometry)continue;
        e.nodes?.forEach((id,i)=>{
            const data=points.get(id);
            if(!data || painted.has(id))return;
            const a=project(e.geometry[Math.max(0,i-1)]),b=project(e.geometry[Math.min(e.geometry.length-1,i+1)]);
            if(a.X===b.X && a.Y===b.Y)return;
            painted.add(id);mark(...data.point,b.X-a.X,b.Y-a.Y,road.width,data.kind);
        });
    }
    // Some marked footways have no separately tagged crossing node.
    const network=[...roads.values()].filter(r=>!r.path && !r.bridge && !r.layer);
    for(const foot of plan.roads.filter(r=>r.crossing))for(const line of foot.lines){
        for(let i=1;i<line.length;i++){
            const a=line[i-1],b=line[i],fx=b[0]-a[0],fy=b[1]-a[1];
            for(const r of network)for(const l of r.lines)for(let j=1;j<l.length;j++){
                const p=l[j-1],q=l[j],dx=q[0]-p[0],dy=q[1]-p[1],det=fx*dy-fy*dx;
                if(!det || Math.max(p[0],q[0])<Math.min(a[0],b[0]) || Math.min(p[0],q[0])>Math.max(a[0],b[0]) || Math.max(p[1],q[1])<Math.min(a[1],b[1]) || Math.min(p[1],q[1])>Math.max(a[1],b[1]))continue;
                const ux=p[0]-a[0],uy=p[1]-a[1],t=(ux*dy-uy*dx)/det,u=(ux*fy-uy*fx)/det;
                if(t>=0 && t<=1 && u>=0 && u<=1)mark(Math.round((a[0]+fx*t)*10)/10,Math.round((a[1]+fy*t)*10)/10,dx,dy,r.width,'crossing');
            }
        }
    }
    plan.roadMarks=marks;
}
