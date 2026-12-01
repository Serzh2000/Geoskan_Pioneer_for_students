import {metres,project} from './geometry.mjs';
const services=new Set(['pharmacy','cafe','restaurant','fast_food','bank','clinic','dentist','post_office']);
function within([x,y],rings){
    let hit=false;
    for(const ring of rings)for(let i=1;i<ring.length;i++){
        const [a,b]=ring[i-1],[c,d]=ring[i];
        if((b>y)!==(d>y) && x<a+(c-a)*(y-b)/(d-b))hit=!hit;
    }
    return hit;
}
export function shopfronts(plan,raw){
    const buildings=plan.buildings.filter(b=>!['school','kindergarten','church','college','hospital','garages','roof','construction'].includes(b.kind)).map(b=>{
        const points=b.rings.flat(),xx=points.map(p=>p[0]),yy=points.map(p=>p[1]);
        return {b,box:[Math.min(...xx),Math.min(...yy),Math.max(...xx),Math.max(...yy)]};
    });
    const groups=new Map();
    for(const e of raw.elements){
        if(e.type!=='node')continue;
        const t=e.tags??{},kind=t.shop||(services.has(t.amenity)?t.amenity:null)||(t.office&&'office')||(t.craft&&'craft');
        if(!kind || (t.level && !t.level.split(';').some(l=>l.trim()==='0')) || t.location==='underground')continue;
        const point=metres([project(e)])[0],[x,y]=point;
        let winner,score=Infinity;
        for(const {b,box} of buildings){
            if(x<box[0]-12||x>box[2]+12||y<box[1]-12||y>box[3]+12)continue;
            const interior=within(point,b.rings);
            for(let k=0;k<b.rings.length;k++){
                const ring=b.rings[k];
                if(ring.slice(1).reduce((s,p,i)=>s+ring[i][0]*p[1]-ring[i][1]*p[0],0)<=0)continue;
                for(let i=1;i<ring.length;i++){
                    const a=ring[i-1],q=ring[i],dx=q[0]-a[0],dy=q[1]-a[1],len=Math.hypot(dx,dy);
                    if(len<2.3)continue;
                    const u=Math.max(0,Math.min(len,((x-a[0])*dx+(y-a[1])*dy)/len));
                    const dist=Math.hypot(x-a[0]-dx*u/len,y-a[1]-dy*u/len);
                    if(!interior && dist>12)continue;
                    const rank=dist+(interior?0:10000);
                    if(rank<score){winner={key:b.id+'/'+k+'/'+i,id:b.id,a,angle:Math.atan2(dy,dx),u,len};score=rank;}
                }
            }
        }
        if(!winner)continue;
        let group=groups.get(winner.key);if(!group)groups.set(winner.key,group=[]);
        group.push({...winner,osm:'n'+e.id,kind,name:t.name?.trim().slice(0,96)||undefined});
    }
    const fronts=[];
    for(const group of groups.values()){
        group.sort((a,b)=>a.u-b.u||a.osm.localeCompare(b.osm));
        const len=group[0].len;
        // Reserve disjoint intervals on short shared walls in OSM order.
        const n=Math.min(group.length,Math.floor(len/2));
        for(let i=0;i<n;i++){
            const p=group[i],span=len/n,width=Math.min(7,span-.35),u=Math.min((i+1)*span-width/2-.1,Math.max(i*span+width/2+.1,p.u));
            const dx=Math.cos(p.angle),dy=Math.sin(p.angle);
            fronts.push({osm:p.osm,building:p.id,kind:p.kind,name:p.name,
                point:[Math.round((p.a[0]+u*dx+dy*.16)*100)/100,Math.round((p.a[1]+u*dy-dx*.16)*100)/100],
                angle:Math.round(p.angle*10000)/10000,width:Math.round(width*100)/100});
        }
    }
    return fronts;
}
