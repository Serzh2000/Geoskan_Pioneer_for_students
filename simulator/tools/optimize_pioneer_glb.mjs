/*
 * Web diet for the Blender export of the drone (public/assets/models/pioneer/pioneer-basic.glb).
 *
 * Blender exports the frame with every screw, solder joint and motor winding: ~513 000 triangles, a 16 MB file, and
 * KHR_materials_transmission on five materials. In three.js each of those costs the simulator dearly:
 *   - the triangles are drawn three times a frame (main pass, sun shadow, the extra transmission pass), by every drone;
 *   - transmission renders the whole opaque scene a second time into a texture whenever such a mesh is visible;
 *   - the 16 MB has to be downloaded and parsed before the first drone appears (and again in the controller wizard).
 * This pass welds and simplifies the heavy primitives (the 248 000-triangle copper windings hide inside the motor
 * bells and become ~6 000), swaps transmission for plain alpha on the two LED covers, and leaves everything that is
 * visible at flying distance intact. Close-view surfaces retain their topology, while compact normal attributes keep
 * the file small without quantizing positions.
 *
 * Run after tools/export_pioneer_blend.py, from any folder that has the packages installed:
 *   npm install --no-save @gltf-transform/core @gltf-transform/functions @gltf-transform/extensions meshoptimizer
 *   node tools/optimize_pioneer_glb.mjs exported.glb public/assets/models/pioneer/pioneer-basic.glb
 */
// Web diet for pioneer-basic.glb: simplify heavy primitives, drop KHR_materials_transmission (it forces an extra full-scene pass in three.js).
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune, dedup, quantize, reorder, weld } from '@gltf-transform/functions';
import { MeshoptSimplifier, MeshoptEncoder } from 'meshoptimizer';

const [, , input, output] = process.argv;
await MeshoptSimplifier.ready; await MeshoptEncoder.ready;

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(input);
await doc.transform(weld({ tolerance: 1e-5, toleranceNormal: 0.6 }));   // STL-derived parts come unwelded: no neighbours, nothing to simplify
const root = doc.getRoot();

// The grid simplifier can collapse the two sides of thin solids onto the same plane.
// Keep the topology and shading of the surfaces exposed in a close view of the drone.
const closeSurfaces = new Set([
    'Black composite frame', 'Warm translucent guard laminate', 'Soft black insulation',
    'Brushed stainless steel', 'Posts • satin light aluminium', 'Motor black anodized aluminium',
    'MM • dark connector nylon', 'Pioneer yellow propellers'
]);
const surfaceError = 0.0001; // asset units, equivalent to 0.05 mm on the drone

const budget = (tris, material) => {
    if (/Copper motor windings/.test(material)) return { keep: 0.025, error: 0.08 };   // hidden inside the motor bells
    if (tris >= 100000) return { keep: 0.05, error: 0.05 };
    if (tris >= 20000) return { keep: 0.18, error: 0.02 };
    if (tris >= 8000) return { keep: 0.32, error: 0.015 };
    if (tris >= 3000) return { keep: 0.5, error: 0.01 };
    return { keep: 1, error: 0 };
};

let before = 0, after = 0;
const rows = [];
for (const mesh of root.listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
        const indices = prim.getIndices(), position = prim.getAttribute('POSITION');
        if (!indices || !position) continue;
        const tris = indices.getCount() / 3;
        before += tris;
        const materialName = prim.getMaterial()?.getName() ?? '';
        const { keep, error } = budget(tris, materialName);
        if (keep >= 1) { after += tris; continue; }
        const src = new Uint32Array(indices.getArray());
        const target = Math.max(3 * 60, Math.floor(src.length * keep / 3) * 3);
        const normals = prim.getAttribute('NORMAL')?.getArray();
        let out, err;
        if (closeSurfaces.has(materialName)) {
            const flags = ['LockBorder', 'ErrorAbsolute'];
            [out, err] = normals
                ? MeshoptSimplifier.simplifyWithAttributes(src, position.getArray(), 3, normals, 3,
                    [.5, .5, .5], null, target, surfaceError, flags)
                : MeshoptSimplifier.simplify(src, position.getArray(), 3, target, surfaceError, flags);
        } else {
            [out, err] = MeshoptSimplifier.simplify(src, position.getArray(), 3, target, error, ['LockBorder']);
            // The grid pass is for small electronic details and enclosed motor windings.
            if (out.length > src.length * .8) {
                const looseTarget = Math.max(3 * 60, Math.floor(src.length * Math.max(keep, .3) / 3) * 3);
                [out, err] = MeshoptSimplifier.simplifySloppy(src, position.getArray(), 3, null, looseTarget, .008);
            }
        }
        indices.setArray(indices.getComponentType() === 5123 && position.getCount() < 65536 ? new Uint16Array(out) : new Uint32Array(out));
        after += out.length / 3;
        rows.push(`${mesh.getName()} / ${materialName}: ${tris} -> ${out.length / 3} (err ${err.toFixed(4)})`);
    }
}

// Transmission: a full extra render of the opaque scene whenever any such mesh is visible. Opaque glossy parts look the
// same at this size; the two LED covers get a plain alpha instead.
for (const material of root.listMaterials()) {
    const ext = material.getExtension('KHR_materials_transmission');
    if (!ext) continue;
    const t = ext.getTransmissionFactor();
    material.setExtension('KHR_materials_transmission', null);
    if (/LED/.test(material.getName()) && /clear/i.test(material.getName())) {
        material.setAlphaMode('BLEND');
        const c = material.getBaseColorFactor(); c[3] = Math.max(.35, 1 - t * .6); material.setBaseColorFactor(c);
    }
}

await doc.transform(prune(), dedup(), quantize({ pattern: /^NORMAL$/, quantizeNormal: 8, cleanup: false }),
    reorder({ encoder: MeshoptEncoder }));
console.log(rows.join('\n'));
console.log(`triangles ${before} -> ${Math.round(after)}`);
await io.write(output, doc);
