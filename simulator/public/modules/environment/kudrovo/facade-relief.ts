import * as THREE from 'three';
import { FACADE_BAY_TEXELS, type FacadeLayout } from './facade-detail.js';
import type { FacadeStyle } from './facade-atlas.js';
import { inside, type Solid, type SpatialGrid, type XY } from './spatial.js';
import { IndexedLandscape } from './tiles.js';

const CELL = 24, DISTANCE = 56, VISIBLE_TILES = 10, CACHED_TILES = 22, TRIANGLE_BUDGET = 52_000;
const GLASS_PLANE = .02, FRAME_PLANE = .065;
const reliefFamilies = new Set(['home', 'education', 'office', 'retail', 'shopfront', 'historic']);
type Point = [u: number, z: number, depth: number];
type Rect = [left: number, bottom: number, right: number, top: number];
type Quad = [Point, Point, Point, Point];
type FacadeInfo = [style: number, roof: number, phase: number, mode: number];
type Window = NonNullable<ReturnType<FacadeLayout>>;

type Edge = { a: XY; b: XY; length: number; x: number; y: number };
export type ReliefWall = { a: XY; b: XY; bottom: number; top: number; bays: number; floors: number;
    firstFloor: number; style: FacadeStyle; index: number; phase: number; mode: number; tint: THREE.Color; groundWindows?: boolean };
type Wall = ReliefWall & Edge;
type Detail = (facade: Geometry, trim: Geometry) => void;
type DetailRange = { facade: number; trim: number; triangles: number };
type Tile = { origin: THREE.Vector3; details: { distance: number; emit: Detail }[]; mesh?: THREE.Group;
    ranges: DetailRange[]; age: number };

const edge = (a: XY, b: XY): Edge | undefined => {
    const dx = b[0] - a[0], dy = b[1] - a[1], length = Math.hypot(dx, dy);
    return length > .02 ? { a, b, length, x: dx / length, y: dy / length } : undefined;
};

class Geometry {
    private readonly pos: number[] = [];
    private readonly rgb: number[] = [];
    private readonly uv: number[] = [];
    private readonly faces: number[] = [];
    private readonly facade: number[] = [];
    constructor(private readonly origin: THREE.Vector3) {}

    quad(e: Edge, points: Quad, paint: THREE.Color | readonly THREE.Color[], texture?: { info: FacadeInfo; uv: (point: Point) => XY }) {
        const first = this.pos.length / 3;
        for (const [i, point] of points.entries()) {
            const [u, z, d] = point;
            this.pos.push(e.a[0] + e.x * u + e.y * d - this.origin.x,
                e.a[1] + e.y * u - e.x * d - this.origin.y, z - this.origin.z);
            const color = paint instanceof THREE.Color ? paint : paint[i];
            this.rgb.push(color.r, color.g, color.b);
            if (texture) {
                this.uv.push(...texture.uv(point));
                this.facade.push(...texture.info);
            }
        }
        this.faces.push(first, first + 1, first + 2, first, first + 2, first + 3);
    }

    get triangles() { return this.faces.length / 3; }

    mesh(material: THREE.Material, name: string) {
        if (!this.faces.length) return undefined;
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
        g.setAttribute('color', new THREE.Float32BufferAttribute(this.rgb, 3));
        if (this.facade.length) {
            g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
            g.setAttribute('facadeInfo', new THREE.Float32BufferAttribute(this.facade, 4));
        }
        g.setIndex(this.faces);
        g.computeVertexNormals();
        g.computeBoundingSphere();
        const mesh = new THREE.Mesh(g, material);
        mesh.name = name;
        mesh.receiveShadow = true;
        return mesh;
    }
}

const front = ([a, b, c, d]: Rect, depth: number): Quad => [[a, b, depth], [c, b, depth], [c, d, depth], [a, d, depth]];
const flip = ([a, b, c, d]: Quad): Quad => [d, c, b, a];

/** Sides of a recess, facing inward, or the sides of a projecting piece. */
function returns(g: Geometry, e: Edge, [a, b, c, d]: Rect, back: number, face: number, paint: THREE.Color, reverse = false) {
    const outer: [Quad, Quad, Quad, Quad] = [
        [[a, b, face], [a, b, back], [a, d, back], [a, d, face]],
        [[c, b, back], [c, b, face], [c, d, face], [c, d, back]],
        [[a, b, face], [c, b, face], [c, b, back], [a, b, back]],
        [[a, d, back], [c, d, back], [c, d, face], [a, d, face]]
    ];
    for (const side of outer) g.quad(e, reverse ? flip(side) : side, paint);
}

function box(g: Geometry, e: Edge, bounds: Rect, back: number, face: number, paint: THREE.Color) {
    g.quad(e, front(bounds, face), paint);
    returns(g, e, bounds, back, face, paint, true);
}

