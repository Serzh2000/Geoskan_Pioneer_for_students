import * as THREE from 'three';
import { createCityBlockMesh, createCityHouseMesh } from '../public/modules/environment/obstacles/buildings/city-blocks.js';
import { BLOCK_SPECS } from '../public/modules/environment/obstacles/buildings/city-specs.js';
import { createLandscapeAsset } from '../public/modules/environment/training/landscape-assets.js';
import { MERGE_LIMIT, boundsOf, collectParts, measureHeavy } from '../public/modules/environment/obstacles/far-proxy.js';

beforeAll(() => {
    (globalThis as { document?: unknown }).document = { createElement: () => ({ width: 0, height: 0, getContext: () => null }) };
});

const proxyOf = (group: THREE.Object3D) => group.userData.lodProxy as THREE.Mesh;
const realTriangles = (group: THREE.Object3D) => collectParts(group).reduce((sum, part) => sum + part.triangles, 0);

describe('far stand-ins keep the silhouette', () => {
    it('a light prop is its own geometry in one mesh: a petrol station canopy stays on its posts', () => {
        const station = createLandscapeAsset('GasStation');
        const proxy = proxyOf(station);
        expect(proxy).toBeDefined();
        expect(realTriangles(station)).toBeLessThanOrEqual(MERGE_LIMIT);
        expect(proxy.geometry.getAttribute('position').count / 3).toBe(realTriangles(station));
        expect(proxy.geometry.getAttribute('color')).toBeDefined();
        const real = boundsOf(collectParts(station)), stand = proxy.geometry.boundingBox!;
        expect(stand.min.distanceTo(real.min)).toBeLessThan(1e-3);
        expect(stand.max.distanceTo(real.max)).toBeLessThan(1e-3);
    });

    it('copies of one landscape asset share the stand-in geometry', () => {
        expect(proxyOf(createLandscapeAsset('Church')).geometry).toBe(proxyOf(createLandscapeAsset('Church')).geometry);
    });

    it.each(['BusStop', 'Greenhouse'] as const)('keeps %s glazing clear and leaves the far stand-in open', name => {
        const prop = createLandscapeAsset(name), proxy = proxyOf(prop);
        const pane = prop.children.find(node => node instanceof THREE.Mesh && node.material.name === 'glass_clear') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
        expect(pane.material).toMatchObject({ transparent: true, opacity: .25, depthWrite: false });
        expect(collectParts(prop).some(part => part.mesh === pane)).toBe(false);
        expect(proxy.geometry.getAttribute('position').count / 3).toBe(realTriangles(prop));
        const ray = new THREE.Raycaster(new THREE.Vector3(.55, -6, 1.56), new THREE.Vector3(0, 1, 0));
        expect(ray.intersectObject(proxy)).toHaveLength(0);
    });

    it('a church and a water tower get a stand-in too, and moving parts do not', () => {
        expect(proxyOf(createLandscapeAsset('Church'))).toBeDefined();
        expect(proxyOf(createLandscapeAsset('WaterTower'))).toBeDefined();
        expect(proxyOf(createLandscapeAsset('TurbineRotor'))).toBeUndefined();
    });

    it('a heavy block: roof seen from above, not the floor slabs inside; a hip roof stays pitched', () => {
        const block = createCityBlockMesh({ variant: 3, floors: 6, sections: 2, color: BLOCK_SPECS[3].palette[0], seed: 1 });
        expect(realTriangles(block)).toBeGreaterThan(MERGE_LIMIT);
        const parts = collectParts(block), bounds = boundsOf(parts);
        const measured = measureHeavy(parts, bounds);
        expect(measured.pitched).toBe(true);
        expect(measured.eaves).toBeGreaterThan(bounds.min.z + (bounds.max.z - bounds.min.z) * .6);
        // The glass is the dark window part, darker than the plaster.
        expect(measured.glass).not.toBeNull();
        const lum = (c: THREE.Color) => c.r * .2126 + c.g * .7152 + c.b * .0722;
        expect(lum(measured.glass!)).toBeLessThan(lum(measured.plaster) * .75);
        const darkGlass = parts.find(part => (part.mesh.material as THREE.Material).name === 'Стекло')!.colour;
        expect(measured.glass!.r).toBeCloseTo(darkGlass.r, 6);
        expect(measured.glass!.g).toBeCloseTo(darkGlass.g, 6);
        expect(measured.glass!.b).toBeCloseTo(darkGlass.b, 6);
        // The stand-in reaches the ridge and is far cheaper than the building.
        const proxy = proxyOf(block);
        expect(proxy.geometry.boundingBox!.max.z).toBeCloseTo(bounds.max.z, 3);
        expect(proxy.geometry.getAttribute('position').count / 3).toBeLessThan(realTriangles(block) / 3);
    });

    it('a flat-roofed block is not taken for a pitched one', () => {
        const block = createCityBlockMesh({ variant: 0, floors: 9, sections: 4, color: BLOCK_SPECS[0].palette[0], seed: 1 });
        const parts = collectParts(block);
        expect(measureHeavy(parts, boundsOf(parts)).pitched).toBe(false);
    });

    it('a small house is merged, with the same footprint', () => {
        const house = createCityHouseMesh({ variant: 1, seed: 2 });
        const real = boundsOf(collectParts(house)), stand = proxyOf(house).geometry.boundingBox!;
        expect(stand.max.distanceTo(real.max)).toBeLessThan(1e-3);
    });
});
