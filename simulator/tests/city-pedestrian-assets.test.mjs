import { expect, test } from '@jest/globals';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const folder = 'public/assets/models/people/city';
const read = file => readFileSync(path.join(folder,file));
const catalog = JSON.parse(read('catalog.json')).items;
const tiers = JSON.parse(read('lod/manifest.json')).files;

function checkGlb(file, receipt, limit) {
    const data = read(file);
    expect(createHash('sha256').update(data).digest('hex')).toBe(receipt.sha256);
    expect(data.length).toBe(receipt.bytes);
    expect(data.readUInt32LE(8)).toBe(data.length);
    const gltf = JSON.parse(data.toString('utf8',20,20+data.readUInt32LE(12)));
    const count = gltf.meshes.flatMap(m=>m.primitives).reduce((sum,p)=>sum+gltf.accessors[p.indices].count/3,0);
    expect(count).toEqual(receipt.triangles);
    expect(count).toBeLessThanOrEqual(limit);
    return gltf;
}

test('all 40 combinations contain three unique rigs with the common joint hierarchy and seven clips', () => {
    expect(catalog).toHaveLength(120);
    expect(new Set(catalog.map(x=>x.sha256)).size).toBe(120);
    const cells=new Map(), textures=new Set();
    let hierarchy;
    for(const x of catalog){
        const key=[x.sex,x.ageGroup,x.build].join('/');
        cells.set(key,(cells.get(key)||0)+1);
        const g=checkGlb(x.url,x,13000);
        const joints=g.skins[0].joints;
        const bones=joints.map(j=>[g.nodes[j].name,(g.nodes[j].children??[]).filter(i=>joints.includes(i)).map(i=>g.nodes[i].name).sort()]).sort();
        hierarchy??=bones;
        expect(bones).toHaveLength(65);
        expect(bones).toEqual(hierarchy);
        expect(g.animations.map(c=>c.name).sort()).toEqual(['Idle','Phone','Run','Sit','Talk','Wait','Walk']);
        for(const im of g.images){
            expect(im.uri).toMatch(/^(?:\.\/)?textures\/[\w.-]+\.webp$/);
            textures.add(im.uri);
        }
    }
    expect(cells.size).toBe(40);
    expect(new Set(cells.values())).toEqual(new Set([3]));
    for(const f of textures)expect(read(f).toString('ascii',8,12)).toBe('WEBP');
    expect(textures.size).toBe(readdirSync(path.join(folder,'textures')).length);
});

test('all 240 GPU models match their hero receipt and carry walk, run and a seated pose within the atlas budget',()=>{
    let texels = 0;
    expect(Object.keys(tiers).sort()).toEqual(catalog.map(x=>x.id).sort());
    for(const x of catalog){
        const pair=tiers[x.id];
        expect(pair.rawSha256).toBe(x.rawSha256);
        for(const name of ['mid','far']){
            const g=checkGlb('lod/'+x.id+'_'+name+'.glb',pair[name],3000);
            const mesh=g.meshes[0], prim=mesh.primitives[0];
            expect(prim.targets).toHaveLength(13);
            expect(mesh.extras.targetNames[12]).toBe('Sit');
            expect(mesh.extras.seatHeight).toBeGreaterThan(.25);
            expect(mesh.extras.seatHeight).toBeLessThan(.7);
            texels += g.accessors[prim.attributes.POSITION].count * 2 * prim.targets.length;
            for(const target of prim.targets){
                const accessor=g.accessors[target.POSITION];
                expect(accessor.count).toBe(g.accessors[prim.attributes.POSITION].count);
                expect(accessor.type).toBe('VEC3');
            }
        }
        expect(pair.far.triangles).toBeLessThan(pair.mid.triangles);
    }
    expect(texels).toBeLessThanOrEqual(2048 * 2048);
});
