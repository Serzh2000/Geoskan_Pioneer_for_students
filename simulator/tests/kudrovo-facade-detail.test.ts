import * as THREE from 'three';
import { facadeMaterial, facadeWindowLayout, type FacadeStyle } from '../public/modules/environment/kudrovo/facade-atlas.js';
import { FacadeRelief, type ReliefWall } from '../public/modules/environment/kudrovo/facade-relief.js';
import { SpatialGrid, type Solid } from '../public/modules/environment/kudrovo/spatial.js';
import { IndexedLandscape } from '../public/modules/environment/kudrovo/tiles.js';
import { createPetersburgTile, regionalStyles, type CityTile } from '../public/modules/environment/petersburg-tile.js';

const brickHome: FacadeStyle = {
    id: 'brick-test', label: 'Кирпичный дом', family: 'home', wall: '#ab8868', accent: '#825d43', secondary: '#353b40',
    base: '#64594f', frame: '#d0c8be', glass: '#748b98', roof: '#807568', pattern: 'loggias', surface: 'brick', bay: 3.2,
};

function materialsForTest(styles: FacadeStyle[]) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, 'document');
    const context = {
        save() {}, restore() {}, translate() {}, scale() {}, fillRect() {}, fillText() {},
        createLinearGradient() { return { addColorStop() {} }; },
    };
    Object.defineProperty(globalThis, 'document', { configurable: true, value: {
        createElement: () => ({ width: 0, height: 0, getContext: () => context }),
    } });
    try {
        return { detailed: facadeMaterial(styles, true), original: facadeMaterial(styles) };
    } finally {
        if (prior) Object.defineProperty(globalThis, 'document', prior);
        else Reflect.deleteProperty(globalThis, 'document');
    }
}

function compile(material: THREE.MeshLambertMaterial) {
    const { vertexShader, fragmentShader } = THREE.ShaderLib.lambert;
    const shader = { vertexShader, fragmentShader, uniforms: {} } as Parameters<THREE.Material['onBeforeCompile']>[0];
    material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    return shader;
}

test('Kudrovo keeps its distant atlas and resolves near facade details with a small layout texture', () => {
    const { detailed, original } = materialsForTest(Array.from({ length: 44 }, (_, i) => ({
        ...brickHome, id: `style-${i}`, sign: i < 4 ? `Магазин ${i}` : undefined,
    })));
    const shader = compile(detailed), baseline = compile(original);
    const detailTexture = shader.uniforms.facadeDetails.value as THREE.DataTexture;
    const dimensions = (material: THREE.MeshLambertMaterial) => {
        const canvas = material.map!.image as HTMLCanvasElement;
        return [canvas.width, canvas.height];
    };
    expect(dimensions(detailed)).toEqual([2048, 2048]);
    expect(dimensions(original)).toEqual([2048, 2048]);
    expect(detailTexture.image.data?.byteLength).toBeLessThan(512 * 1024);
    expect(detailTexture.generateMipmaps).toBe(false);
    expect(baseline.uniforms.facadeDetails).toBeUndefined();
    expect(detailed.customProgramCacheKey()).not.toBe(original.customProgramCacheKey());

    const fieldsPerBay = detailTexture.image.width / 64;
    const windowAt = (row: number, column: number) => {
        const offset = (8 * row + column) * fieldsPerBay * 4;
        return Array.from(detailTexture.image.data?.slice(offset, offset + 4) ?? []);
    };
    expect(windowAt(1, 0)).toEqual([2, 5, 28, 25]); // Glazed balcony bay
    expect(windowAt(1, 2)).toEqual([8, 5, 16, 17]); // Standard apartment window
    expect(shader.vertexShader).toContain('vec2(-normal.y, normal.x)');
    expect(shader.fragmentShader).toContain('facadeJointCoverage(vFacadeMetres.y');
    expect(shader.fragmentShader).toContain('fwidth(vFacadeMetres)');
    expect(shader.fragmentShader).toContain('textureGrad(map');
    expect(shader.fragmentShader).toContain('floor(vFacadeInfo.w + .5)');
    expect(shader.fragmentShader).toContain('floor(vFacadeInfo.x + .5)');
    const labels = shader.uniforms.facadeSignAtlas.value as THREE.CanvasTexture;
    const labelsCanvas = labels.image as HTMLCanvasElement;
    expect([labelsCanvas.width, labelsCanvas.height]).toEqual([768, 384]);
    expect(Array.from(shader.uniforms.facadeSignRow.value).slice(0, 6)).toEqual([3, 2, 1, 0, -1, -1]);

    let disposed = false;
    detailTexture.addEventListener('dispose', () => { disposed = true; });
    detailed.dispose();
    original.dispose();
    expect(disposed).toBe(true);
});

