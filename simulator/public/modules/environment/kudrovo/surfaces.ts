import * as THREE from 'three';
import { extent, TILE, type Bounds, type Rings } from './spatial.js';
import { floorTiles, IndexedLandscape } from './tiles.js';
import {addKerbs,groundPattern,shiftedLine,softenTiles} from './pavement.js';
import type { Plan } from './plan.js';

const land: Record<string, string> = {
    residential: '#c6c6ac',
    grass: '#91a56b',
    grassland: '#9ca875',
    meadow: '#a5b77e',
    park: '#8ca775',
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
export function addGround(root: IndexedLandscape, plan: Plan, bounds: Bounds) {
    const fallback = new THREE.MeshLambertMaterial({ color: 0xb1b891 });
    const canPaint = typeof document !== 'undefined' && typeof Path2D !== 'undefined';
    const cells = new Map<string, Paint[]>();
    const key = (x: number, y: number) => x + ',' + y;
    function add(lines: Rings, fill?: string|CanvasPattern, stroke?: string|CanvasPattern, width = 0, dash?: number[], clip?:Path2D) {
        const [a, b, c, d] = extent(lines),
            paint: Paint = { path: vector(lines, !!fill), fill, stroke, width, dash,clip };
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
        const ink=(k:string,c:string)=>{const id=k+c;if(!inks.has(id))inks.set(id,groundPattern(k,c));return inks.get(id)!;};
        for(const {z} of zones.sort((a,b)=>area(b.b)-area(a.b))){
            const c=z.surface==='sand'?'#c8b390':z.surface==='rubber'?'#aa9687':land[z.kind]??'#b4ba9d';
            const k=z.kind==='parking'?'asphalt':['grass','meadow','park','wood','forest','grassland'].includes(z.kind)?'grass':'soil';
            add(z.rings,ink(k,c));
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
        for(const r of plan.roads.filter(r=>r.path)){
            const dirt=['dirt','earth','ground','sand','unpaved'].includes(r.surface??'');
            add(r.lines,undefined,ink(dirt?'soil':'paving',dirt?'#b2a184':'#bab4a5'),r.width);
        }
        const roads = plan.roads.filter((r) => !r.path && !r.bridge && (r.layer ?? 0) <= 0);
        for (const r of roads) add(r.lines, undefined, '#b2afa0', r.width + 1);
        for(const r of roads){const c=r.kind==='track'?'#a29981':['trunk','motorway','primary'].includes(r.kind)?'#53595b':r.kind==='service'?'#777878':'#63676a';add(r.lines,undefined,ink(r.kind==='track'?'soil':'asphalt',c),r.width);}
        for(const r of roads){const n=Math.min(8,r.lanes??1);for(let i=1;i<n;i++)add(r.lines.map(l=>shiftedLine(l,r.width*(i/n-.5))),undefined,'#dbd6c4',.22,[3.6,5]);}
        for(const m of plan.roadMarks??[]){
            const [x,y]=m.point,co=Math.cos(m.angle),si=Math.sin(m.angle),half=m.width*.48;
            const pt=(u:number,v:number):[number,number]=>[x+co*u-si*v,y+si*u+co*v];
            if(m.kind==='crossing'){for(let v=-half+.35;v<half;v+=1.12)add([[pt(-1.8,v),pt(1.8,v)]],undefined,'#e1dbc8',.53);}
            else {add([[pt(-4,-half),pt(-4,-.1)],[pt(4,.1),pt(4,half)]],undefined,'#ddd8c9',.45);}
        }
    }
    const detailed = new Map<THREE.Mesh, { texture: THREE.Texture; release: () => void }>();
    const eye = new THREE.Vector3(),
        centre = new THREE.Vector3();
    function paint(box: Bounds, resolution: number) {
        const [x, y, x1, y1] = box,
            canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.ceil((x1 - x) * resolution));
        canvas.height = Math.max(1, Math.ceil((y1 - y) * resolution));
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        ctx.fillStyle = '#bac19e';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        const sx = canvas.width / (x1 - x),
            sy = canvas.height / (y1 - y);
        ctx.setTransform(sx, 0, 0, -sy, -x * sx, y1 * sy);
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        for (const p of cells.get(key(Math.floor((x + x1) / 2 / TILE), Math.floor((y + y1) / 2 / TILE))) ?? []) {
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
        const texture = new THREE.CanvasTexture(canvas);
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.anisotropy = 4;
        return texture;
    }
    addKerbs(root,plan.kerbs??[]);
    floorTiles(bounds, fallback, (tile, box) => {
        const base = canPaint ? paint(box, 1.024) : null;
        if (base) {
            const mat = new THREE.MeshLambertMaterial({ map: base });
            softenTiles(mat);
            tile.material = mat;
            tile.onBeforeRender = (_renderer, _scene, camera) => {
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
