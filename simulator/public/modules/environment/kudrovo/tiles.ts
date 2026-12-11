import * as THREE from 'three';
import { SpatialGrid, TILE, type Bounds } from './spatial.js';
import type { Vector3 } from '../../core/state.js';
import type { WorldSolid } from '../../world/runtime.js';
import type { StreetWalk } from './footpaths.js';

/** Root raycast owns recursive dispatch so a downward sensor only reaches its current cell. */
export class IndexedLandscape extends THREE.Group {
    /** Additional terrain and solids loaded around the camera and aircraft on regional maps. */
    readonly streamedSections = new Set<IndexedLandscape>();
    overviewGround?: THREE.Object3D;
    updateStreetWalkers?: (time: number, worldEye: THREE.Vector3, tier?: number) => void;
    stepStreetActors?: (time: number, dt: number, dronePositions: readonly Vector3[]) => void;
    streetSolidsNear?: (time: number, x: number, y: number, range: number, output: WorldSolid[]) => void;
    addStreetPavements?: (id: number, bounds: Bounds, build: () => StreetWalk[]) => () => void;
    private readonly targets = new SpatialGrid<THREE.Object3D>(TILE);
    addSurface(object: THREE.Object3D, bounds: Bounds) {
        this.add(object);
        this.targets.add(object, bounds);
    }
    /** Keep the detailed sensor geometry available when the render camera uses a cheaper level. */
    addLevels(near: THREE.Group, far: THREE.Group, bounds: Bounds, x: number, y: number, distance: number) {
        const lod = new THREE.LOD();
        lod.position.set(x, y, 0);
        near.userData.sensorGeometry = true;
        lod.addLevel(near, 0);
        lod.addLevel(far, distance, 0.1);
        this.add(lod);
        for (const mesh of near.children) this.targets.add(mesh, bounds);
    }
    override raycast(caster: THREE.Raycaster, hits: THREE.Intersection[]) {
        if (!this.visible) return false;
        const inverse = new THREE.Matrix4().copy(this.matrixWorld).invert();
        const ray = caster.ray.clone().applyMatrix4(inverse);
        const scale = this.getWorldScale(new THREE.Vector3());
        const reach =
            caster.far / Math.max(0.001, Math.min(Math.abs(scale.x), Math.abs(scale.y), Math.abs(scale.z)));
        for (const target of this.targets.rayCells(ray, reach)) {
            if (target.visible) caster.intersectObject(target, true, hits);
        }
        for (const section of this.streamedSections) caster.intersectObject(section, true, hits);
        if (this.overviewGround) caster.intersectObject(this.overviewGround, false, hits);
        return false;
    }
}
export function floorTiles(
    bounds: Bounds,
    material: THREE.Material,
    visit: (tile: THREE.Mesh, bounds: Bounds) => void
) {
    const [a, b, c, d] = bounds;
    for (let x = Math.floor(a / TILE) * TILE; x < c; x += TILE)
        for (let y = Math.floor(b / TILE) * TILE; y < d; y += TILE) {
            const x0 = Math.max(x, a),
                y0 = Math.max(y, b),
                x1 = Math.min(x + TILE, c),
                y1 = Math.min(y + TILE, d);
            const geom = new THREE.PlaneGeometry(x1 - x0, y1 - y0);
            const tile = new THREE.Mesh(geom, material);
            tile.position.set((x0 + x1) / 2, (y0 + y1) / 2, 0);
            tile.receiveShadow = true;
            geom.computeBoundingBox();
            geom.computeBoundingSphere();
            visit(tile, [x0, y0, x1, y1]);
        }
}
