import * as THREE from 'three';
import wardrobe from '../public/assets/models/props/people-ru-v2.mesh.json';
import { peopleGeometry, simplifiedSegment, type CivilianOutfit } from '../public/modules/world/person-model.js';
import { createPerson, dressPerson, promoteCivilian } from '../public/modules/world/actors.js';
import { outfitAppearance } from '../public/modules/world/person-appearance.js';

test('every civilian portrait fits its own rig, atlas and two facial expressions', () => {
    for (const outfit of Object.keys(wardrobe.meta.outfits) as CivilianOutfit[]) {
        const head = peopleGeometry(outfit + '_head');
        const { profile } = wardrobe.meta.outfits[outfit];
        const height = wardrobe.meta.profiles[profile as keyof typeof wardrobe.meta.profiles].lengths.head;
        const pos = head.getAttribute('position'), uv = head.getAttribute('uv');
        expect(head.groups).toHaveLength(0);
        expect(head.userData.civilianPortrait).toBe(true);
        expect(uv.count).toBe(pos.count);
        expect(uv.array.every(v => Number.isFinite(v) && v >= 0 && v <= 1)).toBe(true);
        const rest = new THREE.Box3().setFromBufferAttribute(pos as THREE.BufferAttribute);
        expect(rest.max.z).toBeCloseTo(height, 4);
        expect(rest.min.z).toBeLessThan(-.25 * height);
        expect(head.morphTargetsRelative).toBe(true);
        const expressions = head.morphAttributes.position ?? [];
        expect(expressions.map(attr => attr.name)).toEqual(['Blink', 'Look left']);
        for (const expression of expressions) {
            expect(expression.count).toBe(pos.count);
            expect(expression.array.some(value => Math.abs(value) > .0001)).toBe(true);
        }
        const distant = simplifiedSegment(outfit, 'head', 1);
        expect(distant.morphAttributes.position).toBeUndefined();
        expect(distant.index!.count / 3).toBeLessThan(110);
    }
});

const groups = [
    'Child_TeeShorts','Child_SnowsuitBeanie','Schoolkid_UniformTrouser','Schoolkid_UniformSkirt',
    'Teen_Tracksuit','Teen_BlouseFlaredSkirt','Adult_JacketCap','Adult_SummerDress','Elder_JacketHat','Elder_CoatScarf',
] as const;

// Sample only the skin across cheeks, lips, nose and jaw, excluding the scalp,
// hair, clothing and all colour attributes. Recolouring alone cannot pass.
function facialLandmarks(head: THREE.BufferGeometry, height: number) {
    const p=head.getAttribute('position'), points:number[]=[];
    for (let i=0;i<3500;i+=9) {
        const x=p.getX(i), z=p.getZ(i);
        if (x>.025 && z>height*.13 && z<height*.62) {
            points.push(i,Math.round(x*10000),Math.round(p.getY(i)*10000),Math.round(z*10000));
        }
    }
    return points.join(',');
}

test('one hundred identities have distinct facial geometry within their own age and sex group', () => {
    const identities=new Set<string>();
    for (const outfit of groups) {
        const fingerprints=new Set<string>();
        for (let ordinal=0;ordinal<10;ordinal++) {
            const look=outfitAppearance(outfit,ordinal);
            const head=peopleGeometry(outfit+'_head',look);
            const h=wardrobe.meta.profiles[look.profile].lengths.head;
            fingerprints.add(facialLandmarks(head,h));
            identities.add(look.id);
        }
        expect(fingerprints.size).toBe(10);
    }
    expect(identities.size).toBe(100);
});

test('promotion and a wardrobe change preserve the person and their facial landmarks', () => {
    const person=createPerson('civilian',71,{profile:'Adult',outfit:'Adult_JacketCap',identity:6,silhouetteOnly:true});
    const original=person.appearance, mesh=person.portrait!.mesh;
    expect(mesh.geometry.userData.civilianPortrait).toBeUndefined();
    promoteCivilian(person);
    const fingerprint=facialLandmarks(mesh.geometry,person.size.head/person.scale);
    dressPerson(person,'Adult_SummerDress');
    expect(person.appearance).toBe(original);
    expect(facialLandmarks(mesh.geometry,person.size.head/person.scale)).toBe(fingerprint);
    expect(mesh.morphTargetInfluences).toHaveLength(2);
});
