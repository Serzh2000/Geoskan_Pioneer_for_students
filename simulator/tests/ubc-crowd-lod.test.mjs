import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const directory = new URL('../public/assets/models/people/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('pilot.json', directory), 'utf8'));

function readModel(name) {
    const bytes = readFileSync(new URL(name, directory));
    return { gltf: JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12))), bytes };
}

test('six authored people cover both sexes, all four age groups and five builds', () => {
    const { people, covered, possible, missing } = manifest;
    expect(people).toHaveLength(6);
    expect(new Set(people.map(p => p.sex)).size).toBe(2);
    expect(new Set(people.map(p => p.ageGroup)).size).toBe(4);
    expect(new Set(people.map(p => p.build)).size).toBe(5);
    const used = new Set(people.map(p => [p.sex, p.ageGroup, p.build].join('/')));
    expect(used.size).toBe(covered);
    expect(new Set([...used, ...missing.map(entry => entry.join('/'))]).size).toBe(40);
    expect(covered + missing.length).toBe(possible);
});

test('all six heroes have identical named joint hierarchy', () => {
    const skeletons = manifest.people.map(({name}) => {
        const { gltf } = readModel(name + '.glb');
        expect(gltf.skins).toHaveLength(1);
        const joints = new Set(gltf.skins[0].joints);
        return [...joints].map(i => {
            const node = gltf.nodes[i];
            return [node.name, (node.children ?? []).filter(j => joints.has(j)).map(j => gltf.nodes[j].name).sort()];
        }).sort(([a], [b]) => a.localeCompare(b));
    });
    for (const skeleton of skeletons) expect(skeleton).toEqual(skeletons[0]);
});

test.each(manifest.people)('$name has two progressively smaller instanced LODs with twelve distinct moving poses', person => {
    let previous = person.tiers.hero.triangles;
    for (const tier of ['mid', 'far']) {
        const { gltf, bytes } = readModel('lod/' + person.name + '_' + tier + '.glb');
        expect(createHash('sha256').update(bytes).digest('hex')).toBe(person.tiers[tier].sha256);
        expect(gltf.meshes).toHaveLength(1);
        const mesh = gltf.meshes[0];
        expect(mesh.primitives).toHaveLength(1);
        const primitive = mesh.primitives[0];
        const count = gltf.accessors[primitive.indices].count / 3;
        expect(count).toBe(person.tiers[tier].triangles);
        expect(count).toBeLessThan(previous);
        expect(count).toBeLessThan(3000);
        previous = count;
        expect(mesh.extras.bindHeight).toBeGreaterThan(1);
        expect(gltf.accessors[primitive.attributes.COLOR_0].normalized).toBe(true);
        expect(gltf.accessors[primitive.attributes._SLOT].count).toBe(gltf.accessors[primitive.attributes.POSITION].count);
        expect(mesh.extras.targetNames).toEqual(['Walk','Run'].flatMap(mode => Array.from({ length: 6 }, (_, i) => mode + i)));
        const shapes = primitive.targets.map(({POSITION}) => {
            const attr = gltf.accessors[POSITION];
            expect(Math.max(...attr.max, ...attr.min.map(Math.abs))).toBeGreaterThan(.05);
            return JSON.stringify([attr.min, attr.max]);
        });
        expect(new Set(shapes).size).toBe(12);
    }
});
