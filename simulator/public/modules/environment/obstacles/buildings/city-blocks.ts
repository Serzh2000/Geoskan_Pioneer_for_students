import * as THREE from 'three';
import kit from '../../../../assets/models/props/housing-ru-v1.mesh.json';
import { attachFarProxy } from '../far-proxy.js';
import { setCommonMeta } from '../utils.js';
import { BLOCK_SPECS, HOUSE_SPECS, ROOF_COLORS, blockSize, type BlockStyle, type HouseStyle } from './city-specs.js';

const BLOCK_PREFIX = { panel: 'Panel', brick: 'Brick', modern: 'Modern', stalin: 'Stalin', tower: 'Tower' } as const satisfies Record<BlockStyle, keyof typeof kit.meta>;
const HOUSE_PREFIX = { gable: 'Gable', hip: 'Hip', 'two-storey': 'TwoStorey', flat: 'Flat' } as const satisfies Record<HouseStyle, string>;
const FLAT_ROOF_COLORS = { panel: 0x4a4f54, modern: 0x5a6068, tower: 0x50565c };
const PLINTH = .45;
const FLOOR_VARIANTS = ['A', 'B', 'C'] as const;

type MaterialName = keyof typeof kit.materials;
interface Buffers { position: number[]; normal: number[]; index: number[] }
interface Part extends Buffers { material: MaterialName }
interface Placement { name: string; x: number; z: number }
type CollisionBox = [number, number, number, number, number, number];
interface Building {
    geometries: Map<MaterialName, THREE.BufferGeometry>;
    boxes: CollisionBox[];
    height: number;
}
const assets = kit.assets as Record<string, Part[]>;
const collision = kit.collision as Record<string, number[][]>;
const cache = new Map<string, Building>();

/** Начало секции на левом торце. Вход обращён в −Y, ось Z направлена вверх. */
function* blockModules(style: BlockStyle, floors: number, sections: number, seed: number): Generator<Placement> {
    const prefix = BLOCK_PREFIX[style];
    const { sectionW, floorH } = kit.meta[prefix];
    const pitched = style === 'brick' || style === 'stalin';

    for (let section = 0; section < sections; section++) {
        const x = (section - sections / 2) * sectionW;
        const part = (suffix: string, z: number): Placement => ({ name: `${prefix}_${suffix}`, x, z });
        const left = section === 0, right = section === sections - 1;
        const ends: Array<'L' | 'R'> = [];
        if (left) ends.push('L');
        if (right) ends.push('R');

        yield part('Ground', 0);
        for (const end of ends) yield part(`EndGround${end}`, 0);
        for (let level = 1; level < floors; level++) {
            const z = PLINTH + level * floorH;
            const top = level === floors - 1 && (style === 'modern' || style === 'tower');
            const variant = FLOOR_VARIANTS[(seed + level + section + Math.floor(level / 3)) % FLOOR_VARIANTS.length];
            yield part(top ? 'Top' : `Floor${variant}`, z);
            // У Tower_Top оба торца уже входят в модуль.
            if (!top || style === 'modern') {
                for (const end of ends) yield part(top ? `EndTop${end}` : `End${end}`, z);
            }
        }

        const z = PLINTH + floors * floorH;
        if (pitched) {
            let roof = sections === 1 ? 'RoofSolo' : left ? 'RoofEndL' : right ? 'RoofEndR' : 'RoofMid';
            if (style === 'stalin' && section === Math.floor((sections - 1) / 2)) {
                if (roof === 'RoofMid') roof = 'RoofMidPediment';
                else yield part('Pediment', z);
            }
            yield part(roof, z);
        } else {
            yield part('Roof', z);
            for (const end of ends) yield part(`EndRoofBand${end}`, z);
        }
    }
}

