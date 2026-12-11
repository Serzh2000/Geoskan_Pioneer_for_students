import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { MeshoptEncoder } from 'meshoptimizer';

await MeshoptEncoder.ready;

const compressExtension = 'EXT_meshopt_compression';
const formatSizes = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const componentSizes = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const align = n => (n + 3) & ~3;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function readGlb(filename) {
    const bytes = readFileSync(filename);
    if (bytes.toString('ascii', 0, 4) !== 'glTF' || bytes.readUInt32LE(4) !== 2) {
        throw new Error(`Not a binary glTF 2.0 model: ${filename}`);
    }
    const length = bytes.readUInt32LE(12);
    return {
        model: JSON.parse(bytes.toString('utf8', 20, 20 + length)),
        binary: bytes.subarray(28 + length),
        sha256: sha256(bytes),
    };
}

function writeGlb(model, chunks) {
    const data = Buffer.from(JSON.stringify(model));
    const jsonLength = align(data.length);
    const header = Buffer.alloc(20);
    header.write('glTF');
    header.writeUInt32LE(2, 4);
    header.writeUInt32LE(20 + jsonLength + 8 + model.buffers[0].byteLength, 8);
    header.writeUInt32LE(jsonLength, 12);
    header.writeUInt32LE(0x4E4F534A, 16);
    const binHeader = Buffer.alloc(8);
    binHeader.writeUInt32LE(model.buffers[0].byteLength, 0);
    binHeader.writeUInt32LE(0x004E4942, 4);
    return Buffer.concat([header, data, Buffer.alloc(jsonLength - data.length, 0x20), binHeader, ...chunks]);
}

function attachSharedTextures(model, viewData, textureDirectory) {
    const textureViews = new Set();
    for (const image of model.images) {
        const oldIndex = image.bufferView;
        const readable = viewData(oldIndex);
        if (image.mimeType !== 'image/webp' || readable.toString('ascii', 8, 12) !== 'WEBP') {
            throw new Error(`Unexpected baked image format for ${image.name}`);
        }
        const key = sha256(readable).slice(0, 24);
        const name = `${key}.webp`;
        const target = path.join(textureDirectory, name);
        if (existsSync(target)) {
            if (!readFileSync(target).equals(readable)) throw new Error(`Shared WebP hash collision: ${name}`);
        } else {
            writeFileSync(target, readable, { flag: 'wx' });
        }
        image.uri = `./textures/${name}`;
        delete image.bufferView;
        textureViews.add(oldIndex);
    }
    return textureViews;
}

const defaults = {
    translation: [0, 0, 0],
    rotation: [0, 0, 0, 1],
    scale: [1, 1, 1],
};

function matchesBindPose(model, sampler, target, viewData) {
    const node = model.nodes[target.node];
    const fallback = defaults[target.path];
    if (!node || !fallback || node.matrix || sampler.interpolation === 'CUBICSPLINE') return false;
    const output = model.accessors[sampler.output];
    if (output.componentType !== 5126 || output.sparse || formatSizes[output.type] !== fallback.length) return false;
    const tuple = node[target.path] ?? fallback;
    const values = viewData(output.bufferView).subarray(output.byteOffset ?? 0);
    if (values.length !== output.count * tuple.length * 4 || model.bufferViews[output.bufferView].byteStride) return false;
    for (let sample = 0; sample < values.length; sample += tuple.length * 4) {
        const read = component => values.readFloatLE(sample + component * 4);
        const opposite = target.path === 'rotation' && tuple.reduce((dot, value, i) => dot + value * read(i), 0) < 0;
        if (tuple.some((value, i) => Math.abs(value - read(i) * (opposite ? -1 : 1)) > 1e-7)) return false;
    }
    return true;
}

function discardBindPoseChannels(model, viewData) {
    for (const animation of model.animations) {
        const samplerIds = new Map();
        const samplers = [];
        animation.channels = animation.channels.filter(channel => {
            const sampler = animation.samplers[channel.sampler];
            if (matchesBindPose(model, sampler, channel.target, viewData)) return false;
            if (!samplerIds.has(channel.sampler)) {
                samplerIds.set(channel.sampler, samplers.length);
                samplers.push(sampler);
            }
            channel.sampler = samplerIds.get(channel.sampler);
            return true;
        });
        if (!samplers.length) throw new Error(`No motion in animation ${animation.name}`);
        animation.samplers = samplers;
    }
}

function compactAccessors(model, viewData) {
    const accessors = [];
    const byOldIndex = new Map();
    const byData = new Map();
    function remap(index) {
        if (byOldIndex.has(index)) return byOldIndex.get(index);
        const info = model.accessors[index];
        const { bufferView, ...attributes } = info;
        const key = JSON.stringify(attributes) + sha256(viewData(bufferView));
        if (!byData.has(key)) {
            byData.set(key, accessors.length);
            accessors.push(info);
        }
        const replacement = byData.get(key);
        byOldIndex.set(index, replacement);
        return replacement;
    }
    for (const mesh of model.meshes) {
        for (const primitive of mesh.primitives) {
            primitive.indices = remap(primitive.indices);
            for (const key of Object.keys(primitive.attributes)) primitive.attributes[key] = remap(primitive.attributes[key]);
        }
    }
    for (const skin of model.skins) skin.inverseBindMatrices = remap(skin.inverseBindMatrices);
    for (const animation of model.animations) {
        for (const sampler of animation.samplers) {
            sampler.input = remap(sampler.input);
            sampler.output = remap(sampler.output);
        }
    }
    model.accessors = accessors;
}

