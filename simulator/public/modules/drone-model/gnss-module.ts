import { Mesh, type Group, type Object3D } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import classicUrl from '../../assets/models/pioneer/gnss-classic.glb?url';
import miniUrl from '../../assets/models/pioneer/gnss-mini.glb?url';
import type { DroneModelId } from '../core/drone-models.js';
import { pioneerAssetSpace } from './asset-space.js';

const urls: Record<DroneModelId, string> = { 'pioneer-basic': classicUrl, 'pioneer-mini2': miniUrl };
const templates = new Map<DroneModelId, Promise<Group>>();
const modules = new WeakMap<Object3D, { connected: boolean; node?: Object3D; loading?: Promise<void> }>();

function loadTemplate(model: DroneModelId) {
    let task = templates.get(model);
    if (!task) {
        task = new GLTFLoader().loadAsync(urls[model]).then(({ scene }) => scene).catch((error: unknown) => {
            templates.delete(model);
            throw error;
        });
        templates.set(model, task);
    }
    return task;
}

/** Both Blender exports use the host airframe's mounting coordinates. */
export function attachGnssModel(drone: Object3D, template: Object3D): Object3D {
    const node = template.clone(true);
    node.name = 'teaching_gnss_module';
    node.traverse((object) => {
        if (!(object instanceof Mesh)) return;
        object.material = Array.isArray(object.material)
            ? object.material.map((material) => material.clone())
            : object.material.clone();
        object.receiveShadow = true;
        object.castShadow = true;
    });
    pioneerAssetSpace(drone).add(node);
    return node;
}

/** Remains hidden if the module is disconnected while its asset is still loading. */
export function syncGnssModule(drone: Object3D, model: DroneModelId, connected: boolean): Promise<void> | undefined {
    let state = modules.get(drone);
    if (!state) {
        if (!connected) return;
        state = { connected };
        modules.set(drone, state);
    }
    state.connected = connected;
    if (state.node) {
        state.node.visible = connected;
        return;
    }
    if (!connected || state.loading) return state.loading;
    const module = state;
    module.loading = loadTemplate(model).then((scene) => {
        module.node = attachGnssModel(drone, scene);
        module.node.visible = module.connected;
    }).catch((error: unknown) => {
        console.error(`[DroneModel] Failed to load the ${model} GNSS model.`, error);
    });
    return module.loading;
}
