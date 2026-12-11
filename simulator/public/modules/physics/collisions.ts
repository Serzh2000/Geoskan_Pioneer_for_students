import * as THREE from 'three';
import { solidMaps, mapCollision } from '../environment/kudrovo/spatial.js';
import { IndexedLandscape } from '../environment/kudrovo/tiles.js';
import { simClock } from './sim-clock.js';
import type { WorldSolid } from '../world/runtime.js';
import { distanceToWater, trainingHeightAt } from '../environment/training/world-plan.js';
import type { TrainingLayout } from '../environment/training/layout.js';
import type { DroneModelId } from '../core/drone-models.js';
import {
    COLLISION_SAMPLE_STEP,
    droneCollisionClearance,
    type DroneCollisionClearance,
    NON_COLLIDABLE_TYPES
} from './constants.js';
import { OBJECT_TYPE } from '../shared/object-types.js';
import {
    GATE_RING_CENTER_HEIGHT,
    GATE_RING_RADIUS,
    GATE_RING_TUBE_RADIUS,
    GATE_STAND_RADIUS
} from '../shared/gate-geometry.js';
import {
    clampFpvCubeHeight,
    fpvCubeFrameCentre,
    FPV_CUBE_FRAMES,
    FPV_CUBE_FRAME_SIZE,
    FPV_CUBE_FRAME_THICKNESS,
    FPV_CUBE_LEG_INSET,
    FPV_CUBE_LEG_RADIUS,
    FPV_CUBE_OPENING
} from '../shared/fpv-cube-geometry.js';

function shouldSkipCollisionForObject(obj: THREE.Object3D) {
    const type = String(obj.userData?.type || obj.name || '');
    return NON_COLLIDABLE_TYPES.has(type);
}

function isGateObject(obj: THREE.Object3D | null | undefined) {
    return String(obj?.userData?.type || obj?.name || '') === OBJECT_TYPE.GATE;
}

function isFpvCubeObject(obj: THREE.Object3D | null | undefined) {
    return String(obj?.userData?.type || obj?.name || '') === OBJECT_TYPE.FPV_CUBE;
}

export function sampleSegmentPoints(start: THREE.Vector3, end: THREE.Vector3) {
    const distance = start.distanceTo(end);
    const steps = Math.max(1, Math.ceil(distance / COLLISION_SAMPLE_STEP));
    const samples: THREE.Vector3[] = [];
    for (let i = 0; i <= steps; i++) {
        samples.push(start.clone().lerp(end, i / steps));
    }
    return samples;
}

function intersectsExpandedBox(box: THREE.Box3, samples: THREE.Vector3[], reach: number) {
    const expanded = box.clone().expandByScalar(reach);
    return samples.some((sample) => expanded.containsPoint(sample));
}

function capsuleDistanceToPoint(point: THREE.Vector3, start: THREE.Vector3, end: THREE.Vector3) {
    const segment = end.clone().sub(start);
    const lengthSq = segment.lengthSq();
    if (lengthSq < 1e-6) return point.distanceTo(start);
    const t = THREE.MathUtils.clamp(point.clone().sub(start).dot(segment) / lengthSq, 0, 1);
    return point.distanceTo(start.clone().add(segment.multiplyScalar(t)));
}

function localReach(obj: THREE.Object3D, reach: number): number {
    const scale = obj.getWorldScale(new THREE.Vector3());
    return reach / Math.max(.001, Math.min(Math.abs(scale.x), Math.abs(scale.y), Math.abs(scale.z)));
}

function gateStand(y0: number, y1: number) {
    const start = new THREE.Vector3(0, y0, 0.46);
    const end = new THREE.Vector3(0, y1, 0.46);
    return {
        geometry: new THREE.CapsuleGeometry(GATE_STAND_RADIUS, y1 - y0, 6, 12).translate(0, (y0 + y1) / 2, 0.46),
        distance: (point: THREE.Vector3) => capsuleDistanceToPoint(point, start, end) - GATE_STAND_RADIUS
    };
}

const gateParts = [
    gateStand(-1.13, -0.21),
    gateStand(0.21, 1.13),
    {
        geometry: new THREE.TorusGeometry(GATE_RING_RADIUS, GATE_RING_TUBE_RADIUS, 16, 80)
            .rotateY(Math.PI / 2).translate(0, 0, GATE_RING_CENTER_HEIGHT),
        distance(point: THREE.Vector3) {
            const radial = Math.hypot(point.y, point.z - GATE_RING_CENTER_HEIGHT);
            return Math.hypot(radial - GATE_RING_RADIUS, point.x) - GATE_RING_TUBE_RADIUS;
        }
    }
];
const gateTriangle = new THREE.Triangle();
const nearestGatePoint = new THREE.Vector3();
const gateLocalPoint = new THREE.Vector3();