function atlasAddress(wall: Wall, floor: number, bay: number): XY {
    let row = wall.mode === 1 ? 6 : 1 + floor % 4;
    const top = wall.firstFloor + wall.floors;
    if (floor === top - 1 && top > 2) row = 5;
    if (wall.mode === 4) row = floor + .5 < Math.max(2, top * .30) ? 2 : 1;
    if (floor === 0) row = wall.mode === 3 ? 6 : 0;
    const col = (bay + wall.phase) % 8;
    return [wall.mode > 4 ? col % 4 + (wall.mode === 6 ? 4 : 0) : col, row];
}

function addWindow(facade: Geometry, trim: Geometry, wall: Wall, layout: FacadeLayout, bay: number, storey: number) {
    const stride = wall.length / wall.bays, height = (wall.top - wall.bottom) / wall.floors;
    const min = bay * stride, bottom = wall.bottom + storey * height, top = bottom + height;
    const [col, row] = atlasAddress(wall, storey + wall.firstFloor, bay);
    const w = layout(wall.index, col, row);
    if (!w) return;
    const [left, head, width, tall] = w.bounds;
    const unit = stride / FACADE_BAY_TEXELS, course = height / FACADE_BAY_TEXELS;
    const a = min + left * unit, b = top - (head + tall) * course, c = a + width * unit, d = top - head * course;
    const masonry = w.classroom ? .24 : wall.style.family === 'home' ? .20 : .17;
    const texture = { info: [wall.index, wall.firstFloor + wall.floors, wall.phase, 8 + wall.mode] as FacadeInfo,
        uv: ([u, z]: Point): XY => [u / stride, wall.firstFloor + (z - wall.bottom) / height] };
    for (const band of [[min, bottom, min + stride, b], [min, d, min + stride, top],
        [min, b, a, d], [c, b, min + stride, d]] as Rect[]) {
        facade.quad(wall, front(band, masonry), wall.tint, texture);
    }
    const multiply = (color: THREE.Color) => color.clone().multiply(wall.tint);
    const opening: Rect = [a, b, c, d], frame = multiply(w.frame), jamb = multiply(w.jamb);
    if (bay === 0) trim.quad(wall, [[min, bottom, 0], [min, bottom, masonry], [min, top, masonry], [min, top, 0]], jamb);
    if (bay + 1 === wall.bays) {
        const end = min + stride;
        trim.quad(wall, [[end, bottom, masonry], [end, bottom, 0], [end, top, 0], [end, top, masonry]], jamb);
    }
    returns(trim, wall, opening, GLASS_PLANE, masonry, jamb);
    addGlazing(trim, wall, opening, w, frame, multiply);

    const sill = multiply(w.sill), lip = w.classroom ? .10 : .075;
    box(trim, wall, [a - .045, b - .063, c + .045, b + .006], .005, masonry + lip, sill);
    if (w.balcony) {
        const face = masonry + .44, side = .13, rail = b + (d - b) * .30;
        box(trim, wall, [a - side, b - .11, c + side, b], masonry - .01, face + .04, sill);
        box(trim, wall, [a - side, d, c + side, d + .12], masonry - .01, face + .01, jamb);
        box(trim, wall, [a - side, b, a, d], masonry - .01, face, jamb);
        box(trim, wall, [c, b, c + side, d], masonry - .01, face, jamb);
        box(trim, wall, [a, b, c, rail], face - .07, face, multiply(w.balcony));
        box(trim, wall, [a, rail, c, rail + .038], face - .075, face + .016, frame);
    }
}

function addGlazing(g: Geometry, wall: Wall, [a, b, c, d]: Rect, w: Window, frame: THREE.Color,
    color: (paint: THREE.Color) => THREE.Color) {
    const bar = w.classroom ? .061 : .052, middle = b + (d - b) * .48;
    const [light, centre, dark] = w.glass.map(color);
    g.quad(wall, front([a, b, c, middle], GLASS_PLANE), [dark, dark, centre, centre]);
    g.quad(wall, front([a, middle, c, d], GLASS_PLANE), [centre, centre, light, light]);
    if (w.curtains) {
        const cloth = centre.clone().lerp(new THREE.Color('#c9c4ae'), .64);
        g.quad(wall, front([a + .56 * (c - a), b + bar, c - bar, d - bar], GLASS_PLANE + .003), cloth);
    }
    const bars: Rect[] = [[a, b, a + bar, d], [c - bar, b, c, d], [a + bar, b, c - bar, b + bar],
        [a + bar, d - bar, c - bar, d]];
    const head = d - (d - b) * .34;
    bars.push([a + bar, head, c - bar, head + bar * .83]);
    for (const at of w.classroom ? [1 / 3, 2 / 3] : w.quarterPanes ? [.25, .50, .75] : [.50]) {
        const u = a + (c - a) * at, half = bar * .47;
        bars.push([u - half, b + bar, u + half, head], [u - half, head + bar * .83, u + half, d - bar]);
    }
    for (const strip of bars) box(g, wall, strip, GLASS_PLANE, FRAME_PLANE, frame);
}

