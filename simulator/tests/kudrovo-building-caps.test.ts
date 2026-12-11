import * as THREE from 'three';
import { Batches, roof } from '../public/modules/environment/kudrovo/shells.js';
import type { Rings } from '../public/modules/environment/kudrovo/spatial.js';

test('raised building caps face the roof and the underside without filling the courtyard', () => {
    const outline: Rings = [
        [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]],
        [[3, 3], [3, 7], [7, 7], [7, 3], [3, 3]]
    ];
    const batches = new Batches();
    const batch = batches.at(0, 0);
    roof(batch, outline, 12, new THREE.Color(0xffffff));
    roof(batch, outline, 5, new THREE.Color(0xffffff), true);
    const [{ mesh }] = [...batches.meshes(new THREE.MeshLambertMaterial())];
    mesh.updateMatrixWorld();
    const sample = (x: number, y: number, z: number, direction: number) =>
        new THREE.Raycaster(new THREE.Vector3(x, y, z), new THREE.Vector3(0, 0, direction)).intersectObject(mesh);
    expect(sample(1, 2, 20, -1)[0].point.z).toBe(12);
    expect(sample(1, 2, 0, 1)[0].point.z).toBe(5);
    expect(sample(5, 5, 20, -1)).toHaveLength(0);
    expect(sample(5, 5, 0, 1)).toHaveLength(0);
    expect(sample(1, 2, 8, 1)).toHaveLength(0);
});
