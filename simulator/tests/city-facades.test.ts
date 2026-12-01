import * as THREE from 'three';
import kit from '../public/assets/models/props/housing-ru-v1.mesh.json';
import { createCityBlockMesh, createCityHouseMesh } from '../public/modules/environment/obstacles/buildings/city-blocks.js';
import { BLOCK_SPECS, HOUSE_SPECS, blockHalfExtents, blockSize, type BlockStyle } from '../public/modules/environment/obstacles/buildings/city-specs.js';
import { boundsOf, collectParts } from '../public/modules/environment/obstacles/far-proxy.js';

// Each row gives the seed-7 triangle counts at min/max floors for one and max sections.
const BLOCK_TRIANGLES: Record<BlockStyle, [[number, number], [number, number]]> = {
    panel: [[1292, 2112], [4568, 7572]],
    brick: [[1310, 2604], [3262, 6472]],
    modern: [[1418, 2746], [3998, 7838]],
    stalin: [[1619, 2971], [4587, 8635]],
    tower: [[3292, 4352], [3292, 4352]]
};
const HOUSE_MODULES = [
    ['Gable_A', 'Gable_B', 600, 744],
    ['Hip_A', 'Hip_B', 554, 554],
    ['TwoStorey_A', 'TwoStorey_B', 538, 542],
    ['Flat_A', 'Flat_B', 314, 312]
] as const;

type Parts = ReturnType<typeof collectParts>;