const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
const layers = new WeakMap<IndexedLandscape, FacadeRelief>();

/** Camera-local visual detail. The ordinary city shell stays the collision and sensing surface. */
export class FacadeRelief extends THREE.LOD {
    private readonly cells = new Map<string, Tile>();
    private readonly cache = new Set<Tile>();
    private readonly trim = new THREE.MeshLambertMaterial({ vertexColors: true });
    private readonly cellBounds = new THREE.Box3();
    private readonly worldEye = new THREE.Vector3();
    private readonly eye = new THREE.Vector3();
    private readonly probe = new THREE.Vector3();
    private readonly last = new THREE.Vector3(Infinity, Infinity, Infinity);
    private readonly inverse = new THREE.Matrix4();
    private selected: Tile[] = [];
    private age = 0;

    constructor(private readonly facade: THREE.Material, private readonly layout: FacadeLayout) {
        super();
        this.name = 'Ближние фасады Кудрово';
        this.addEventListener('added', () => {
            if (this.parent instanceof IndexedLandscape) layers.set(this.parent, this);
        });
    }

    private register(x: number, y: number, z: number, detail: Detail) {
        const i = Math.floor(x / CELL), j = Math.floor(y / CELL), k = Math.floor(z / CELL), id = key(i, j, k);
        let tile = this.cells.get(id);
        if (!tile) {
            tile = { origin: new THREE.Vector3((i + .5) * CELL, (j + .5) * CELL, (k + .5) * CELL), details: [], ranges: [], age: 0 };
            this.cells.set(id, tile);
            this.cellBounds.expandByPoint(tile.origin);
        }
        const origin = tile.origin;
        tile.details.push({ distance: (origin.x - x) ** 2 + (origin.y - y) ** 2 + (origin.z - z) ** 2, emit: detail });
    }

    addWall(description: ReliefWall) {
        const e = edge(description.a, description.b);
        const wall = e && { ...description, ...e };
        if (!wall || wall.mode === 7 || wall.length < 1.8 || (wall.top - wall.bottom) / wall.floors < 1.8) return;
        if (!reliefFamilies.has(wall.style.family)) return;
        // Existing entrance and shop assemblies occupy the ground-level band on these facades.
        const first = wall.firstFloor === 0 && wall.style.family !== 'education' && !wall.groundWindows ? 1 : 0;
        const stride = wall.length / wall.bays, storeyHeight = (wall.top - wall.bottom) / wall.floors;
        for (let bay = 0; bay < wall.bays; bay += 6) for (let storey = first; storey < wall.floors; storey += 4) {
            const finishBay = Math.min(wall.bays, bay + 6), finishStorey = Math.min(wall.floors, storey + 4);
            const u = (bay + finishBay) * stride / 2;
            this.register(wall.a[0] + u * wall.x, wall.a[1] + u * wall.y, wall.bottom + (storey + finishStorey) * storeyHeight / 2,
                (facade, trim) => {
                    for (let i = bay; i < finishBay; i++) for (let j = storey; j < finishStorey; j++) {
                        addWindow(facade, trim, wall, this.layout, i, j);
                    }
                });
        }
    }

    addRoofEdge(a: XY, b: XY, height: number, style: FacadeStyle, grid: SpatialGrid<Solid>) {
        const e = edge(a, b);
        if (!e || e.length < 2 || !reliefFamilies.has(style.family)) return;
        const rise = style.family === 'home' ? .66 : style.family === 'education' ? .52 : .34;
        const wall = new THREE.Color(style.family === 'education' ? style.accent : style.roof);
        const coping = wall.clone().multiplyScalar(1.27);
        for (let u = 0; u < e.length; u += 16) {
            const to = Math.min(u + 16, e.length), mid = (u + to) / 2;
            const x = a[0] + e.x * mid, y = a[1] + e.y * mid;
            const xx = x + e.y * .09, yy = y - e.x * .09;
            if (grid.nearby(xx, yy, 0, solid => solid.bottom < height && solid.top >= height - .02 && inside(solid.rings, xx, yy))) continue;
            this.register(x, y, height, (_facade, trim) => {
                const parapet: Rect = [u, height, to, height + rise], cap: Rect = [u, height + rise, to, height + rise + .072];
                box(trim, e, parapet, -.25, .005, wall);
                box(trim, e, cap, -.30, .045, coping);
                trim.quad(e, flip(front(parapet, -.25)), wall);
                trim.quad(e, flip(front(cap, -.30)), coping);
            });
        }
    }

