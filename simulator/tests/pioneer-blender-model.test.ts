import { readFileSync } from 'node:fs';
import { jest } from '@jest/globals';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { createBottomCamera } from '../public/modules/drone-model/camera-specs.js';
import {
    attachBlenderModel, createBlenderModel, whenDroneModelReady
} from '../public/modules/drone-model/blender-model.js';

let asset: GLTF;
beforeAll(async () => {
    const bytes = readFileSync('public/assets/models/pioneer/pioneer-basic.glb');
    asset = await new GLTFLoader().parseAsync(bytes.buffer.slice(
        bytes.byteOffset, bytes.byteOffset + bytes.byteLength
    ) as ArrayBuffer, '');
});
afterEach(() => jest.restoreAllMocks());

function shell() {
    const model = new THREE.Group();
    for (let i = 0; i < 4; i++) {
        const rotor = new THREE.Group();
        rotor.name = `rotor_${i}`;
        model.add(rotor);
    }
    return model;
}

test('loaded Basic measures 28.4 cm across, with feet at zero and centred rotor pivots', () => {
    const model = shell();
    attachBlenderModel(model, asset.scene);
    const bounds = new THREE.Box3().setFromObject(model);
    expect(bounds.min.z).toBeCloseTo(0, 5);
    expect(bounds.getSize(new THREE.Vector3()).toArray()).toEqual([
        expect.closeTo(0.28427, 4), expect.closeTo(0.28427, 4), expect.closeTo(0.1055, 4)
    ]);
    for (let i = 0; i < 4; i++) {
        const rotor = model.getObjectByName(`rotor_${i}`)!;
        const center = new THREE.Box3().setFromObject(rotor).getCenter(new THREE.Vector3());
        const pivot = rotor.getWorldPosition(new THREE.Vector3());
        expect(Math.abs(pivot.x)).toBeCloseTo(0.067175, 5);
        expect(Math.abs(center.x - pivot.x)).toBeLessThan(0.004);
        expect(Math.abs(center.y - pivot.y)).toBeLessThan(0.004);
        expect(rotor.children.length).toBeGreaterThan(0);
    }
});

test('Basic guard, hardware and rotors have distinct surfaces and aligned shading', () => {
    const materials = new Set([
        'Black composite frame', 'Warm translucent guard laminate', 'Soft black insulation',
        'Brushed stainless steel', 'Posts • satin light aluminium', 'Motor black anodized aluminium',
        'MM • dark connector nylon', 'Pioneer yellow propellers'
    ]);
    const inspected = new Set<string>(), surfaces = new Set<string>();
    let overlaps = 0;
    asset.scene.updateWorldMatrix(true, true);
    asset.scene.traverse(mesh => {
        if (!(mesh instanceof THREE.Mesh) || Array.isArray(mesh.material) || !materials.has(mesh.material.name)) return;
        inspected.add(mesh.material.name);
        const positions = mesh.geometry.getAttribute('position'), normals = mesh.geometry.getAttribute('normal');
        const { index } = mesh.geometry;
        const normalMatrix = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
        const world = Array.from({ length: positions.count }, (_, i) =>
            new THREE.Vector3().fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld));
        const keys = world.map(point => point.toArray().map(value => Math.round(value * 1e7)).join(','));
        const sideA = new THREE.Vector3(), sideB = new THREE.Vector3(), face = new THREE.Vector3();
        const cornerNormal = new THREE.Vector3(), averageNormal = new THREE.Vector3();
        let surfaceArea = 0, opposedArea = 0;
        for (let i = 0; i < (index?.count ?? positions.count); i += 3) {
            const indices = [i, i + 1, i + 2].map(offset => index?.getX(offset) ?? offset);
            const [a, b, c] = indices.map(offset => world[offset]);
            face.crossVectors(sideA.subVectors(b, a), sideB.subVectors(c, a));
            const area = face.length() / 2;
            if (area < 1e-11) continue;
            surfaceArea += area;
            averageNormal.set(0, 0, 0);
            for (const offset of indices) averageNormal.add(cornerNormal.fromBufferAttribute(normals, offset).applyNormalMatrix(normalMatrix));
            if (averageNormal.normalize().dot(face.normalize()) < -.01) opposedArea += area;
            const key = indices.map(offset => keys[offset]).sort().join('|');
            if (surfaces.has(key)) overlaps++;
            surfaces.add(key);
        }
        expect(opposedArea / surfaceArea).toBeLessThan(.0005);
    });
    expect(inspected).toEqual(materials);
    expect(overlaps).toBe(0);
});

