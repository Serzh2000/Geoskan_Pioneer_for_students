import * as THREE from 'three';
import { inside, TILE, type Bounds, type XY, type Rings, type SpatialGrid, type Solid } from './spatial.js';
import { facadeWindowLayout, isClassroom, type FacadeStyle } from './facade-atlas.js';
import { FacadeRelief } from './facade-relief.js';
import { isResidentialKind } from './entrance-layout.js';
import { addRoofDetails } from './roof-details.js';
import type { resolveHeights } from './plan.js';
import { IndexedLandscape } from './tiles.js';

export type Prism = ReturnType<typeof resolveHeights>[number];
export interface Batch {
    facade?: number[];
    pos: number[];
    uv: number[];
    rgb: number[];
    index: number[];
    ox: number;
    oy: number;
}
export class Batches {
    private tiles = new Map<string, Batch>();
    constructor(private readonly tileSize = TILE) {}
    at(x: number, y: number) {
        const ix = Math.floor(x / this.tileSize),
            iy = Math.floor(y / this.tileSize),
            k = ix + ',' + iy;
        let b = this.tiles.get(k);
        if (!b)
            this.tiles.set(
                k,
                (b = {
                    pos: [],
                    uv: [],
                    rgb: [],
                    index: [],
                    ox: ix * this.tileSize,
                    oy: iy * this.tileSize
                })
            );
        return b;
    }
    *meshes(material: THREE.Material, shell = false) {
        for (const b of this.tiles.values()) {
            const g = new THREE.BufferGeometry();
            g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
            g.setAttribute('color', new THREE.Float32BufferAttribute(b.rgb, 3));
            g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
            if (b.facade) g.setAttribute('facadeInfo', new THREE.Float32BufferAttribute(b.facade, 4));
            g.setIndex(b.index);
            g.computeVertexNormals();
            g.computeBoundingSphere();
            g.computeBoundingBox();
            const mesh = new THREE.Mesh(g, material);
            mesh.position.set(b.ox, b.oy, 0);
            mesh.castShadow = shell;
            mesh.receiveShadow = true;
            mesh.userData.kudrovoShell = shell;
            const box = g.boundingBox!;
            const bounds: Bounds = [box.min.x + b.ox, box.min.y + b.oy, box.max.x + b.ox, box.max.y + b.oy];
            yield { mesh, bounds, ox: b.ox, oy: b.oy };
        }
    }
    finish(root: IndexedLandscape, material: THREE.Material, shell = false) {
        for (const { mesh, bounds } of this.meshes(material, shell)) root.addSurface(mesh, bounds);
    }
}
export function vertex(b: Batch, x: number, y: number, z: number, c: THREE.Color, u = 0, v = 0) {
    b.pos.push(x - b.ox, y - b.oy, z);
    b.rgb.push(c.r, c.g, c.b);
    b.uv.push(u, v);
    return b.pos.length / 3 - 1;
}
function signed(r: XY[]) {
    return r.slice(1).reduce((s, p, i) => s + (r[i][0] * p[1] - r[i][1] * p[0]) / 2, 0);
}
export function roof(b: Batch, rings: Rings, h: number, c: THREE.Color, underside = false) {
    const outlines = rings
        .filter((r) => signed(r) > 0)
        .map((r) => ({ r, holes: [] as Rings, area: signed(r) }))
        .sort((a, b) => a.area - b.area);
    for (const hole of rings.filter((r) => signed(r) < 0))
        outlines.find((o) => inside([o.r], ...hole[0]))?.holes.push(hole);
    for (const o of outlines) {
        const loops = [o.r, ...o.holes].map((r) => r.slice(0, -1).map(([x, y]) => new THREE.Vector2(x, y)));
        const ids = loops.flat().map((p) => vertex(b, p.x, p.y, h, c, 0.001, 0.999));
        for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(loops[0], loops.slice(1)))
            b.index.push(ids[i], ids[underside ? k : j], ids[underside ? j : k]);
    }
}
function wall(
    batch: Batch,
    a: XY,
    b: XY,
    bottom: number,
    top: number,
    tint: THREE.Color,
    width: number,
    v0: number,
    v1: number,
    style: number,
    topFloor: number,
    phase: number,
    mode: number
) {
    const k = vertex(batch, ...a, bottom, tint, 0, v0);
    vertex(batch, ...b, bottom, tint, width, v0);
    vertex(batch, ...b, top, tint, width, v1);
    vertex(batch, ...a, top, tint, 0, v1);
    batch.index.push(k, k + 1, k + 2, k, k + 2, k + 3);
    const info = (batch.facade ??= []);
    for (let i = 0; i < 4; i++) info.push(style, topFloor, phase, mode);
}