function buildModules(modules: Iterable<Placement>): Building {
    const buffers = new Map<MaterialName, Buffers>();
    const boxes: CollisionBox[] = [];

    for (const { name, x, z } of modules) {
        for (const part of assets[name]) {
            let buffer = buffers.get(part.material);
            if (!buffer) {
                buffer = { position: [], normal: [], index: [] };
                buffers.set(part.material, buffer);
            }

            const vertexOffset = buffer.position.length / 3;
            for (let i = 0; i < part.position.length; i += 3) {
                buffer.position.push(part.position[i] + x, part.position[i + 1], part.position[i + 2] + z);
            }
            buffer.normal.push(...part.normal);
            for (const index of part.index) buffer.index.push(index + vertexOffset);
        }
        for (const [x0, y0, z0, x1, y1, z1] of collision[name]) {
            boxes.push([x0 + x, y0, z0 + z, x1 + x, y1, z1 + z]);
        }
    }

    const geometries = new Map<MaterialName, THREE.BufferGeometry>();
    let height = 0;
    for (const [material, buffer] of buffers) {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(buffer.position, 3));
        geometry.setAttribute('normal', new THREE.Float32BufferAttribute(buffer.normal, 3));
        geometry.setIndex(buffer.index);
        geometry.computeBoundingBox();
        geometry.computeBoundingSphere();
        height = Math.max(height, geometry.boundingBox!.max.z);
        geometries.set(material, geometry);
    }
    return { geometries, boxes, height };
}

function assemble(label: string, radius: number, key: string, modules: Iterable<Placement>,
    color: number, roofColor: number, extra: Record<string, unknown>): THREE.Group {
    let built = cache.get(key);
    if (!built) {
        built = buildModules(modules);
        cache.set(key, built);
    }

    const group = setCommonMeta(new THREE.Group(), label, {
        collidableRadius: radius, collisionBoxes: built.boxes, buildingHeight: built.height, bodyColor: color, ...extra
    });
    for (const [slot, geometry] of built.geometries) {
        const { color: rgb, roughness, metalness } = kit.materials[slot];
        const name = slot === 'glass_lit' ? 'Окно' : slot === 'glass_dark' ? 'Стекло' : slot;
        const tint = slot === 'wall' ? new THREE.Color(color) : slot === 'roof' ? new THREE.Color(roofColor)
            : new THREE.Color().setRGB(rgb[0], rgb[1], rgb[2], THREE.LinearSRGBColorSpace);
        const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ name, color: tint, roughness, metalness }));
        mesh.name = slot;
        mesh.castShadow = slot !== 'glass_lit' && slot !== 'glass_dark';
        mesh.receiveShadow = true;
        mesh.userData.batchedShell = true;
        group.add(mesh);
    }
    attachFarProxy(group, { color, amount: .85 }, key);
    return group;
}

/** Многоквартирный дом из секций Blender, с этажностью и числом секций в пределах стиля. */
export function createCityBlockMesh(options: { variant?: number; floors?: number; color?: number; seed?: number; sections?: number } = {}): THREE.Group {
    const spec = BLOCK_SPECS[Math.abs(Math.trunc(options.variant ?? 0)) % BLOCK_SPECS.length];
    const floors = Math.round(Math.min(spec.maxFloors, Math.max(spec.minFloors, options.floors ?? spec.minFloors)));
    const color = options.color ?? spec.palette[0], seed = (options.seed ?? 1) >>> 0;
    const { width, radius } = blockSize(spec, options.sections ?? 1);
    const sections = Math.round(width / spec.width);
    const roof = spec.style === 'brick' ? ROOF_COLORS[seed % ROOF_COLORS.length]
        : spec.style === 'stalin' ? 0x56695a : FLAT_ROOF_COLORS[spec.style];
    const key = `b:${spec.style}:${floors}:${sections}:${color}:${seed}`;
    return assemble(spec.label, radius, key, blockModules(spec.style, floors, sections, seed), color, roof, {
        floors, sections, buildingStyle: spec.style, footprint: [width, spec.depth]
    });
}

/** Частный дом уже экспортирован целиком с началом координат в центре основания. */
export function createCityHouseMesh(options: { variant?: number; color?: number; roofColor?: number; seed?: number } = {}): THREE.Group {
    const spec = HOUSE_SPECS[Math.abs(Math.trunc(options.variant ?? 0)) % HOUSE_SPECS.length];
    const color = options.color ?? spec.palette[0], roof = options.roofColor ?? ROOF_COLORS[0], seed = (options.seed ?? 1) >>> 0;
    const name = `${HOUSE_PREFIX[spec.style]}_${seed % 2 ? 'B' : 'A'}`;
    const key = `h:${spec.style}:${color}:${roof}:${seed}`;
    return assemble(spec.label, spec.radius, key, [{ name, x: 0, z: 0 }], color, roof, {
        floors: spec.floors, buildingStyle: spec.style, footprint: [spec.width, spec.depth]
    });
}
