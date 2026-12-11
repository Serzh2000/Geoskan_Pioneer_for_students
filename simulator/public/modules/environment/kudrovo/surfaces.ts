import * as THREE from 'three';
import { extent, TILE, type Bounds, type Rings } from './spatial.js';
import { floorTiles, IndexedLandscape } from './tiles.js';
import { addKerbs, groundPattern, roadFinish, shiftedLine, softenTiles, type GroundCover } from './pavement.js';
import type { Plan } from './plan.js';
import { addRoadPaint } from './road-paint.js';
import { groundDetailWindows } from './ground-detail.js';

const land: Record<string, string> = {
    residential: '#b2b4a1',
    grass: '#7d9564',
    grassland: '#8b9b6b',
    meadow: '#96a673',
    park: '#799567',
    forest: '#748f68',
    wood: '#748f68',
    scrub: '#8b9f74',
    playground: '#cbae86',
    pitch: '#86a276',
    retail: '#c3b9ad',
    commercial: '#c4bcb0',
    industrial: '#b0aaa0',
    construction: '#b5aa90',
    parking: '#929496',
    school: '#c6bea9',
    kindergarten: '#c6bea9',
    recreation_ground: '#9eb17e'
};
interface Paint {
    order: number;
    bounds: Bounds;
    path: Path2D;
    fill?: string|CanvasPattern;
    clip?:Path2D;
    stroke?: string|CanvasPattern;
    width: number;
    dash?: number[];
}
function vector(lines: Rings, close: boolean) {
    const path = new Path2D();
    for (const line of lines) {
        path.moveTo(...line[0]);
        for (let i = 1; i < line.length; i++) path.lineTo(...line[i]);
        if (close) path.closePath();
    }
    return path;
}
/** A single baked surface per tile avoids coplanar road polygons at intersections. */
export function addGround(root: IndexedLandscape, plan: Plan, bounds: Bounds, detailedCity = false) {
    const fallback = new THREE.MeshLambertMaterial({ color: 0xa6ae90 });
    const canPaint = typeof document !== 'undefined' && typeof Path2D !== 'undefined';
    const cells = new Map<string, Paint[]>();
    const key = (x: number, y: number) => x + ',' + y;
    let paintOrder = 0;
    function add(lines: Rings, fill?: string|CanvasPattern, stroke?: string|CanvasPattern, width = 0, dash?: number[], clip?:Path2D) {
        const [a, b, c, d] = extent(lines),
            paint: Paint = { order: paintOrder++, bounds: [a-width,b-width,c+width,d+width], path: vector(lines, !!fill), fill, stroke, width, dash,clip };
        for (let x = Math.floor((a - width) / TILE); x <= Math.floor((c + width) / TILE); x++)
            for (let y = Math.floor((b - width) / TILE); y <= Math.floor((d + width) / TILE); y++) {
                const k = key(x, y);
                let list = cells.get(k);
                if (!list) cells.set(k, (list = []));
                list.push(paint);
            }
    }
    if (canPaint) {
        const zones = plan.zones.map((z) => ({ z, b: extent(z.rings) }));
        const area = (b: Bounds) => (b[2] - b[0]) * (b[3] - b[1]);
        const inks=new Map<string,string|CanvasPattern>();
        const ink = (kind: GroundCover, color: string) => {
            const id = kind + color;
            if (!inks.has(id)) inks.set(id, groundPattern(kind, color));
            return inks.get(id)!;
        };
        for(const {z} of zones.sort((a,b)=>area(b.b)-area(a.b))){
            const c=z.surface==='sand'?'#c8b390':z.surface==='rubber'?'#aa9687':land[z.kind]??'#b4ba9d';
            const k: GroundCover = z.surface==='sand' ? 'sand' : z.surface==='rubber' ? 'rubber' :
                z.kind==='parking'?'asphalt':['grass','meadow','park','wood','forest','grassland'].includes(z.kind)?'grass':'soil';
            add(z.rings, detailedCity && k === 'grass' ? c : ink(k,c));
            if(z.kind==='parking'){
                const ring=z.rings[0],edge=ring.slice(1).map((q,i)=>[q[0]-ring[i][0],q[1]-ring[i][1]]).sort((a,b)=>Math.hypot(...b)-Math.hypot(...a))[0];
                if(!edge)continue;
                const angle=Math.atan2(edge[1],edge[0]),co=Math.cos(angle),si=Math.sin(angle);
                const bounds=extent(z.rings.map(r=>r.map(([x,y])=>[x*co+y*si,-x*si+y*co])));
                const back=(u:number,v:number):[number,number]=>[u*co-v*si,u*si+v*co];
                const lines:Rings=[];
                for(let v=bounds[1]+.5;v+4.8<bounds[3];v+=12)for(let u=bounds[0]+1;u<bounds[2];u+=2.7)lines.push([back(u,v),back(u,v+4.8)]);
                if(lines.length)add(lines,undefined,'#bdbcb0',.15,undefined,vector(z.rings,true));
            }
        }
        for(const house of plan.buildings)add(house.rings,undefined,ink('paving','#bcb9af'),1.35);
        for (const w of plan.water) {
            if (w.rings) add(w.rings, '#789eab');
            if (w.lines) add(w.lines, undefined, '#789eab', w.width ?? 2);
        }
        for (const road of plan.roads.filter(r => r.path)) {
            add(road.lines, undefined, ink(...roadFinish(road.surface, road.kind, true)), road.width);
        }
        const roads = plan.roads.filter((r) => !r.path && !r.bridge && (r.layer ?? 0) <= 0);
        for (const r of roads) add(r.lines, undefined, '#aaa9a1', r.width + 0.6);
        for (const road of roads) {
            add(road.lines, undefined, ink(...roadFinish(road.surface, road.kind, false)), road.width);
        }
        if (detailedCity) addRoadPaint(root, plan.roadMarks ?? [], roads);
        else for(const r of roads){const n=Math.min(8,r.lanes??1);for(let i=1;i<n;i++)add(r.lines.map(l=>shiftedLine(l,r.width*(i/n-.5))),undefined,'#dbd6c4',.22,[3.6,5]);}
        for(const m of detailedCity ? [] : plan.roadMarks??[]){
            const [x,y]=m.point,co=Math.cos(m.angle),si=Math.sin(m.angle),half=m.width*.48;
            const pt=(u:number,v:number):[number,number]=>[x+co*u-si*v,y+si*u+co*v];
            if(m.kind==='crossing'){for(let v=-half+.35;v<half;v+=1.12)add([[pt(-1.8,v),pt(1.8,v)]],undefined,'#e1dbc8',.53);}
            else {add([[pt(-4,-half),pt(-4,-.1)],[pt(4,.1),pt(4,half)]],undefined,'#ddd8c9',.45);}
        }
    }
    const detailed = new Map<THREE.Mesh, { texture: THREE.Texture; release: () => void }>();
    const eye = new THREE.Vector3(),
        centre = new THREE.Vector3();
    function paint(box: Bounds, resolution: number, reuse?: THREE.CanvasTexture) {
        const [x, y, x1, y1] = box,
            canvas = (reuse?.image as HTMLCanvasElement | undefined) ?? document.createElement('canvas');
        if (!reuse) {
            canvas.width = Math.max(1, Math.ceil((x1 - x) * resolution));
            canvas.height = Math.max(1, Math.ceil((y1 - y) * resolution));
        }
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        ctx.resetTransform();
        ctx.fillStyle = '#a6ae90';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        const sx = canvas.width / (x1 - x),
            sy = canvas.height / (y1 - y);
        ctx.setTransform(sx, 0, 0, -sy, -x * sx, y1 * sy);
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        const ix = Math.floor(x/TILE), iy = Math.floor(y/TILE);
        let paints = cells.get(key(ix,iy)) ?? [];
        const lastX = Math.ceil(x1/TILE)-1, lastY = Math.ceil(y1/TILE)-1;
        if (ix !== lastX || iy !== lastY) {
            const union = new Set<Paint>();
            for (let a=ix; a<=lastX; a++) for (let b=iy; b<=lastY; b++)
                for (const p of cells.get(key(a,b)) ?? []) union.add(p);
            paints = [...union].sort((a,b)=>a.order-b.order);
        }
        for (const p of paints) {
            if (p.bounds[2] < x || p.bounds[0] > x1 || p.bounds[3] < y || p.bounds[1] > y1) continue;
            if(p.clip){ctx.save();ctx.clip(p.clip,'evenodd');}
            if (p.fill) {
                ctx.fillStyle = p.fill;
                ctx.fill(p.path, 'evenodd');
            }
            if (p.stroke) {
                ctx.strokeStyle = p.stroke;
                ctx.lineWidth = p.width;
                ctx.setLineDash(p.dash ?? []);
                ctx.stroke(p.path);
            }
            if(p.clip)ctx.restore();
        }
        if (reuse) { reuse.needsUpdate = true; return reuse; }
        const texture = new THREE.CanvasTexture(canvas);
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.anisotropy = 4;
        return texture;
    }
    const windows = detailedCity && canPaint ? groundDetailWindows(paint) : undefined;
    let windowOwner = false;
    addKerbs(root,plan.kerbs??[]);
    floorTiles(bounds, fallback, (tile, box) => {
        const base = canPaint ? paint(box, 1.024) : null;
        if (base) {
            const mat = new THREE.MeshLambertMaterial({ map: base });
            softenTiles(mat, detailedCity ? new THREE.Vector2(tile.position.x, tile.position.y) : undefined, windows);
            if (windows && !windowOwner) {
                windowOwner = true;
                mat.addEventListener('dispose', () => windows.dispose());
            }
            tile.material = mat;
            tile.onBeforeRender = (_renderer, _scene, camera) => {
                windows?.update(root,camera,_renderer.info.render.frame);
                camera.getWorldPosition(eye);
                tile.getWorldPosition(centre);
                if (eye.distanceTo(centre) > 320) {
                    mat.map = base;
                    return;
                }
                let cached = detailed.get(tile);
                if (!cached) {
                    const texture = paint(box, 4.096);
                    if (!texture) return;
                    cached = {
                        texture,
                        release: () => {
                            mat.map = base;
                            texture.dispose();
                        }
                    };
                    if (detailed.size >= 16) {
                        const oldest = detailed.keys().next().value!;
                        detailed.get(oldest)!.release();
                        detailed.delete(oldest);
                    }
                } else detailed.delete(tile);
                detailed.set(tile, cached);
                mat.map = cached.texture;
            };
            mat.addEventListener('dispose', () => {
                detailed.get(tile)?.release();
                detailed.delete(tile);
                base.dispose();
            });
        }
        root.addSurface(tile, box);
    });
}