export function shells(
    root: IndexedLandscape,
    buildings: Prism[],
    material: THREE.Material,
    parents: Prism[],
    styles: FacadeStyle[],
    grid: SpatialGrid<Solid>
) {
    const batches = new Batches(),
        roofs = new Batches(),
        coarse = new Batches();
    const layout = facadeWindowLayout(material);
    const relief = layout && new FacadeRelief(material, layout);
    const styleIds = new Map(styles.map((s, i) => [s.id, i]));
    const inks = styles.map((s) => ({
        wall: new THREE.Color(s.wall),
        roof: new THREE.Color(s.roof)
    }));
    const fallback = {
        wall: new THREE.Color('#c8c2b7'),
        roof: new THREE.Color('#83878a')
    };
    const getIndex = (house: Prism) => styleIds.get(house.style ?? '') ?? 0;
    const signedBuildings = new Set<string>();
    // Pick an exterior wall on the parent footprint, rather than one sign per OSM section.
    const signEdges = new Map<string, { a: XY; b: XY; length: number }>();
    for (const house of parents) {
        if (!styles[getIndex(house)]?.sign) continue;
        for (const ring of house.rings.filter((r) => signed(r) > 0)) {
            for (let i = 1; i < ring.length; i++) {
                const a = ring[i - 1],
                    b = ring[i],
                    length = Math.hypot(b[0] - a[0], b[1] - a[1]);
                if (length > (signEdges.get(house.id)?.length ?? 0)) signEdges.set(house.id, { a, b, length });
            }
        }
    }
    for (const house of buildings) {
        const index = getIndex(house),
            style = styles[index],
            ink = inks[index] ?? fallback;
        const batch = batches.at(house.x, house.y),
            cap = roofs.at(house.x, house.y);
        const seed = parseInt(house.id.slice(1), 10) || 0,
            top = house.top,
            bottom = house.bottom;
        const tint = style ? new THREE.Color().setScalar(0.94 + (seed % 13) / 100) : ink.wall;
        const height = top - bottom;
        const floors = Math.max(
            1,
            style?.family === 'retail'
                ? Math.round(height / 3.4)
                : Math.round(house.levels && bottom === 0 ? house.levels : height / 3.05)
        );
        const v0 = bottom > 0 ? Math.max(1, Math.round(bottom / 3.05)) : 0;
        for (const ring of house.rings) {
            for (let i = 1; i < ring.length; i++) {
                const a = ring[i - 1],
                    b = ring[i],
                    length = Math.hypot(b[0] - a[0], b[1] - a[1]);
                const bays = Math.max(1, Math.round(length / (style?.bay ?? 3.4)));
                const end = style?.pattern === 'endwalls' && length < 20;
                let mode = end ? 1 : 0;
                if (house.shop && style?.family === 'home') mode = 3;
                if (style?.layout === 'accent-base') mode = 4;
                if (style?.layout === 'paired-towers') mode = 5 + (seed % 2);
                // Thin returns and low spandrels do not have room for a classroom window.
                if (style && isClassroom(style) && (length < style.bay * .7 || height < 1.9)) mode = 7;
                wall(batch, a, b, bottom, top, tint, bays, v0, v0 + floors, index, v0 + floors, seed % 5, mode);
                if (style && house.kind !== 'roof' && house.kind !== 'shelter') {
                    relief?.addWall({ a, b, bottom, top, bays, floors, firstFloor: v0, style, index, phase: seed % 5, mode, tint,
                        groundWindows: style.family === 'historic' && !isResidentialKind(house.kind) && !house.shop });
                    if (!house.roofShape || house.roofShape === 'flat') relief?.addRoofEdge(a, b, top, style, grid);
                }
            }
        }
        roof(cap, house.rings, top, ink.roof);
        if (bottom > 0) roof(cap, house.rings, bottom, ink.wall, true);
        addRoofDetails(cap, house, style, ink.roof, grid);
        const parentId = house.parentId ?? house.id,
            front = signEdges.get(parentId);
        if (front && style?.sign && !signedBuildings.has(parentId) && front.length > 8) {
            // The sign sits on the outward face under the eaves, using the same atlas and draw call.
            const { a, b, length } = front,
                dx = (b[0] - a[0]) / length,
                dy = (b[1] - a[1]) / length;
            const width = Math.min(
                length * 0.84,
                Math.max(7, Math.min(58, length * 0.36)),
                Math.max(3, top * 0.48) * 8
            );
            const half = width / 2,
                z = Math.max(1.4, top - 0.8),
                signHeight = Math.min(z * 0.65, width / 8);
            const cx = (a[0] + b[0]) / 2 + dy * 0.16,
                cy = (a[1] + b[1]) / 2 - dx * 0.16;
            wall(
                batch,
                [cx - dx * half, cy - dy * half],
                [cx + dx * half, cy + dy * half],
                z - signHeight,
                z,
                new THREE.Color(0xffffff),
                1,
                0,
                1,
                index,
                1,
                0,
                2
            );
            signedBuildings.add(parentId);
        }
    }
    const plain = new THREE.MeshLambertMaterial({ vertexColors: true });
    for (const house of buildings) {
        const batch = coarse.at(house.x, house.y),
            ink = inks[getIndex(house)] ?? fallback;
        const { bottom, top } = house;
        for (const ring of house.rings)
            for (let i = 1; i < ring.length; i++) {
                const a = ring[i - 1],
                    b = ring[i],
                    k = vertex(batch, ...a, bottom, ink.wall);
                vertex(batch, ...b, bottom, ink.wall);
                vertex(batch, ...b, top, ink.wall);
                vertex(batch, ...a, top, ink.wall);
                batch.index.push(k, k + 1, k + 2, k, k + 2, k + 3);
            }
        roof(batch, house.rings, top, ink.roof);
        if (bottom > 0) roof(batch, house.rings, bottom, ink.wall, true);
    }
    const groups = new Map<
        string,
        {
            near: THREE.Group;
            far: THREE.Group;
            bounds: Bounds;
            x: number;
            y: number;
        }
    >();
    const add = (entries: ReturnType<Batches['meshes']>, distant: boolean) => {
        for (const { mesh, bounds, ox, oy } of entries) {
            const key = ox + ',' + oy;
            let tile = groups.get(key);
            if (!tile)
                groups.set(
                    key,
                    (tile = {
                        near: new THREE.Group(),
                        far: new THREE.Group(),
                        bounds: [...bounds],
                        x: ox + TILE / 2,
                        y: oy + TILE / 2
                    })
                );
            tile.bounds = [
                Math.min(tile.bounds[0], bounds[0]),
                Math.min(tile.bounds[1], bounds[1]),
                Math.max(tile.bounds[2], bounds[2]),
                Math.max(tile.bounds[3], bounds[3])
            ];
            mesh.position.set(-TILE / 2, -TILE / 2, 0);
            (distant ? tile.far : tile.near).add(mesh);
        }
    };
    add(batches.meshes(material, true), false);
    add(roofs.meshes(plain, true), false);
    add(coarse.meshes(plain), true);
    for (const tile of groups.values()) root.addLevels(tile.near, tile.far, tile.bounds, tile.x, tile.y, 1100);
    if (relief) root.add(relief);
}
