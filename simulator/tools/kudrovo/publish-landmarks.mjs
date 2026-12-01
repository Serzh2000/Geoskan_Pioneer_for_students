import { copyFile, readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const stage = new URL('../../pioneer-models-staging/', import.meta.url);
const destination = new URL('../../public/assets/models/props/', import.meta.url);
const plan = JSON.parse(
    await readFile(new URL('../../public/assets/maps/kudrovo/kudrovo-plan.json', import.meta.url))
);
const ids = new Set(plan.buildings.map((b) => b.id));
for (const name of ['kudrovo-retail-v1', 'kudrovo-civic-v1']) {
    const binary = await readFile(new URL(name + '.glb', stage));
    assert.equal(binary.toString('ascii', 0, 4), 'glTF');
    assert.equal(binary.readUInt32LE(4), 2);
    assert.equal(binary.readUInt32LE(8), binary.length);
    const gltf = JSON.parse(binary.toString('utf8', 20, 20 + binary.readUInt32LE(12)));
    const pack = JSON.parse(await readFile(new URL(name + '.mesh.json', stage)));
    assert.equal(pack.snapshot, plan.snapshot);
    assert.ok(pack.assets.length > 0);
    assert.equal(gltf.meshes.length, pack.assets.length);
    assert.equal(new Set(pack.assets.map((a) => a.id)).size, pack.assets.length);
    let triangles = 0;
    for (const a of pack.assets) {
        assert.ok(ids.has(a.id));
        assert.ok(a.position.every(Number.isFinite));
        assert.ok(a.index.every((i) => Number.isInteger(i) && i >= 0 && i < a.position.length / 3));
        assert.ok(a.material.every((i) => pack.colors[i]));
        assert.equal(a.index.length, a.material.length * 3);
        triangles += a.material.length;
    }
    const glbTriangles = gltf.meshes
        .flatMap((m) => m.primitives)
        .reduce((n, p) => n + gltf.accessors[p.indices].count / 3, 0);
    assert.equal(triangles, glbTriangles);
    for (const ext of ['.glb', '.mesh.json'])
        await copyFile(new URL(name + ext, stage), new URL(name + ext, destination));
    console.log(name, pack.assets.length, 'models,', triangles, 'triangles');
}
