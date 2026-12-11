import * as THREE from 'three';
import { Batches, vertex } from './shells.js';
import { asphaltTexture, TILE_ASPHALT } from '../ground/surface-textures.js';
import { shiftedLine } from './pavement.js';
import { SpatialGrid, type XY } from './spatial.js';
import type { Plan, Road } from './plan.js';

type Mark = NonNullable<Plan['roadMarks']>[number];
const stripeWidth = .50, stripePitch = 1.0, zebraLength = 3.6;

/** Metre-scale paint with square ends. Batching by city tile preserves frustum culling. */
export function addRoadPaint(root: THREE.Group, marks: Mark[], roads: Road[]) {
    const batches = new Batches(1000);
    const crossings = new SpatialGrid<Mark>(32);
    const white = new THREE.Color('#e9e7df'), lane = new THREE.Color('#dfded5');
    function stripe(x: number, y: number, dx: number, dy: number, length: number, width: number, color: THREE.Color) {
        const batch = batches.at(x, y);
        const u = dx*length/2, v = dy*length/2, nx = -dy*width/2, ny = dx*width/2;
        const corner = (cx:number,cy:number) => vertex(batch,cx,cy,.003,color,cx/TILE_ASPHALT,cy/TILE_ASPHALT);
        const k = corner(x-u-nx,y-v-ny);
        corner(x+u-nx,y+v-ny);
        corner(x+u+nx,y+v+ny);
        corner(x-u+nx,y-v+ny);
        batch.index.push(k,k+1,k+2,k,k+2,k+3);
    }
    for (const mark of marks) {
        const [x, y] = mark.point, dx = Math.cos(mark.angle), dy = Math.sin(mark.angle);
        const half = mark.width*.48;
        if (mark.kind === 'crossing') {
            const count = Math.floor((2*half - stripeWidth)/stripePitch) + 1;
            for (let i = 0; i < count; i++) {
                const offset = (i-(count-1)/2)*stripePitch;
                stripe(x-dy*offset, y+dx*offset, dx, dy, zebraLength, stripeWidth, white);
            }
            const r = Math.hypot(half,zebraLength/2) + 2;
            crossings.add(mark, [x-r,y-r,x+r,y+r]);
        } else {
            const offset = (half+.1)/2, length = half-.1;
            if (length <= 0) continue;
            for (const side of [-1, 1]) {
                stripe(x+side*(4*dx-dy*offset), y+side*(4*dy+dx*offset), -dy, dx, length, .45, white);
            }
        }
    }
    function drawLane(line: XY[]) {
        let station = 0;
        for (let i=1; i<line.length; i++) {
            const a = line[i-1], b = line[i];
            const length = Math.hypot(b[0]-a[0], b[1]-a[1]);
            if (!length) continue;
            const dx = (b[0]-a[0])/length, dy = (b[1]-a[1])/length;
            const period = 8.6, dash = 3.6;
            for (let start = -(station % period); start < length; start += period) {
                const from = Math.max(0, start), to = Math.min(length, start+dash);
                if (to <= from) continue;
                const middle = (from+to)/2, x = a[0]+dx*middle, y = a[1]+dy*middle;
                // Leave an unpainted margin on either side of a zebra, including skewed crossings.
                const crosses = crossings.nearby(x,y,0, m => {
                    const c = Math.cos(m.angle), s = Math.sin(m.angle);
                    const rx = x-m.point[0], ry = y-m.point[1], h = (to-from)/2;
                    return Math.abs(rx*c+ry*s) <= zebraLength/2 + .35 + h*Math.abs(dx*c+dy*s)
                        && Math.abs(ry*c-rx*s) <= m.width/2 + .11 + h*Math.abs(dy*c-dx*s);
                });
                if (!crosses) stripe(x, y, dx, dy, to-from, .22, lane);
            }
            station += length;
        }
    }
    for (const road of roads) {
        const lanes = Math.min(8,road.lanes ?? 1);
        for (let i=1; i<lanes; i++) for (const line of road.lines) drawLane(shiftedLine(line,road.width*(i/lanes-.5)));
    }
    const paint = new THREE.MeshLambertMaterial({
        vertexColors: true, map: asphaltTexture(), depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1
    });
    for (const { mesh } of batches.meshes(paint)) {
        mesh.name = 'Кудрово · дорожная разметка';
        mesh.renderOrder = 1;
        root.add(mesh);
    }
}