function gateSurfaceWithin(point: THREE.Vector3, radiusSq: number, geometry: THREE.BufferGeometry, matrix: THREE.Matrix4) {
    const position = geometry.getAttribute('position');
    const index = geometry.getIndex()!;
    for (let i = 0; i < index.count; i += 3) {
        gateTriangle.a.fromBufferAttribute(position, index.getX(i)).applyMatrix4(matrix);
        gateTriangle.b.fromBufferAttribute(position, index.getX(i + 1)).applyMatrix4(matrix);
        gateTriangle.c.fromBufferAttribute(position, index.getX(i + 2)).applyMatrix4(matrix);
        gateTriangle.closestPointToPoint(point, nearestGatePoint);
        if (nearestGatePoint.distanceToSquared(point) <= radiusSq) return true;
    }
    return false;
}

function gateHasCollision(gate: THREE.Object3D, samples: THREE.Vector3[], radius: number) {
    const matrix = gate.matrixWorld;
    const inverse = new THREE.Matrix4().copy(matrix).invert();
    const e = inverse.elements;
    // The inverse linear transform bounds the search in local space, including sheared parents.
    const bound = Math.hypot(e[0], e[1], e[2], e[4], e[5], e[6], e[8], e[9], e[10]);
    for (const sample of samples) {
        gateLocalPoint.copy(sample).applyMatrix4(inverse);
        for (const part of gateParts) {
            if (bound > 0) {
                const distance = part.distance(gateLocalPoint);
                if (distance <= 0) return true;
                if (distance > radius * bound) continue;
            }
            if (gateSurfaceWithin(sample, radius ** 2, part.geometry, matrix)) return true;
        }
    }
    return false;
}

/**
 * The FPV cube is four fabric frames and a stand, hollow in between: a drone may fly through any of the four square
 * openings, but hits the border of a frame or a leg. Sample points are tested in the cube's own coordinates.
 */
function fpvCubeHasCollision(cube: THREE.Object3D, samples: THREE.Vector3[], radius: number) {
    const height = clampFpvCubeHeight(cube.userData?.fpvCubeHeight);
    const centre = fpvCubeFrameCentre(height);
    const half = FPV_CUBE_FRAME_SIZE / 2;
    const openHalf = FPV_CUBE_OPENING / 2;
    const reach = localReach(cube, radius);
    const legTop = centre - half;
    for (const sample of samples) {
        const local = cube.worldToLocal(sample.clone());
        for (const sx of [-1, 1]) {
            for (const sy of [-1, 1]) {
                const leg = capsuleDistanceToPoint(
                    local,
                    new THREE.Vector3(sx * FPV_CUBE_LEG_INSET, sy * FPV_CUBE_LEG_INSET, 0),
                    new THREE.Vector3(sx * FPV_CUBE_LEG_INSET, sy * FPV_CUBE_LEG_INSET, legTop)
                );
                if (leg <= FPV_CUBE_LEG_RADIUS + reach) return true;
            }
        }
        const v = local.z - centre;
        for (const frame of FPV_CUBE_FRAMES) {
            const across = frame.normal === 'y' ? local.y - frame.offset : local.x - frame.offset;
            if (Math.abs(across) > FPV_CUBE_FRAME_THICKNESS / 2 + reach) continue;
            const u = frame.normal === 'y' ? local.x : local.y;
            const inFrame = Math.abs(u) <= half + reach && Math.abs(v) <= half + reach;
            // The opening is open only where the drone fits: its radius is taken off every side.
            const throughOpening = Math.abs(u) < openHalf - reach && Math.abs(v) < openHalf - reach;
            if (inFrame && !throughOpening) return true;
        }
    }
    return false;
}

/**
 * Дом, который сам описал свою твёрдую форму (`userData.collisionBoxes`: коробки в его локальных координатах), проверяется по ним,
 * а не по габаритам мешей: у скатной крыши над карнизом нет невидимой стены. Масштаб и поворот учитывает worldToLocal.
 */