function forEachTriangle(parts: Parts, visit: (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => void) {
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (const { mesh, matrix } of parts) {
        const position = mesh.geometry.getAttribute('position'), index = mesh.geometry.getIndex()!;
        for (let i = 0; i < index.count; i += 3) {
            a.fromBufferAttribute(position, index.getX(i)).applyMatrix4(matrix);
            b.fromBufferAttribute(position, index.getX(i + 1)).applyMatrix4(matrix);
            c.fromBufferAttribute(position, index.getX(i + 2)).applyMatrix4(matrix);
            visit(a, b, c);
        }
    }
}

function expectColliderCoverage(parts: Parts, boxes: number[][]) {
    const limitSquared = .2 ** 2;
    const sample = new THREE.Vector3();
    const check = ({ x, y, z }: THREE.Vector3) => {
        for (const [x0, y0, z0, x1, y1, z1] of boxes) {
            const dx = Math.max(x0 - x, 0, x - x1), dy = Math.max(y0 - y, 0, y - y1), dz = Math.max(z0 - z, 0, z - z1);
            if (dx * dx + dy * dy + dz * dz <= limitSquared) return;
        }
        throw new Error(`No collider within 0.2 m of (${x}, ${y}, ${z})`);
    };
    forEachTriangle(parts, (a, b, c) => {
        check(a); check(b); check(c);
        check(sample.copy(a).lerp(b, .5));
        check(sample.copy(b).lerp(c, .5));
        check(sample.copy(c).lerp(a, .5));
        check(sample.copy(a).add(b).add(c).multiplyScalar(1 / 3));
    });
}

function expectOpenSeam(parts: Parts, x: number) {
    const left = new Set<string>(), right = new Set<string>();
    const onPlane = (p: THREE.Vector3) => Math.abs(p.x - x) < 1e-5;
    const yz = (p: THREE.Vector3) => `${Math.round(p.y * 1e4)},${Math.round(p.z * 1e4)}`;
    forEachTriangle(parts, (a, b, c) => {
        const corners = [a, b, c];
        const edge = corners.filter(onPlane);
        if (edge.length === 3) throw new Error(`Internal end face at x=${x}`);
        if (edge.length !== 2) return;
        const opposite = corners.find(p => !onPlane(p))!;
        (opposite.x < x ? left : right).add(edge.map(yz).sort().join('|'));
    });
    expect(left.size).toBeGreaterThan(0);
    expect(right).toEqual(left);
}

function material(parts: Parts, name: string): THREE.MeshStandardMaterial {
    return parts.find(part => part.mesh.name === name)!.mesh.material as THREE.MeshStandardMaterial;
}

describe('Blender housing modules', () => {
    it.each(BLOCK_SPECS.map((spec, variant) => [spec.style, variant] as const))('%s fits the layout, triangle budget and colliders', (style, variant) => {
        const spec = BLOCK_SPECS[variant];
        for (const sections of new Set([1, spec.maxSections])) {
            const expected = BLOCK_TRIANGLES[style][sections === 1 ? 0 : 1];
            for (const [i, floors] of [spec.minFloors, spec.maxFloors].entries()) {
                const building = createCityBlockMesh({ variant, sections, floors, seed: 7 });
                const parts = collectParts(building), bounds = boundsOf(parts);
                const { hw, hd } = blockHalfExtents(spec, sections), { width, radius } = blockSize(spec, sections);
                expect(building.userData).toMatchObject({ footprint: [width, spec.depth], collidableRadius: radius, floors, sections });
                expect(building.userData.buildingHeight).toBe(bounds.max.z);
                expect(bounds.min.z).toBeCloseTo(-.25);
                expect(bounds.max.z).toBeGreaterThan(.45 + floors * spec.floorHeight);
                expect(Math.max(-bounds.min.x, bounds.max.x)).toBeLessThanOrEqual(hw + 1e-5);
                expect(Math.max(-bounds.min.y, bounds.max.y)).toBeLessThanOrEqual(hd + 1e-5);
                expect(parts.reduce((total, part) => total + part.triangles, 0)).toBe(expected[i]);
                expect(new Set(parts.map(part => part.mesh.material)).size).toBe(parts.length);
                expect(new Set(parts.map(part => part.mesh.name)).size).toBe(parts.length);
                expectColliderCoverage(parts, building.userData.collisionBoxes);
            }
        }
    });

    it.each(BLOCK_SPECS.flatMap((spec, variant) => spec.maxSections > 1 ? [[spec.style, variant] as const] : []))(
        '%s has matching open section joints through the roof', (_, variant) => {
            const spec = BLOCK_SPECS[variant], floors = spec.minFloors;
            for (let sections = 2; sections <= spec.maxSections; sections++) {
                const parts = collectParts(createCityBlockMesh({ variant, floors, sections, seed: 7 }));
                for (let i = 1; i < sections; i++) expectOpenSeam(parts, (i - sections / 2) * spec.width);
            }
        }
    );

    it.each(HOUSE_SPECS.map((spec, variant) => [spec.style, variant] as const))('%s assembles both private house variants', (_, variant) => {
        const spec = HOUSE_SPECS[variant];
        const [a, b, trianglesA, trianglesB] = HOUSE_MODULES[variant];
        const color = spec.palette[1], roofColor = 0x6a4539;
        for (const [name, triangles, seed] of [[a, trianglesA, 0], [b, trianglesB, 1]] as const) {
            const house = createCityHouseMesh({ variant, color, roofColor, seed });
            const parts = collectParts(house);
            expect(house.userData).toMatchObject({ footprint: [spec.width, spec.depth], collidableRadius: spec.radius, floors: spec.floors, bodyColor: color });
            expect(parts.reduce((total, part) => total + part.triangles, 0)).toBe(triangles);
            expect(house.userData.collisionBoxes).toEqual(kit.collision[name]);
            expectColliderCoverage(parts, house.userData.collisionBoxes);
            expect(material(parts, 'wall').color.getHex()).toBe(color);
            expect(material(parts, 'roof').color.getHex()).toBe(roofColor);
            expect(material(parts, 'glass_lit').name).toBe('Окно');
            expect(material(parts, 'glass_dark').name).toBe('Стекло');
        }
    });

    it('shares buffers for equal options and selects floor and house modules deterministically by seed', () => {
        const block = { variant: 0, sections: 3, floors: 7, seed: 7 };
        const a = collectParts(createCityBlockMesh(block));
        const b = collectParts(createCityBlockMesh(block));
        const recolored = collectParts(createCityBlockMesh({ ...block, color: BLOCK_SPECS[0].palette[1] }));
        const otherSeed = collectParts(createCityBlockMesh({ ...block, seed: 8 }));
        const positions = (parts: Parts, name: string) => parts.find(part => part.mesh.name === name)!.mesh.geometry.getAttribute('position').array;
        for (const [i, part] of a.entries()) {
            expect(part.mesh.geometry).toBe(b[i].mesh.geometry);
            expect(part.mesh.material).not.toBe(b[i].mesh.material);
        }
        expect(positions(a, 'glass_dark')).toEqual(positions(recolored, 'glass_dark'));
        expect(Array.from(positions(a, 'glass_dark'))).not.toEqual(Array.from(positions(otherSeed, 'glass_dark')));

        const house = { variant: 0, seed: 7 };
        const first = createCityHouseMesh(house), second = createCityHouseMesh(house);
        expect(collectParts(first)[0].mesh.geometry).toBe(collectParts(second)[0].mesh.geometry);
        expect(first.userData.collisionBoxes).toEqual(kit.collision.Gable_B);
        expect(createCityHouseMesh({ ...house, seed: 8 }).userData.collisionBoxes).toEqual(kit.collision.Gable_A);
    });
});