test('near walls expose glazed recesses, window hardware, a loggia and a raised roof edge in 3D', () => {
    const school: FacadeStyle = { ...brickHome, id: 'classroom', family: 'education', pattern: 'bands' };
    const { detailed } = materialsForTest([school, brickHome]);
    const layout = facadeWindowLayout(detailed)!;
    const classroom = layout(0, 0, 3)!;
    expect(classroom.glass[0].b).toBeGreaterThan(classroom.glass[2].b);
    expect(classroom.glass[0].b).toBeGreaterThan(classroom.frame.b);
    const relief = new FacadeRelief(detailed, layout);
    const camera = new THREE.PerspectiveCamera();
    const wall: ReliefWall = { a: [0, 0], b: [6.4, 0], bottom: 0, top: 6.4, bays: 2, floors: 2,
        firstFloor: 0, style: school, index: 0, phase: 0, mode: 0, tint: new THREE.Color(0xffffff) };
    relief.addWall(wall);
    relief.addWall({ ...wall, a: [8, 0], b: [14.4, 0], style: brickHome, index: 1 });
    relief.addRoofEdge([8, 0], [14.4, 0], 6.4, brickHome, new SpatialGrid<Solid>(16));
    camera.position.set(3, -6, 4);
    camera.updateMatrixWorld();
    relief.update(camera);
    const meshes: THREE.Mesh[] = [];
    relief.traverseVisible(object => { if (object instanceof THREE.Mesh) meshes.push(object); });
    const cast = (origin: THREE.Vector3Tuple, direction: THREE.Vector3Tuple = [0, 1, 0]) =>
        new THREE.Raycaster(new THREE.Vector3(...origin), new THREE.Vector3(...direction)).intersectObjects(meshes)[0];
    expect(cast([.15, -3, 1.2]).point.y).toBeCloseTo(-.24, 4); // Front brickwork
    expect(cast([.76, -3, 1.2]).point.y).toBeCloseTo(-.02, 4); // Glass sits behind the wall
    expect(cast([.32, -3, 1.2]).point.y).toBeCloseTo(-.065, 4); // Raised frame
    const reveal = cast([.76, -.12, 1.2], [-1, 0, 0]);
    expect(reveal.point.x).toBeCloseTo(.30, 4);
    expect(reveal.face?.normal.x).toBeCloseTo(1, 4);
    expect(cast([.76, -.30, 1.2], [0, 0, -1]).point.z).toBeCloseTo(.606, 4); // Exterior sill
    expect(cast([9.23, -3, 3.65]).point.y).toBeCloseTo(-.64, 4); // Loggia's front railing
    expect(cast([9.23, -3, 4.94]).point.y).toBeCloseTo(-.02, 4);
    expect(cast([9.23, .16, 10], [0, 0, -1]).point.z).toBeCloseTo(7.132, 4); // Parapet coping
    expect(relief.userData.triangles).toBeGreaterThan(0);

    camera.position.set(3, -160, 8);
    camera.updateMatrixWorld();
    relief.update(camera);
    expect(relief.userData.triangles).toBe(0);
    expect(relief.children.every(tile => !tile.visible)).toBe(true);
});

test('Petersburg tiles reuse the regional atlas and share the near mesh budget across a tile corner', () => {
    const { detailed } = materialsForTest(regionalStyles);
    const root = new IndexedLandscape(), camera = new THREE.PerspectiveCamera();
    const ground = new THREE.MeshLambertMaterial(), layers: FacadeRelief[] = [];
    // Four dense neighbourhoods at the corner and five streamed neighbours a kilometre away.
    const center = [2000, 3000] as const;
    for (const [i, j] of [[-1, -1], [-1, 0], [0, -1], [0, 0], [1, 0], [0, 1], [1, 1], [-2, -1], [-1, -2]]) {
        const x = center[0] + (i < 0 ? -25 : 4) + (i === 1 || i === -2 ? i * 1000 : 0);
        const y = center[1] + (j < 0 ? -25 : 4) + (j === 1 || j === -2 ? j * 1000 : 0);
        const buildings: CityTile['buildings'] = Array.from({ length: 3 }, (_, n) => ({
            id: `w${8100 + n}`, kind: 'apartments', levels: 13, height: null,
            rings: [[[x, y + n * 7], [x + 21, y + n * 7], [x + 21, y + n * 7 + 6], [x, y + n * 7 + 6], [x, y + n * 7]]]
        }));
        const tile = createPetersburgTile({ buildings, roads: [], zones: [], water: [] },
            [x, y, x + 1000, y + 1000], detailed, ground, new Set(), [0, 0, 5, 5]);
        root.streamedSections.add(tile);
        root.add(tile);
        const relief = tile.children.find(child => child instanceof FacadeRelief) as FacadeRelief;
        layers.push(relief);
    }
    root.updateMatrixWorld(true);
    camera.position.set(...center, 9);
    camera.updateMatrixWorld();
    for (let i = 0; i < 6; i++) for (const relief of layers) relief.update(camera);
    const visible = layers.map(layer => Number(layer.userData.triangles));
    expect(visible.slice(0, 4).every(count => count > 0)).toBe(true);
    expect(visible.slice(4)).toEqual([0, 0, 0, 0, 0]);
    const cells = layers.flatMap(layer => layer.children.filter(group => group.visible));
    const triangles = cells.flatMap(cell => cell.children as THREE.Mesh[]).reduce((sum, mesh) =>
        sum + Math.min(mesh.geometry.drawRange.count, mesh.geometry.index!.count) / 3, 0);
    expect(cells.length).toBeLessThanOrEqual(10);
    expect(triangles).toBe(visible.reduce((sum, count) => sum + count, 0));
    expect(triangles).toBeLessThanOrEqual(52_000);
    for (const relief of layers.slice(0, 4)) {
        const facades = relief.children.filter(group => group.visible).flatMap(group =>
            group.children.filter(mesh => mesh.name === 'Кирпичная кладка и простенки') as THREE.Mesh[]);
        expect(facades.length).toBeGreaterThan(0);
        expect(facades.some(mesh => mesh.material === detailed && mesh.geometry.drawRange.count > 0)).toBe(true);
    }
});