const localProbe = new THREE.Vector3();
function boxesHit(obj: THREE.Object3D, samples: THREE.Vector3[], radius: number): boolean {
    const boxes = obj.userData.collisionBoxes as Array<[number, number, number, number, number, number]>;
    const bounds = obj.userData.collisionBounds as number[] | undefined;
    const reach = localReach(obj, radius);
    for (const sample of samples) {
        localProbe.copy(sample); obj.worldToLocal(localProbe);
        if (bounds && (localProbe.x < bounds[0] - reach || localProbe.x > bounds[3] + reach || localProbe.y < bounds[1] - reach
            || localProbe.y > bounds[4] + reach || localProbe.z < bounds[2] - reach || localProbe.z > bounds[5] + reach)) continue;
        for (const b of boxes) {
            if (localProbe.x > b[0] - reach && localProbe.x < b[3] + reach && localProbe.y > b[1] - reach && localProbe.y < b[4] + reach
                && localProbe.z > b[2] - reach && localProbe.z < b[5] + reach) return true;
        }
    }
    return false;
}

type DroneFootprint = DroneModelId | DroneCollisionClearance;

function clearanceOf(footprint?: DroneFootprint): DroneCollisionClearance {
    return typeof footprint === 'object' ? footprint : droneCollisionClearance(footprint);
}

/** Первое тело живого мира (люди, машины), которого касается дрон на пути `samples`; радиус дрона учитывается. */
export function worldSolidHit(solids: readonly WorldSolid[], samples: THREE.Vector3[], footprint?: DroneFootprint) {
    const r = clearanceOf(footprint).wallRadius;
    for (const solid of solids) {
        const cos = Math.cos(solid.heading), sin = Math.sin(solid.heading);
        for (const sample of samples) {
            if (sample.z < solid.z0 - r || sample.z > solid.z1 + r) continue;
            const dx = sample.x - solid.x, dy = sample.y - solid.y;
            if (solid.round) {
                if (Math.hypot(dx, dy) < solid.halfLength + r) return solid;
            } else if (Math.abs(dx * cos + dy * sin) < solid.halfLength + r && Math.abs(-dx * sin + dy * cos) < solid.halfWidth + r) {
                return solid;
            }
        }
    }
    return null;
}

function streetActorsHit(map: IndexedLandscape, samples: THREE.Vector3[], footprint: DroneCollisionClearance) {
    if (!map.streetSolidsNear) return false;
    const inverse = new THREE.Matrix4().copy(map.matrixWorld).invert();
    const localSamples = samples.map(sample => sample.clone().applyMatrix4(inverse));
    const { min, max } = new THREE.Box3().setFromPoints(localSamples);
    const reach = localReach(map, footprint.wallRadius);
    // Kudrovo street actors are people and passenger vehicles at road level.
    if (min.z > 3 + reach || max.z < -reach) return false;
    const radius = Math.max(max.x - min.x, max.y - min.y) / 2 + reach;
    const solids: WorldSolid[] = [];
    map.streetSolidsNear(simClock(), (min.x + max.x) / 2, (min.y + max.y) / 2, radius, solids);
    return worldSolidHit(solids, localSamples, { ...footprint, wallRadius: reach }) !== null;
}

const sweptBounds = new THREE.Box3(), propBounds = new THREE.Box3();

/** ignore - меш, который не считается препятствием (опора, с которой дрон взлетает). */
export function obstacleHasCollision(obj: THREE.Object3D, samples: THREE.Vector3[], ignore: THREE.Object3D | null = null, footprint?: DroneFootprint) {
    if (!samples.length) return false;
    const clearance = clearanceOf(footprint);
    sweptBounds.setFromPoints(samples).expandByScalar(Math.max(clearance.radius, clearance.wallRadius));
    obj.updateWorldMatrix(true, false);
    return meshesHit(obj, samples, ignore, clearance);
}