function compressBuffers(model, viewData, removed) {
    const indexAccessors = new Set(model.meshes.flatMap(mesh => mesh.primitives.map(primitive => primitive.indices)));
    const rotationAccessors = new Set(model.animations.flatMap(animation => animation.channels
        .filter(channel => channel.target.path === 'rotation')
        .map(channel => animation.samplers[channel.sampler].output)));
    for (const mesh of model.meshes) {
        for (const primitive of mesh.primitives) {
            for (const index of Object.values(primitive.attributes)) rotationAccessors.delete(index);
        }
    }
    const uses = new Map();
    for (const [index, accessor] of model.accessors.entries()) {
        const view = model.bufferViews[accessor.bufferView];
        const stride = formatSizes[accessor.type] * componentSizes[accessor.componentType];
        const mode = indexAccessors.has(index) ? 'TRIANGLES' : 'ATTRIBUTES';
        const legal = accessor.byteOffset === undefined || accessor.byteOffset === 0;
        const width = mode === 'TRIANGLES' ? stride === 2 || stride === 4 : stride % 4 === 0 && stride <= 256;
        if (uses.has(accessor.bufferView)) {
            const other = uses.get(accessor.bufferView);
            if (other && (other.mode !== mode || other.stride !== stride || other.count !== accessor.count)) {
                uses.set(accessor.bufferView, null);
            } else if (other) {
                other.quantizeRotation &&= rotationAccessors.has(index);
                other.accessors.push(accessor);
            }
        } else if (!legal || !width || !accessor.count || stride * accessor.count !== view.byteLength) {
            uses.set(accessor.bufferView, null);
        } else {
            uses.set(accessor.bufferView, {
                mode, stride, count: accessor.count, accessors: [accessor],
                quantizeRotation: rotationAccessors.has(index) && accessor.componentType === 5126 && accessor.type === 'VEC4',
            });
        }
    }

    let byteLength = 0;
    let virtualLength = 0;
    const chunks = [];
    const payloads = new Map();
    function append(bytes) {
        const key = sha256(bytes);
        if (payloads.has(key)) return payloads.get(key);
        const offset = byteLength;
        chunks.push(bytes, Buffer.alloc(align(bytes.length) - bytes.length));
        byteLength += align(bytes.length);
        payloads.set(key, offset);
        return offset;
    }

    const indexMap = new Map();
    const bufferViews = [];
    for (const [index, view] of model.bufferViews.entries()) {
        if (removed.has(index) || !uses.has(index)) continue;
        indexMap.set(index, bufferViews.length);
        const original = viewData(index);
        const usage = uses.get(index);
        let source = original, stride = usage?.stride, filter;
        if (usage?.quantizeRotation) {
            const quaternions = Float32Array.from({ length: usage.count * 4 }, (_, i) => original.readFloatLE(i * 4));
            stride = 8;
            source = MeshoptEncoder.encodeFilterQuat(quaternions, usage.count, stride, 15);
            filter = 'QUATERNION';
        }
        const compressed = usage && Buffer.from(MeshoptEncoder.encodeGltfBuffer(source, usage.count, stride, usage.mode));
        if (compressed && compressed.length + 100 < original.length) {
            if (filter) {
                for (const accessor of usage.accessors) {
                    accessor.componentType = 5122;
                    accessor.normalized = true;
                    delete accessor.min;
                    delete accessor.max;
                }
            }
            const decodedLength = stride * usage.count;
            bufferViews.push({
                ...view, buffer: 1, byteOffset: virtualLength, byteLength: decodedLength,
                extensions: { [compressExtension]: {
                    buffer: 0, byteOffset: append(compressed), byteLength: compressed.length,
                    byteStride: stride, count: usage.count, mode: usage.mode, ...(filter && { filter }),
                } },
            });
            virtualLength += align(decodedLength);
        } else {
            bufferViews.push({ ...view, buffer: 0, byteOffset: append(original) });
        }
    }
    for (const accessor of model.accessors) accessor.bufferView = indexMap.get(accessor.bufferView);
    model.bufferViews = bufferViews;
    model.buffers = [{ byteLength }];
    if (virtualLength) {
        model.buffers.push({ byteLength: virtualLength, extensions: { [compressExtension]: { fallback: true } } });
        model.extensionsUsed = [...(model.extensionsUsed ?? []), compressExtension];
        model.extensionsRequired = [...(model.extensionsRequired ?? []), compressExtension];
    }
    return chunks;
}

export function packCityCharacter(rawFilename, outputDirectory, textures) {
    const { model, binary, sha256: rawSha256 } = readGlb(rawFilename);
    const joints = model.skins[0]?.joints.length;
    const triangles = model.meshes.reduce((total, mesh) => total + mesh.primitives.reduce((part, primitive) =>
        part + model.accessors[primitive.indices].count / 3, 0), 0);
    const clips = model.animations.map(clip => clip.name).sort();
    if (model.skins.length !== 1 || joints !== 65 || triangles > 13000 || clips.join(',') !== 'Idle,Phone,Run,Sit,Talk,Wait,Walk') {
        throw new Error(`Unexpected rig, triangle budget, or clips in ${rawFilename}: ${joints} joints, ${triangles} triangles, ${clips}`);
    }
    const viewData = index => {
        const view = model.bufferViews[index];
        const offset = view.byteOffset ?? 0;
        return binary.subarray(offset, offset + view.byteLength);
    };
    const textureViews = attachSharedTextures(model, viewData, textures);
    discardBindPoseChannels(model, viewData);
    compactAccessors(model, viewData);
    const chunks = compressBuffers(model, viewData, textureViews);
    const packed = writeGlb(model, chunks);
    writeFileSync(path.join(outputDirectory, path.basename(rawFilename)), packed);
    return { bytes: packed.length, sha256: sha256(packed), rawSha256, triangles, joints, clips };
}
