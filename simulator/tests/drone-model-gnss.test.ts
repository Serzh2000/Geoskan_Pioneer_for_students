import { readFileSync, statSync } from 'node:fs';
import { jest } from '@jest/globals';
import { Box3, Group, Raycaster, Vector3, type Object3D } from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { DroneModelId } from '../public/modules/core/drone-models.js';
import { attachBlenderModel } from '../public/modules/drone-model/blender-model.js';
import { attachGnssModel, syncGnssModule } from '../public/modules/drone-model/gnss-module.js';
import { attachRadxaModule } from '../public/modules/drone-model/radxa-module.js';
import { setEsp32Attached, updateEsp32Module } from '../public/modules/drone-model/esp32-module.js';

const directory = 'public/assets/models/pioneer/';
const filenames = ['pioneer-basic', 'pioneer-mini2', 'gnss-classic', 'gnss-mini', 'radxa-module'] as const;
const assets = new Map<(typeof filenames)[number], GLTF>();

beforeAll(async () => {
    await Promise.all(filenames.map(async (name) => {
        const bytes = readFileSync(`${directory}${name}.glb`);
        const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        assets.set(name, await new GLTFLoader().parseAsync(buffer, ''));
    }));
});
afterEach(() => jest.restoreAllMocks());

function airframe(model: DroneModelId) {
    const root = new Group();
    const motors = new Group();
    motors.name = 'motors_group';
    root.add(motors);
    for (let i = 0; i < 4; i++) {
        const rotor = new Group();
        rotor.name = `rotor_${i}`;
        motors.add(rotor);
    }
    attachBlenderModel(root, assets.get(model)!.scene, model);
    return root;
}

function bounds(node: Object3D, name?: string) {
    node.updateWorldMatrix(true, true);
    return new Box3().setFromObject(name ? node.getObjectByName(name)! : node);
}

function airframeRoof(drone: Group) {
    const frame = drone.getObjectByName('frame')!;
    drone.updateWorldMatrix(true, true);
    const ray = new Raycaster(new Vector3(0, 0, 0.2), new Vector3(0, 0, -1));
    return ray.intersectObject(frame, true)[0]?.point.z;
}

test('Classic GNSS seats four screws above the autopilot and clears the optional ESP32 and Radxa assemblies', () => {
    const drone = airframe('pioneer-basic');
    const gnss = attachGnssModel(drone, assets.get('gnss-classic')!.scene);
    expect(gnss.parent?.name).toBe('pioneer_asset_space');
    const board = bounds(gnss, 'classic_pcba');
    expect(board.max.x - board.min.x).toBeCloseTo(0.070, 3);
    expect(board.min.z).toBeCloseTo(0.0993, 3);
    expect(airframeRoof(drone)).toBeLessThan(board.min.z);
    expect(bounds(gnss, 'classic_antenna_electrode').min.z).toBeGreaterThan(board.max.z);
    for (let i = 0; i < 4; i++) {
        expect(bounds(gnss, `classic_screw_${i}`).max.z).toBeGreaterThan(board.max.z);
        expect(bounds(gnss, `classic_standoff_${i}`).min.z).toBeLessThan(board.min.z);
    }
    setEsp32Attached(drone, true);
    updateEsp32Module(drone, 1);
    expect(bounds(gnss).intersectsBox(bounds(drone, 'esp32_module'))).toBe(false);
    const radxa = attachRadxaModule(drone, assets.get('radxa-module')!.scene);
    // Radxa's assembly matrix must be evaluated using the same scale as GNSS.
    gnss.parent!.add(radxa);
    expect(bounds(gnss).intersectsBox(bounds(radxa))).toBe(false);
    expect(statSync(`${directory}gnss-classic.glb`).size).toBeLessThan(2_000_000);
});

test('Mini 2 GNSS meets the upper shell, with its plug beside the right-hand accessory port', () => {
    const drone = airframe('pioneer-mini2');
    const gnss = attachGnssModel(drone, assets.get('gnss-mini')!.scene);
    const cover = bounds(gnss, 'mini_gnss_upper_cover');
    const mount = bounds(gnss, 'mini_lego_adapter');
    const cable = bounds(gnss, 'mini_cable');
    const plug = bounds(gnss, 'mini_usb_c_metal');
    expect(cover.max.x - cover.min.x).toBeCloseTo(0.0373, 3);
    expect(mount.min.z).toBeCloseTo(0.045, 3);
    expect(mount.min.z).toBeCloseTo(airframeRoof(drone)!, 2);
    expect(cover.min.z).toBeGreaterThan(mount.max.z);
    expect(plug.min.x).toBeCloseTo(0.0178, 3);
    expect(plug.max.z).toBeLessThan(cover.min.z);
    expect(cable.max.z).toBeGreaterThan(mount.max.z);
    expect(cable.max.x).toBeGreaterThan(cover.max.x);
    expect(statSync(`${directory}gnss-mini.glb`).size).toBeLessThan(700_000);
});

test.each([
    ['pioneer-basic', 'gnss-classic'],
    ['pioneer-mini2', 'gnss-mini']
] as const)('renderer loads and hides the right GNSS model for %s', async (model, asset) => {
    const drone = airframe(model);
    const load = jest.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue(assets.get(asset)!);
    expect(syncGnssModule(drone, model, false)).toBeUndefined();
    expect(load).not.toHaveBeenCalled();
    await syncGnssModule(drone, model, true);
    const attached = drone.getObjectByName('teaching_gnss_module');
    expect(attached?.visible).toBe(true);
    syncGnssModule(drone, model, false);
    expect(attached?.visible).toBe(false);
    syncGnssModule(drone, model, true);
    expect(attached?.visible).toBe(true);
    expect(load).toHaveBeenCalledTimes(1);
});