    private select() {
        const { x, y, z } = this.eye;
        const min = (coord: number) => Math.floor((coord - DISTANCE) / CELL);
        const max = (coord: number) => Math.floor((coord + DISTANCE) / CELL);
        const nearby: { tile: Tile; distance: number }[] = [];
        for (let i = min(x); i <= max(x); i++) for (let j = min(y); j <= max(y); j++) for (let k = min(z); k <= max(z); k++) {
            const tile = this.cells.get(key(i, j, k));
            if (!tile) continue;
            const distance = tile.origin.distanceToSquared(this.eye);
            if (distance <= DISTANCE ** 2) nearby.push({ tile, distance });
        }
        this.selected = nearby.sort((a, b) => a.distance - b.distance).slice(0, VISIBLE_TILES).map(item => item.tile);
        this.last.copy(this.eye);
    }

    private build(tile: Tile) {
        const facade = new Geometry(tile.origin), trim = new Geometry(tile.origin);
        // A dense cell can exceed one section's share. Keep every window block and
        // its trim together so the draw range can end between complete blocks.
        tile.ranges = tile.details.sort((a, b) => a.distance - b.distance).map(({ emit }) => {
            emit(facade, trim);
            return { facade: facade.triangles, trim: trim.triangles, triangles: facade.triangles + trim.triangles };
        });
        const group = new THREE.Group();
        group.position.copy(tile.origin);
        const wall = facade.mesh(this.facade, 'Кирпичная кладка и простенки');
        const details = trim.mesh(this.trim, 'Откосы, переплёты и кровельные кромки');
        if (wall) group.add(wall);
        if (details) group.add(details);
        this.add(group);
        group.updateMatrixWorld(true);
        tile.mesh = group;
        this.cache.add(tile);
    }

    private sectionBudget() {
        const full = { triangles: TRIANGLE_BUDGET, cells: VISIBLE_TILES };
        const place = this.parent;
        if (!(place instanceof IndexedLandscape)) return full;
        const upstream = place.parent;
        const city = upstream instanceof IndexedLandscape && upstream.streamedSections.has(place) ? upstream : place;
        if (!city.streamedSections.size) return full;
        let count = 0, rank = -1;
        const nearby = (section: IndexedLandscape) => {
            const layer = layers.get(section);
            if (!section.visible || !layer?.visible || layer.cellBounds.isEmpty()) return;
            layer.worldToLocal(this.probe.copy(this.worldEye));
            if (layer.cellBounds.distanceToPoint(this.probe) > DISTANCE) return;
            if (layer === this) rank = count;
            count++;
        };
        nearby(city);
        for (const section of city.streamedSections) nearby(section);
        if (rank === -1) return full;
        return {
            triangles: Math.floor(TRIANGLE_BUDGET / count),
            cells: Math.floor(VISIBLE_TILES / count) + Number(rank < VISIBLE_TILES % count),
        };
    }

    override update(camera: THREE.Camera) {
        this.worldEye.setFromMatrixPosition(camera.matrixWorld);
        this.eye.copy(this.worldEye).applyMatrix4(this.inverse.copy(this.matrixWorld).invert());
        if (this.eye.distanceToSquared(this.last) > 4) this.select();
        for (const tile of this.cache) tile.mesh!.visible = false;
        const budget = this.sectionBudget();
        let triangles = 0, available = 2;
        for (const tile of this.selected.slice(0, budget.cells)) {
            if (!tile.mesh && available > 0) { this.build(tile); available--; }
            if (!tile.mesh) continue;
            const overBudget = tile.ranges.findIndex(item => item.triangles > budget.triangles - triangles);
            const range = tile.ranges[(overBudget === -1 ? tile.ranges.length : overBudget) - 1];
            if (!range?.triangles) continue;
            for (const object of tile.mesh.children as THREE.Mesh[]) {
                const count = object.material === this.facade ? range.facade : range.trim;
                object.geometry.setDrawRange(0, count * 3);
            }
            tile.mesh.visible = true;
            tile.age = ++this.age;
            triangles += range.triangles;
        }
        this.userData.triangles = triangles;
        if (this.cache.size <= CACHED_TILES) return;
        const expired = [...this.cache].filter(tile => !tile.mesh!.visible).sort((a, b) => a.age - b.age);
        for (const tile of expired.slice(0, this.cache.size - CACHED_TILES)) {
            for (const child of tile.mesh!.children) (child as THREE.Mesh).geometry.dispose();
            tile.mesh!.removeFromParent();
            tile.mesh = undefined;
            tile.ranges = [];
            this.cache.delete(tile);
        }
    }
}
