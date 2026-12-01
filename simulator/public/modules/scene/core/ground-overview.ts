import * as THREE from 'three';

type Footprint = [number, number, number, number];
const footprintBox = new THREE.Box3();
function worldFootprint(root: THREE.Object3D, [x0, y0, x1, y1]: Footprint, box: THREE.Box3) {
    root.updateWorldMatrix(true, false);
    box.min.set(x0, y0, 0);
    box.max.set(x1, y1, 0);
    return box.applyMatrix4(root.matrixWorld);
}

const fixedMaps = new WeakMap<THREE.Object3D, { root: THREE.Object3D; bounds: THREE.Box3; reach: number }>();

export function setFixedMapForView(scene: THREE.Scene, root?: THREE.Object3D) {
    if (root) fixedMaps.set(scene, { root, bounds: new THREE.Box3(), reach: 0 });
    else fixedMaps.delete(scene);
}

/** Re-read the transform after a gizmo edit or scene-file restore, including for auxiliary cameras. */
export function fixedMapView(scene?: THREE.Object3D | null) {
    const view = scene && fixedMaps.get(scene);
    if (!view?.root.visible) return;
    const { min, max } = worldFootprint(view.root, view.root.userData.worldBounds, view.bounds);
    view.reach = Math.hypot(Math.max(Math.abs(min.x), Math.abs(max.x)), Math.max(Math.abs(min.y), Math.abs(max.y)));
    return view;
}

/** Frame authored training extents, including moved, rotated and scaled presets. */
export function groundOverview(camera: THREE.PerspectiveCamera, environment?: THREE.Object3D) {
    const bounds = new THREE.Box3();
    for (const root of environment?.children ?? []) {
        const authored = root.userData.worldBounds as Footprint | undefined;
        const size = Number(root.userData.trainingLayout?.size);
        if (!root.visible || (!authored && !(size > 0))) continue;
        bounds.union(worldFootprint(root, authored ?? [-size / 2, -size / 2, size / 2, size / 2], footprintBox));
    }
    const target = bounds.isEmpty() ? new THREE.Vector3() : bounds.getCenter(new THREE.Vector3());
    const extent = bounds.isEmpty() ? null : bounds.getSize(new THREE.Vector3());
    const height = extent
        ? 40 + 1.1 * Math.max(extent.y, extent.x / camera.aspect) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)))
        : Math.max(24, 24 / camera.aspect);
    const position = target.clone().add(new THREE.Vector3(0, 0, height));
    return { target, position, far: Math.max(300, height + (extent?.length() ?? 0) + 40) };
}
