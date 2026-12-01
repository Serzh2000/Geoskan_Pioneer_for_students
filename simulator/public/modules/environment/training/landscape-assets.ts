import * as THREE from 'three';
import kitV1 from '../../../assets/models/props/landscape-kit-v1.mesh.json';
import kitV2 from '../../../assets/models/props/landscape-kit-v2.mesh.json';
import kitV3 from '../../../assets/models/props/landscape-kit-v3.mesh.json';
import kitV4 from '../../../assets/models/props/landscape-kit-v4.mesh.json';
import kitV5 from '../../../assets/models/props/landscape-kit-v5.mesh.json';
import { setCommonMeta } from '../obstacles/utils.js';
import { attachFarProxy } from '../obstacles/far-proxy.js';
import { townKit } from '../obstacles/town-ru.js';
import civicKit from '../../../assets/models/props/civic-ru-v1.mesh.json';
import infraKit from '../../../assets/models/props/infra-ru-v1.mesh.json';
import { createStreetAsset, streetKit, type StreetAsset } from '../obstacles/street-ru.js';
import { createYardAsset, yardKit } from '../obstacles/yard-ru.js';

const kits = [kitV1, kitV2, kitV3, kitV4, kitV5] as const;
type Kit = typeof kitV1 | typeof kitV2 | typeof kitV3 | typeof kitV4 | typeof kitV5;
export type LandscapeAsset = keyof typeof kitV1.assets | keyof typeof kitV2.assets | keyof typeof kitV3.assets | keyof typeof kitV4.assets | keyof typeof kitV5.assets;
const labels: Record<LandscapeAsset, string> = {
    Cottage: 'Изба', Station: 'Вокзал', Warehouse: 'Склад', WaterTower: 'Водонапорная башня',
    Barn: 'Сарай', Silo: 'Силосная башня', WindTurbine: 'Ветрогенератор', RadioMast: 'Радиомачта',
    ContainerStack: 'Контейнеры', SolarArray: 'Солнечные панели', Greenhouse: 'Теплица', StreetLamp: 'Фонарь',
    BusStop: 'Автобусная остановка', HayBales: 'Тюки сена', Rocks: 'Камни',
    PowerPylon: 'Опора ЛЭП', Hangar: 'Ангар', Windsock: 'Ветроуказатель', Church: 'Храм', GasStation: 'АЗС', GantryCrane: 'Портальный кран',
    FireStation: 'Пожарная часть', FireTruck: 'Пожарная машина', RepairTruck: 'Ремонтная бригада', RepairBoom: 'Стрела ремонтной машины',
    Airplane: 'Самолёт', WindTurbineTower: 'Ветрогенератор', TurbineRotor: 'Ротор ветрогенератора',
    School: 'Школа', PoliceStation: 'Отделение полиции', Hospital: 'Поликлиника', Restaurant: 'Кафе-столовая', Mall: 'Торговый центр', Office: 'Офисный центр', Bench: 'Скамейка', CafeTable: 'Столик кафе'
};

function kitOf(name: LandscapeAsset): Kit | typeof streetKit | typeof yardKit {
    // The Gothic church of kit v3 is replaced by an Orthodox one with the same footprint (obstacles/town-ru.ts).
    if (name === 'Church') return townKit as unknown as Kit;
    if (name === 'StreetLamp' || name === 'Bench') return yardKit;
    // Civic and farm buildings of a Russian town drawn by Astra (tools/build_civic_ru.py), same footprints as the old kits.
    if (name in civicKit.assets) return civicKit as unknown as Kit;
    // Infrastructure and outskirts by Astra (tools/build_infra_ru.py): same footprints, pivots and wire clamps as the old kits.
    if (name in infraKit.assets) return infraKit as unknown as Kit;
    if (name === 'BusStop' || name === 'ContainerStack' || name === 'Greenhouse' || name === 'RepairTruck') return streetKit;
    const kit = kits.find(candidate => name in candidate.assets);
    if (!kit) throw new Error(`Unknown landscape asset: ${name}`);
    return kit;
}

// Geometry is immutable and identical for every copy of an asset: build it once and share the buffers.
// Materials stay per copy, because selection highlighting tints a material's emissive.
const geometryCache = new Map<string, THREE.BufferGeometry>();

/** Same Blender geometry as the GLB, available immediately for collision and framing. */
/**
 * Far away an asset is drawn as its own geometry merged into one mesh (environment/obstacles/far-proxy.ts): the same look for one
 * draw call instead of one per material. Not for moving parts (a rotor, a boom), vehicles, or small street furniture that is
 * either close or hidden.
 */
const NO_FAR_PROXY = new Set<LandscapeAsset>(['RepairBoom', 'TurbineRotor', 'WindTurbineTower', 'FireTruck', 'RepairTruck', 'Airplane',
    'StreetLamp', 'Bench', 'CafeTable', 'Windsock']);

