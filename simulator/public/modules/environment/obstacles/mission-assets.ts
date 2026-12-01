import * as THREE from 'three';
import data from '../../../assets/models/props/mission-assets-v1.mesh.json';
import incidents from '../../../assets/models/props/incidents-ru-v1.mesh.json';

export type MissionAsset = keyof typeof data.assets;
/** Fire, smoke and a thief in a window, redrawn in Blender (tools/build_incidents_ru.py); same frame as the old mission assets. */
export type IncidentAsset = keyof typeof incidents.assets;

type Kit = { assets: Record<string, Array<{ material: string; position: number[]; normal: number[]; index: number[] }>>;
    materials: Record<string, { color: number[]; roughness: number; metalness: number; emission?: number }> };

/** Blender-authored meshes, bundled synchronously so catalog cameras fit the
 * actual model on the first frame. Instances own all disposable GPU resources. */
export function createMissionAsset(name: MissionAsset): THREE.Group {
    return buildAsset(data as unknown as Kit, name, 'mission');
}

export function createIncidentAsset(name: IncidentAsset): THREE.Group {
    return buildAsset(incidents as unknown as Kit, name, 'incident');
}

function buildAsset(kit: Kit, name: string, prefix: string): THREE.Group {
    const group = new THREE.Group();
    group.name = `${prefix}-${name.toLowerCase()}`;
    for (const part of kit.assets[name]) {
        const config = kit.materials[part.material];
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(part.position, 3));
        geometry.setAttribute('normal', new THREE.Float32BufferAttribute(part.normal, 3));
        geometry.setIndex(part.index);
        geometry.computeBoundingBox();
        geometry.computeBoundingSphere();
        const color = new THREE.Color().setRGB(config.color[0], config.color[1], config.color[2], THREE.LinearSRGBColorSpace);
        const material = new THREE.MeshStandardMaterial({
            name: part.material,
            color,
            roughness: config.roughness,
            metalness: config.metalness,
            emissive: config.emission ? color : 0x000000,
            emissiveIntensity: config.emission,
            side: part.material === 'Glass' ? THREE.DoubleSide : THREE.FrontSide
        });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.name = `${name}-${part.material}`;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        group.add(mesh);
    }
    return group;
}