test('Basic optical-flow camera sits just below the measured lens and points down', () => {
    const frame = asset.scene.getObjectByName('frame')!;
    const surface = new THREE.Box3();
    frame.traverse(object => {
        if (object instanceof THREE.Mesh && object.material.name === 'FLOW • optical lens coating') {
            surface.expandByObject(object, true);
        }
    });
    expect(surface.isEmpty()).toBe(false);
    const center = surface.getCenter(new THREE.Vector3()).multiplyScalar(0.5);
    const camera = createBottomCamera();
    expect(camera.position.x).toBeCloseTo(center.x, 4);
    expect(camera.position.y).toBeCloseTo(center.y, 4);
    expect(surface.min.z / 2 - camera.position.z).toBeGreaterThan(0);
    expect(surface.min.z / 2 - camera.position.z).toBeLessThan(0.001);
    expect(camera.getWorldDirection(new THREE.Vector3()).z).toBeCloseTo(-1);
});

test('LED surfaces have private materials across channels and drone instances', () => {
    const a = shell(), b = shell();
    attachBlenderModel(a, asset.scene);
    attachBlenderModel(b, asset.scene);
    const seen = new Set<THREE.Material>();
    for (const model of [a, b]) {
        for (let i = 0; i < 4; i++) {
            const led = model.getObjectByName(`base_led_${i}`)!;
            let count = 0;
            led.traverse((object) => {
                if (!(object instanceof THREE.Mesh)) return;
                for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
                    expect(seen.has(material)).toBe(false);
                    expect(material).toBeInstanceOf(THREE.MeshStandardMaterial);
                    seen.add(material);
                    count++;
                }
            });
            expect(count).toBeGreaterThan(0);
            // A light would be evaluated for every pixel of every material in the scene, lit or not.
            led.traverse((object) => expect((object as THREE.Light).isLight).toBeFalsy());
        }
    }
});

test('loading is shared and preserves rotor references and angles captured by the RC wizard', async () => {
    const loader = jest.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue(asset);
    const fallback = jest.fn(() => new THREE.Group());
    const a = createBlenderModel(fallback), b = createBlenderModel(fallback);
    const rotor = a.getObjectByName('rotor_0')!;
    rotor.rotation.z = 0.7;
    await Promise.all([whenDroneModelReady(a), whenDroneModelReady(b)]);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(fallback).not.toHaveBeenCalled();
    expect(a.getObjectByName('rotor_0')).toBe(rotor);
    expect(rotor.rotation.z).toBe(0.7);
    expect(rotor.children.length).toBeGreaterThan(0);
});

test('invalid assets are rejected before adding any geometry', () => {
    const model = shell();
    expect(() => attachBlenderModel(model, new THREE.Group())).toThrow('missing frame');
    expect(model.children).toHaveLength(4);
    expect(model.children.every((rotor) => rotor.children.length === 0)).toBe(true);
});

test('ESP32 module starts hidden, plugs into the flow-board headers, and hosts the camera', async () => {
    const { setEsp32Attached, updateEsp32Module } = await import('../public/modules/drone-model/esp32-module.js');
    const model = shell();
    attachBlenderModel(model, asset.scene);
    const esp32 = model.getObjectByName('esp32_module')!;
    const camera = model.getObjectByName('fpv_camera') as THREE.PerspectiveCamera;
    expect(esp32).toBeDefined();
    expect(esp32.visible).toBe(false);
    expect(camera).toBeInstanceOf(THREE.PerspectiveCamera);
    // The lens is at the front (+Y), above the ground.
    const lens = camera.getWorldPosition(new THREE.Vector3());
    expect(lens.y).toBeCloseTo(0.08205, 5);
    expect(lens.z).toBeCloseTo(0.03351, 5);

    const seated = esp32.position.clone();
    setEsp32Attached(model, true);
    updateEsp32Module(model, 0.1);
    expect(esp32.visible).toBe(true);
    expect(esp32.position.z).toBeLessThan(seated.z);  // still rising into the headers
    for (let i = 0; i < 20; i++) updateEsp32Module(model, 0.1);
    expect(esp32.position.distanceTo(seated)).toBeLessThan(1e-9);

    setEsp32Attached(model, false);
    for (let i = 0; i < 20; i++) updateEsp32Module(model, 0.1);
    expect(esp32.visible).toBe(false);
    expect(new THREE.Box3().setFromObject(model).min.z).toBeCloseTo(0, 5);
});
