import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const directory = new URL('../public/assets/models/people/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('sources.json', directory), 'utf8'));
const models = ['Female', 'Male'].flatMap(sex => [1, 2, 3].map(index => `UBC_${sex}_0${index}.glb`));
const motions = ['Idle', 'Phone', 'Run', 'Sit', 'Talk', 'Wait', 'Walk'];

test('ships all six licensed UBC figures with individually packaged models', () => {
    expect(Object.keys(manifest.files).sort()).toEqual(models);
    expect(new Set(Object.values(manifest.files).map(file => file.sha256)).size).toBe(6);
    expect(manifest.license).toBe('CC0-1.0');
});

test.each(models)('%s contains self-contained textures, clothing and seven joint animations', name => {
    const source = manifest.files[name];
    const bytes = readFileSync(new URL(name, directory));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(source.sha256);
    expect(bytes.length).toBe(source.bytes);
    expect(bytes.toString('ascii', 0, 4)).toBe('glTF');
    expect(bytes.readUInt32LE(4)).toBe(2);
    expect(bytes.readUInt32LE(8)).toBe(bytes.length);
    const gltf = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
    expect(gltf.animations.map(clip => clip.name).sort()).toEqual(motions);
    const nodes = gltf.nodes.map(node => node.name?.toLowerCase());
    expect(nodes).toEqual(expect.arrayContaining(['head', 'upperarm_l', 'lowerarm_r', 'pelvis']));
    for (const animation of gltf.animations) {
        expect(animation.channels.some(channel => channel.target.path === 'rotation' &&
            nodes[channel.target.node] === 'lowerarm_r')).toBe(true);
    }
    expect(gltf.skins.length).toBeGreaterThan(0);
    expect(gltf.buffers.every(buffer => !buffer.uri)).toBe(true);
    expect(gltf.images.length).toBeGreaterThanOrEqual(3);
    expect(gltf.images.every(image => !image.uri && Number.isInteger(image.bufferView))).toBe(true);
    for (const material of gltf.materials) {
        expect(material.pbrMetallicRoughness?.metallicFactor).toBe(0);
        if (['skin', 'hair', 'eyes'].includes(material.name.toLowerCase()))
            expect(gltf.textures[material.pbrMetallicRoughness.baseColorTexture.index]).toBeDefined();
    }
    const materials = gltf.materials.map(material => material.name.toLowerCase());
    expect(materials).toEqual(expect.arrayContaining(['skin', 'hair', 'eyes']));
    for (const part of ['top', 'trousers', 'shoe']) {
        expect(materials.some(material => material.endsWith('/ ' + part))).toBe(true);
    }
});
