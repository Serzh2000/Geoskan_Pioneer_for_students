import * as THREE from 'three';
import { createCityCrowdBatch, crowdPoseSample } from '../public/modules/world/city-crowd-batch.js';

function shape(scale: number) {
    const mesh = new THREE.BufferGeometry();
    mesh.setIndex([0, 1, 2]);
    mesh.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, scale, 0, 0, 0, 0, scale], 3));
    mesh.computeVertexNormals();
    mesh.setAttribute('color', new THREE.Uint8BufferAttribute([230, 40, 20, 255, 0, 130, 50, 255, 10, 50, 255, 255], 4, true));
    mesh.morphAttributes.position = Array.from({ length: 12 }, (_, f) => new THREE.Float32BufferAttribute([f / 16, 0, 0, 0, 0, 0, 0, 0, 0], 3));
    mesh.morphAttributes.normal = Array.from({ length: 12 }, (_, f) => new THREE.Float32BufferAttribute([0, f / 32, 0, 0, 0, 0, 0, 0, 0], 3));
    return mesh;
}

test('walk and run each interpolate through their own wraparound and idle uses the source pose', () => {
    expect(crowdPoseSample('idle', 5)).toEqual({ first: -1, next: -1, blend: 0 });
    expect(crowdPoseSample('sit', -1)).toEqual({ first: 12, next: 12, blend: 0 });
    for (const [mode, shift] of [['walk', 0], ['run', 6]] as const) {
        const sample = crowdPoseSample(mode, -Math.PI / 6);
        expect(sample.first).toBe(shift + 5);
        expect(sample.next).toBe(shift);
        expect(sample.blend).toBeCloseTo(.5, 12);
        expect(crowdPoseSample(mode, Math.PI * 2)).toEqual({ first: shift, next: shift + 1, blend: 0 });
    }
});

test('different authored shapes reuse one VAT batch and preserve their instance state across roster changes', () => {
    const root = new THREE.Group(), crowd = createCityCrowdBatch(root, 3);
    const first = shape(1), second = shape(1.2), identity = new THREE.Matrix4();
    const moved = new THREE.Matrix4().makeTranslation(2, 3, 4);
    crowd.begin();
    expect(crowd.add(first, identity, 'walk', Math.PI)).toBe(true);
    expect(crowd.add(second, moved, 'run', Math.PI)).toBe(true);
    expect(crowd.add(first, moved, 'idle', 0)).toBe(true);
    expect(crowd.add(second, moved, 'walk', 0)).toBe(false);
    crowd.end();
    expect(root.children).toHaveLength(1);
    const pool = root.children[0] as THREE.BatchedMesh;
    expect(pool.userData.cityCount).toBe(3);
    const a = pool.getGeometryIdAt(0), b = pool.getGeometryIdAt(1);
    expect(a).not.toBe(b);
    expect(pool.getGeometryIdAt(2)).toBe(a);
    const transform = new THREE.Matrix4();
    pool.getMatrixAt(1, transform);
    expect(transform.equals(moved)).toBe(true);

    const fragment = THREE.ShaderLib.lambert;
    const shader = { vertexShader: fragment.vertexShader, fragmentShader: fragment.fragmentShader, uniforms: {} } as
        Parameters<THREE.Material['onBeforeCompile']>[0];
    (pool.material as THREE.MeshLambertMaterial).onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    const state = shader.uniforms.cityPoseStates.value as THREE.DataTexture;
    expect(Array.from(state.image.data ?? []).slice(0, 12)).toEqual([3, 4, 0, 6, 9, 10, 0, 6, -1, -1, 0, 6]);
    const atlas = shader.uniforms.cityPoseAtlas.value as THREE.DataTexture;
    const vertex = pool.getGeometryRangeAt(a)!.vertexStart;
    const uv = pool.geometry.getAttribute('vatVertex').getX(vertex);
    const element = (uv + 3 * 6) * 4;
    const pixels = atlas.image.data ?? [];
    expect(THREE.DataUtils.fromHalfFloat(pixels[element])).toBe(3 / 16);
    expect(THREE.DataUtils.fromHalfFloat(pixels[element + 5])).toBe(3 / 32);
    expect(pool.geometry.getAttribute('color').getX(vertex)).toBeCloseTo(230 / 255, 12);

    crowd.begin();
    expect(crowd.add(first, identity, 'turn', Math.PI)).toBe(true);
    crowd.end();
    expect(Array.from(state.image.data ?? []).slice(0, 4)).toEqual([3, 4, 0, -6]);

    crowd.begin();
    expect(crowd.add(second, identity, 'idle', 0)).toBe(true);
    crowd.end();
    expect(pool.getGeometryIdAt(0)).toBe(b);
    expect([0, 1, 2].map(i => pool.getVisibleAt(i))).toEqual([true, false, false]);
    crowd.begin();
    crowd.end();
    expect(pool.visible).toBe(false);
    expect(pool.userData.cityCount).toBe(0);
    crowd.dispose();
    expect(root.children).toHaveLength(0);
});
