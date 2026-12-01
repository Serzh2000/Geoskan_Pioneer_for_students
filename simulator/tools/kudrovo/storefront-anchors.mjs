import ClipperLib from 'clipper-lib';

const excluded = new Set(['construction', 'roof', 'shelter', 'garage', 'garages', 'service',
    'parking', 'school', 'kindergarten', 'college', 'hospital', 'church']);
const gap = .32;
const addressOnly = store => !!store.addressOnly || store.placement === 'address';

function bounds(rings) {
    const points = rings.flat();
    return [Math.min(...points.map(p => p[0])), Math.min(...points.map(p => p[1])),
        Math.max(...points.map(p => p[0])), Math.max(...points.map(p => p[1]))];
}

function inBox([x, y], [a, b, c, d], margin = 0) {
    return x >= a-margin && y >= b-margin && x <= c+margin && y <= d+margin;
}

function inside([x, y], rings) {
    let hit = false;
    for (const ring of rings) for (let i = 1; i < ring.length; i++) {
        const [a,b] = ring[i-1], [c,d] = ring[i];
        if ((b > y) !== (d > y) && x < a + (c-a)*(y-b)/(d-b)) hit = !hit;
    }
    return hit;
}

function groundRings(building, parts) {
    const available = piece => (piece.minHeight ?? 0) <= .35 && (piece.height ?? (piece.levels ?? 1)*3) >= 2.45
        && !['roof', 'shelter'].includes(piece.kind);
    if (!building.sections?.length) return available(building) ? building.rings : [];
    const rings = available(building) ? [...(building.base ?? building.rings)] : [];
    for (const section of building.sections) {
        const part = parts.get(section.part);
        if (part && available(part)) rings.push(...section.rings);
    }
    // Building parts split the render mesh at changes in height. Dissolve internal edges before
    // looking for a ground-floor wall, leaving courtyards and gaps under raised wings intact.
    const clip = new ClipperLib.Clipper(), result = [];
    clip.AddPaths(rings.map(r => r.slice(0,-1).map(([x,y]) => ({ X: Math.round(x*10), Y: Math.round(y*10) }))),
        ClipperLib.PolyType.ptSubject, true);
    clip.Execute(ClipperLib.ClipType.ctUnion, result, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
    return result.map(r => [...r,r[0]].map(p => [p.X/10,p.Y/10]));
}

function walls(rings) {
    const edges = [];
    for (const ring of rings) for (let i = 1; i < ring.length; i++) {
        const [x,y] = ring[i-1], dx = ring[i][0]-x, dy = ring[i][1]-y, length = Math.hypot(dx,dy);
        if (length >= 1.8) edges.push({x,y,dx:dx/length,dy:dy/length,length,occupied:[]});
    }
    return edges;
}

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const at = (e, u, offset) => [e.x+u*e.dx+offset*e.dy,e.y+u*e.dy-offset*e.dx];

function projections(edges, point) {
    return edges.map(edge => {
        const u = clamp((point[0]-edge.x)*edge.dx + (point[1]-edge.y)*edge.dy, 0, edge.length);
        const [x,y] = at(edge,u,0);
        return {edge,u,distance:Math.hypot(x-point[0],y-point[1])};
    }).sort((a,b) => a.distance-b.distance);
}

function hostFor(store, buildings, byId) {
    if (store.building) return byId.get(store.building);
    const nearby = buildings.filter(b => inBox(store.point,b.box,10));
    const containing = nearby.filter(b => inside(store.point, b.rings));
    const options = (containing.length ? containing : nearby).map(b =>
        ({b, distance:projections(b.edges, store.point)[0]?.distance ?? Infinity})).sort((a,b) => a.distance-b.distance);
    if (!options.length) return undefined;
    if (!containing.length && (options[0].distance > 10 || options[1]?.distance - options[0].distance < 1.5)) return undefined;
    return options[0].b;
}

function exposed(edge, neighbours) {
    if (edge.spans) return edge.spans;
    const count = Math.ceil(edge.length / .45);
    const spans = [];
    let start;
    for (let i = 0; i <= count; i++) {
        const u = (i+.5)*edge.length/count;
        const clear = i < count && [.18,1.3].every(offset => {
            const p = at(edge,u,offset);
            return !neighbours.some(b => inBox(p,b.box) && inside(p,b.ground));
        });
        if (clear && start === undefined) start = i*edge.length/count;
        if (!clear && start !== undefined) {
            spans.push([start+gap,i*edge.length/count-gap]);
            start = undefined;
        }
    }
    edge.spans = spans;
    return spans;
}

function availableSpans(edge, neighbours) {
    let spans = exposed(edge,neighbours);
    for (const [a,b] of edge.occupied) {
        spans = spans.flatMap(([low,high]) => high <= a || low >= b ? [[low,high]] :
            [[low,Math.min(high,a)], [Math.max(low,b),high]].filter(([l,h]) => h > l));
    }
    return spans;
}

function chooseWall(store, host, neighbours) {
    const options = projections(host.edges,store.point);
    if (!options.length) return undefined;
    const address = addressOnly(store);
    const plaque = store.display === 'plaque' || address;
    // An indoor retailer deep in a shopping centre has a location in the directory, but
    // its coordinates do not establish an exterior shop window. The same applies to a saturated wall.
    const reach = address ? Infinity : inside(store.point,host.rings) ? 18 : 10;
    if (options[0].distance > reach) return undefined;
    let best;
    for (const {edge,u,distance} of options) {
        if (distance > reach || (!address && distance > options[0].distance+5)) break;
        for (const [a,b] of availableSpans(edge,neighbours)) {
            const width = Math.min(plaque ? 2.8 : 6, b-a, address ? Infinity : 2*Math.min(u+5.5-a,b-u+5.5));
            if (width < (plaque ? 1.15 : 2.1)) continue;
            const center = clamp(u,a+width/2,b-width/2);
            let score = Math.hypot(center-u,distance) + .36*((plaque ? 2.8 : 6)-width);
            if (address && host.access.length) {
                // Only an address is known. Face the public approach, without inventing a doorway.
                const [sx,sy] = at(edge,center,.18);
                let access = 48;
                for (const [ax,ay,bx,by] of host.access) {
                    const dx=bx-ax, dy=by-ay, t=clamp(((sx-ax)*dx+(sy-ay)*dy)/(dx*dx+dy*dy || 1),0,1);
                    const x=ax+t*dx-sx, y=ay+t*dy-sy;
                    if (x*edge.dy-y*edge.dx > 0) access = Math.min(access, Math.hypot(x,y));
                }
                score = .12*score + access;
            }
            if (!best || score < best.score) best = {edge,center,width,score,plaque};
        }
    }
    return best;
}

/** Source points stay in the directory; these are illustrative exterior signs, not surveyed doors. */
export function resolveStorefronts(plan, stores) {
    const parts = new Map((plan.parts ?? []).map(p => [p.id,p]));
    const approaches = (plan.roads ?? []).filter(r => !r.bridge && !r.layer && !['motorway','trunk'].includes(r.kind))
        .flatMap(r => r.lines.flatMap(line => line.slice(1).map(([x,y],i) => [...line[i],x,y])));
    const buildings = plan.buildings.map(b => {
        const ground = groundRings(b,parts);
        return {...b,ground,edges:walls(ground),box:bounds(b.rings),access:[]};
    });
    const byId = new Map(buildings.map(b => [b.id,b])), fronts = [];
    const seenIds = new Set(), byHost = new Map(), neighbours = new Map();
    for (const store of [...stores].sort((a,b) => Number(addressOnly(a))-Number(addressOnly(b)) || a.osm.localeCompare(b.osm))) {
        const host = hostFor(store,buildings,byId);
        if (!host || seenIds.has(store.osm) || excluded.has(host.kind)) continue;
        const previous = byHost.get(host.id) ?? [];
        const identity = store.brand ?? store.name?.trim().toLowerCase().replace(/\s+/gu,' ');
        if (identity && previous.some(p => p.identity === identity &&
            Math.hypot(p.point[0]-store.point[0],p.point[1]-store.point[1]) < 2)) continue;
        let nearby = neighbours.get(host.id);
        if (!nearby) {
            const [x0,y0,x1,y1] = host.box;
            nearby = buildings.filter(b => b.box[0] <= x1+2 && b.box[2] >= x0-2 && b.box[1] <= y1+2 && b.box[3] >= y0-2);
            host.access = approaches.filter(([a,b,c,d]) => Math.min(a,c)<=x1+48 && Math.max(a,c)>=x0-48 &&
                Math.min(b,d)<=y1+48 && Math.max(b,d)>=y0-48);
            neighbours.set(host.id,nearby);
        }
        const chosen = chooseWall(store,host,nearby);
        if (!chosen) continue;
        const {edge,center,width,plaque} = chosen;
        edge.occupied.push([center-width/2-gap,center+width/2+gap]);
        const {addressOnly: _addressOnly, placement: _placement, ...metadata} = store;
        fronts.push({...metadata, building:host.id, point:at(edge,center,.18).map(x => Number(x.toFixed(2))),
            angle:Number(Math.atan2(edge.dy,edge.dx).toFixed(5)),width:Number(width.toFixed(2)),
            ...(plaque ? {display:'plaque'} : {})});
        seenIds.add(store.osm);
        previous.push({identity,point:store.point});
        byHost.set(host.id,previous);
    }
    return fronts;
}