export function createLandscapeAsset(name: LandscapeAsset): THREE.Group {
    const kit = kitOf(name);
    const group = setCommonMeta(new THREE.Group(), labels[name]);
    if (kit === yardKit) return createYardAsset(name as 'StreetLamp' | 'Bench', group);
    if (kit === streetKit) {
        createStreetAsset(name as StreetAsset, group);
        if (name === 'BusStop') {
            // The canopy flag faces the road; the kerbside sign faces approaching traffic.
            const sign = createStreetAsset('SignBusStop');
            sign.name = 'SignBusStop';
            sign.position.set(2.3, -1.15, 0);
            sign.rotation.z = Math.PI / 2;
            group.add(sign);
        }
        if (!NO_FAR_PROXY.has(name)) attachFarProxy(group, undefined, `landscape:${name}`);
        return group;
    }
    const parts = (kit.assets as Record<string, Array<{ material: string; position: number[]; normal: number[]; index: number[] }>>)[name];
    if (kit === (civicKit as unknown as Kit)) {
        addCivicMeshes(group, name, parts, civicKit.materials as Record<string, { color: number[]; roughness: number; metalness: number }>);
        if (!NO_FAR_PROXY.has(name)) attachFarProxy(group, undefined, `landscape:${name}`);
        return group;
    }
    for (const [partIndex, part] of parts.entries()) {
        const config = (kit.materials as Record<string, { color: number[]; roughness: number; metalness: number; emission?: number }>)[part.material];
        const cacheKey = `${name}:${partIndex}`;
        let geometry = geometryCache.get(cacheKey);
        if (!geometry) {
            geometry = new THREE.BufferGeometry();
            geometry.setAttribute('position', new THREE.Float32BufferAttribute(part.position, 3));
            geometry.setAttribute('normal', new THREE.Float32BufferAttribute(part.normal, 3));
            geometry.setIndex(part.index);
            geometry.computeBoundingBox(); geometry.computeBoundingSphere();
            geometryCache.set(cacheKey, geometry);
        }
        const color = new THREE.Color().setRGB(config.color[0], config.color[1], config.color[2], THREE.LinearSRGBColorSpace);
        // Flat windows of the civic kit glow at night like the other windows (world/atmosphere.ts matches the name).
        const materialName = part.material === 'glass_lit' ? 'Окно' : part.material;
        // Lamps and beacons (lights_*) glow; the emissive is reset by selection highlighting only while selected.
        const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ name: materialName, color, roughness: config.roughness, metalness: config.metalness,
            emissive: config.emission ? color : 0x000000, emissiveIntensity: config.emission ?? 1 }));
        mesh.castShadow = true; mesh.receiveShadow = true;
        group.add(mesh);
    }
    if (!NO_FAR_PROXY.has(name)) attachFarProxy(group, undefined, `landscape:${name}`);
    return group;
}

/**
 * A civic building has up to 20 materials; one mesh each would cost the map hundreds of draw calls. Everything opaque is one mesh
 * with the material colours in the vertices; the lit windows ("Окно", they glow at night) and the dark glass stay their own meshes.
 */
type Part = { material: string; position: number[]; normal: number[]; index: number[] };
type MaterialSpec = { color: number[]; roughness: number; metalness: number };
const civicCache = new Map<string, Array<{ geometry: THREE.BufferGeometry; name: string; color: THREE.Color; roughness: number; metalness: number; vertexColors: boolean }>>();
function addCivicMeshes(group: THREE.Group, name: string, parts: Part[], materials: Record<string, MaterialSpec>): void {
    let batches = civicCache.get(name);
    if (!batches) {
        const groups = new Map<string, Part[]>();
        for (const part of parts) {
            const key = part.material === 'glass_lit' || part.material === 'glass_dark' ? part.material : 'opaque';
            groups.set(key, [...(groups.get(key) ?? []), part]);
        }
        batches = [];
        for (const [key, list] of groups) {
            const position: number[] = [], normal: number[] = [], color: number[] = [];
            let roughness = 0, metalness = 0, count = 0;
            for (const part of list) {
                const spec = materials[part.material];
                for (const i of part.index) {
                    position.push(part.position[i * 3], part.position[i * 3 + 1], part.position[i * 3 + 2]);
                    normal.push(part.normal[i * 3], part.normal[i * 3 + 1], part.normal[i * 3 + 2]);
                    color.push(spec.color[0], spec.color[1], spec.color[2]);
                }
                roughness += spec.roughness * part.index.length; metalness += spec.metalness * part.index.length; count += part.index.length;
            }
            const geometry = new THREE.BufferGeometry();
            geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
            geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
            const opaque = key === 'opaque';
            if (opaque) geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
            geometry.computeBoundingBox(); geometry.computeBoundingSphere();
            const spec = materials[list[0].material];
            batches.push({
                geometry, name: key === 'glass_lit' ? 'Окно' : key === 'glass_dark' ? 'glass_dark' : 'civic',
                color: opaque ? new THREE.Color(1, 1, 1) : new THREE.Color().setRGB(spec.color[0], spec.color[1], spec.color[2], THREE.LinearSRGBColorSpace),
                roughness: roughness / count, metalness: metalness / count, vertexColors: opaque
            });
        }
        civicCache.set(name, batches);
    }
    for (const b of batches) {
        const mesh = new THREE.Mesh(b.geometry, new THREE.MeshStandardMaterial({ name: b.name, color: b.color, roughness: b.roughness, metalness: b.metalness, vertexColors: b.vertexColors }));
        mesh.castShadow = true; mesh.receiveShadow = true;
        group.add(mesh);
    }
}