/** Presets can contain custom solids and non-collidable pads at any depth. */
function meshesHit(node: THREE.Object3D, samples: THREE.Vector3[], ignore: THREE.Object3D | null, footprint: DroneCollisionClearance): boolean {
    if (node === ignore || node.userData.collidable === false) return false;
    if (!node.visible && !node.userData.lodHidden && !node.parent?.userData.lodFar &&
        !(node.userData.lodDetail === true && node.parent?.userData.lodDetailOn === false)) return false;
    const bounds = node.userData.collisionBounds as number[] | undefined;
    if (bounds) {
        propBounds.min.fromArray(bounds);
        propBounds.max.fromArray(bounds, 3);
        if (!propBounds.applyMatrix4(node.matrixWorld).intersectsBox(sweptBounds)) return false;
    }
    const indexed = solidMaps.get(node);
    if (indexed) {
        if (mapCollision(node, indexed, samples, footprint.wallRadius, ignore)) return true;
        if (node instanceof IndexedLandscape) {
            for (const section of node.streamedSections) {
                if (meshesHit(section, samples, ignore, footprint)) return true;
            }
            return streetActorsHit(node, samples, footprint);
        }
        return false;
    }
    if (isGateObject(node)) return gateHasCollision(node, samples, footprint.radius);
    if (isFpvCubeObject(node)) return fpvCubeHasCollision(node, samples, footprint.radius);
    if (shouldSkipCollisionForObject(node)) return false;
    if (node.userData.collisionBoxes) return boxesHit(node, samples, footprint.wallRadius);
    if ((node as THREE.Mesh).isMesh && meshBlocks(node as THREE.Mesh, samples, footprint.wallRadius)) return true;
    for (const child of node.children) {
        child.updateWorldMatrix(false, false);
        if (meshesHit(child, samples, ignore, footprint)) return true;
    }
    return false;
}

// Anything that doesn't rise above this is ground markings (marker sheets,
// marker maps, decals): something to land on, not to crash into. Hitting
// the ground itself is handled by the ground-impact physics.
const FLAT_SURFACE_MAX_TOP = 0.08;
// Насколько дрон должен уйти в склон, чтобы это было столкновением, а не касанием земли.
const TERRAIN_PENETRATION = 0.05;
// Крона начинается на этой доле высоты дерева; ниже неё проходит только ствол.
const TREE_CANOPY_BASE = 0.3;
const TREE_TRUNK_RADIUS = 0.25;

function meshBlocks(mesh: THREE.Mesh, samples: THREE.Vector3[], reach: number): boolean {
    if (mesh.userData.trainingGround) {
        const layout = mesh.userData.trainingGround as TrainingLayout;
        const radius = localReach(mesh, reach);
        return samples.some(sample => {
            const local = mesh.worldToLocal(sample.clone());
            if (Math.max(Math.abs(local.x), Math.abs(local.y)) > layout.size / 2) return false;
            if (distanceToWater(layout, local) === 0 && local.z < radius) return true;
            // Рельеф - это земля: касание сверху решает физика земли (physics/ground.ts,
            // посадка или жёсткий удар). Препятствие - только склон, в который дрон влетел.
            const height = trainingHeightAt(layout, local.x, local.y);
            return height > FLAT_SURFACE_MAX_TOP && local.z < height - TERRAIN_PENETRATION;
        });
    }
    if (mesh.userData.trainingTrees) {
        const trees = mesh.userData.trainingTrees as Array<{ x: number; y: number; z: number; radius: number; height: number;
            variant?: number; trunkRadius?: number; canopyBase?: number }>;
        const instances = mesh as THREE.InstancedMesh;
        const count = instances.isInstancedMesh ? Math.min(instances.count, trees.length) : trees.length;
        if (count === 0) return false;
        const radius = localReach(mesh, reach);
        return samples.some(sample => {
            const local = mesh.worldToLocal(sample.clone());
            for (let i = 0; i < count; i++) {
                const tree = trees[i];
                if (local.z < tree.z - radius || local.z > tree.z + tree.height + radius) continue;
                // Под кроной - только ствол: цилиндр радиуса кроны от самой земли был невидимой стеной под деревом. Кусты (4) без ствола.
                const canopyBase = tree.canopyBase === undefined ? tree.height * TREE_CANOPY_BASE : tree.canopyBase - radius;
                const underCanopy = tree.variant !== 4 && local.z - tree.z < canopyBase;
                const reach = underCanopy ? tree.trunkRadius ?? Math.min(tree.radius, TREE_TRUNK_RADIUS) : tree.radius;
                if (Math.hypot(local.x - tree.x, local.y - tree.y) <= reach + radius) return true;
            }
            return false;
        });
    }
    const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    if (material && 'opacity' in material && material.opacity !== undefined && material.opacity < 0.2) return false;
    const box = new THREE.Box3().setFromObject(mesh);
    if (box.isEmpty() || box.max.z <= FLAT_SURFACE_MAX_TOP) return false;
    return intersectsExpandedBox(box, samples, reach);
}
