import * as THREE from 'three';
import kit from '../../../assets/models/props/town-ru-v1.mesh.json';

/*
 * A Russian town made in Blender (tools/build_town_ru.py): an Orthodox church (the landscape `Church`, loaded through
 * training/landscape-assets.ts) and a suburban electric train at real scale. Metres, Z up.
 * Train cars: the nose of the head car is +X, the origin is the middle of the car at rail top; EmuHead 21 m, EmuCar 20 m,
 * the roof is flat at 4.25 m in the middle (a 2×2 m spot for the ArUco marker).
 */
export const townKit = kit;
export type TownAsset = keyof typeof kit.assets;
export const TRAIN_CARS = {
    EmuHead: { length: 21.0, roofZ: 4.25 },
    EmuCar: { length: 20.0, roofZ: 4.25 }
} as const;

type Part = { material: string; position: number[]; normal: number[]; index: number[] };
type Material = { color: number[]; roughness: number; metalness: number };

/** Every call builds its own buffers and materials: a vehicle disposes its units when it is rebuilt. */
export function createTownAsset(name: TownAsset): THREE.Group {
    const group = new THREE.Group();
    group.name = `town-${name.toLowerCase()}`;
    for (const part of (kit.assets as Record<string, Part[]>)[name]) {
        const config = (kit.materials as Record<string, Material>)[part.material];
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(part.position, 3));
        geometry.setAttribute('normal', new THREE.Float32BufferAttribute(part.normal, 3));
        geometry.setIndex(part.index);
        geometry.computeBoundingBox(); geometry.computeBoundingSphere();
        const color = new THREE.Color().setRGB(config.color[0], config.color[1], config.color[2], THREE.LinearSRGBColorSpace);
        const lamp = part.material === 'emu_lamp' || part.material === 'emu_tail';
        const material = new THREE.MeshStandardMaterial({
            name: part.material, color, roughness: config.roughness, metalness: config.metalness,
            emissive: lamp ? color : 0x000000, emissiveIntensity: lamp ? .6 : 0
        });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.name = `${name}-${part.material}`;
        mesh.castShadow = true; mesh.receiveShadow = true;
        group.add(mesh);
    }
    return group;
}

/** A head car turned round: the cab at the tail of a train. The turn sits on an inner group, the engine owns the outer rotation. */
export function createTailCar(): THREE.Group {
    const outer = new THREE.Group(), inner = createTownAsset('EmuHead');
    inner.rotation.z = Math.PI;
    outer.name = 'town-emutail';
    outer.add(inner);
    return outer;
}
