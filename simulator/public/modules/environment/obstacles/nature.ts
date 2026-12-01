import * as THREE from 'three';
import { setCommonMeta, applyShadows } from './utils.js';
import { createParkBenchMesh, createParkLampMesh, createParkPlanterMesh } from './park-props.js';
import { createRuTreeMesh } from './trees-ru.js';

const foliage = (color: number) => new THREE.MeshStandardMaterial({ color, roughness: 0.94 });
const noise = (i: number) => { const n = Math.sin(i * 127.1 + 13.7) * 43758.5453; return n - Math.floor(n); };

/** A shrub from the Blender tree kit (obstacles/trees-ru.ts); about 0.9 × 0.6 m at scale 1. */
export function createBushMesh(scale = 1) {
    const group = createRuTreeMesh('Shrub');
    group.scale.setScalar(scale * .7);
    return group;
}

export function createHillMesh() {
    const group = setCommonMeta(new THREE.Group(), 'Холм', { collidableRadius: 2.6 });
    const radius = 2.4;
    const points: THREE.Vector2[] = [];
    for (let i = 24; i >= 0; i--) {
        const t = i / 24;
        points.push(new THREE.Vector2(t * radius, 1.3 * (Math.cos(t * Math.PI) + 1) / 2));
    }
    const geometry = new THREE.LatheGeometry(points, 48);
    const position = geometry.attributes.position;
    const colors: number[] = [];
    const low = new THREE.Color(0x758064), high = new THREE.Color(0x92967a);
    for (let i = 0; i < position.count; i++) {
        const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
        const angle = Math.atan2(z, x);
        const distortion = 1 + 0.06 * Math.cos(3 * angle) + 0.04 * Math.sin(5 * angle);
        position.setX(i, x * distortion); position.setZ(i, z * distortion);
        const c = low.clone().lerp(high, Math.min(1, y / 1.3 * 0.7 + 0.15 * Math.sin(x * 5) * Math.cos(z * 4)));
        colors.push(c.r, c.g, c.b);
    }
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.computeVertexNormals();
    const mound = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
    mound.rotation.x = Math.PI / 2;
    group.add(mound);
    // Small vegetation accents; no hundreds of individual grass draw calls.
    for (let i = 0; i < 7; i++) {
        const angle = i * 2.4, r = 1.3 + noise(i) * 0.65;
        const distortion = 1 + 0.06 * Math.cos(-3 * angle) + 0.04 * Math.sin(-5 * angle);
        const t = Math.min(1, r / distortion / radius);
        const bush = createBushMesh(0.5 + noise(i + 20) * 0.4);
        bush.position.set(Math.cos(angle) * r, Math.sin(angle) * r, 1.3 * (Math.cos(t * Math.PI) + 1) / 2);
        group.add(bush);
    }
    applyShadows(group);
    return group;
}

/** A spruce from the Blender tree kit, about 2.1 m. */
export function createFirTreeMesh() {
    return setCommonMeta(createRuTreeMesh('Spruce'), 'Ель', { collidableRadius: 0.5 });
}

/** A broad leafy tree (maple) from the Blender tree kit, about 1.8 m at scale 1. */
export function createTreeMesh(scale = 1) {
    const group = setCommonMeta(createRuTreeMesh('Maple'), 'Дерево', { collidableRadius: 0.7 * scale });
    group.scale.setScalar(scale);
    return group;
}

export function createParkPatch(width: number, depth: number) {
    const group = setCommonMeta(new THREE.Group(), 'Парк', { collidableRadius: Math.max(width, depth) / 2 });
    const base = new THREE.Mesh(new THREE.BoxGeometry(width + 0.18, depth + 0.18, 0.06), foliage(0x999e90));
    base.position.z = 0.03; group.add(base);
    const grass = new THREE.Mesh(new THREE.BoxGeometry(width, depth, 0.065), foliage(0x788668));
    grass.position.z = 0.035; group.add(grass);

    const propZ = 0.067;
    const planter = createParkPlanterMesh();
    planter.position.set(0, 0, propZ);
    group.add(planter);

    const bench = createParkBenchMesh();
    bench.position.set(0, -depth * 0.38, propZ);
    group.add(bench);

    const lampA = createParkLampMesh();
    lampA.position.set(-width * 0.44, depth * 0.42, propZ);
    group.add(lampA);

    const lampB = createParkLampMesh();
    lampB.position.set(width * 0.44, -depth * 0.42, propZ);
    group.add(lampB);

    applyShadows(group);
    return group;
}
