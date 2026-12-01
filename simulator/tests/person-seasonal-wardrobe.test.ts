import * as THREE from 'three';
import kit from '../public/assets/models/props/people-ru-v2.mesh.json';
import { createPerson, dressPerson, poseNow, promoteCivilian } from '../public/modules/world/actors.js';
import { civilianOutfit, civilianSex, type BodyProfile } from '../public/modules/world/person-model.js';

describe('seasonal civilian clothing', () => {
    it.each(Object.keys(kit.meta.profiles) as BodyProfile[])('keeps the %s resident in the same profile and sex through all seasons', profile => {
        for (const sex of ['female', 'male'] as const) {
            for (const season of ['spring', 'summer', 'autumn', 'winter'] as const) {
                for (const school of [false, true]) {
                    const item = civilianOutfit(profile, 31, season, school, false, sex);
                    const meta = kit.meta.outfits[item];
                    expect([meta.profile, meta.silhouette]).toEqual([profile, sex]);
                    const mild = season === 'spring' || season === 'autumn';
                    expect(meta.season).toBe(mild ? (school && (profile === 'Schoolkid' || profile === 'Teen') ? 'school' : 'midseason') : season);
                }
            }
        }
        for (const season of ['summer','winter','autumn'] as const) {
            expect(kit.meta.outfits[civilianOutfit(profile, 75, season)].silhouette).toBe(civilianSex(profile, 75));
        }
    });

    it('tucks the concealed upper thigh inside each articulated skirt or coat', () => {
        const cuts = new Set(['dress', 'straight', 'flared', 'pleated', 'longCoat', 'longPuffer']);
        for (const [outfit, meta] of Object.entries(kit.meta.outfits)) {
            if (!('bottom' in meta) || !cuts.has(meta.bottom)) continue;
            for (const side of ['L','R']) {
                const name = (outfit + '_thigh_' + side) as keyof typeof kit.assets;
                const p = kit.assets[name][0].position;
                let hipWidth = 0, kneeWidth = 0;
                const knee = Math.min(...p.filter((_,i) => i % 3 === 2)) + .05;
                for (let i = 0; i < p.length; i += 3) {
                    if (p[i + 2] >= 0) hipWidth = Math.max(hipWidth, Math.abs(p[i + 1]));
                    if (p[i + 2] <= knee) kneeWidth = Math.max(kneeWidth, Math.abs(p[i + 1]));
                }
                expect(hipWidth).toBeLessThan(kneeWidth * .55);
            }
        }
    });

    it('keeps the same family member and rig when a closed skirt replaces winter clothing', () => {
        const summer = civilianOutfit('Adult', 15, 'summer', false, true, 'female');
        const father = civilianOutfit('Adult', 15, 'summer', false, false, 'male');
        expect(summer).toBe('Adult_SummerDress');
        expect(father).toBe('Adult_LinenShirt');
        const person = createPerson('civilian', 15, { sex: 'female', identity: 9, silhouetteOnly: true,
            outfit: civilianOutfit('Adult', 15, 'winter', false, true, 'female') });
        const look = person.appearance, legs = person.legs;
        dressPerson(person, summer);
        promoteCivilian(person);
        expect(person.appearance).toBe(look);
        expect(person.legs).toBe(legs);
        expect(createPerson('civilian', 15, { outfit: 'Teen_SummerShirt', silhouetteOnly: true }).appearance?.sex).toBe('male');
        const mesh = person.chest, p = mesh.geometry.getAttribute('position');
        const vertex = new THREE.Vector3(), right: number[] = [], left: number[] = [];
        for (let i = 0; i < p.count; i++) {
            if (p.getZ(i) < -.32 && Math.abs(p.getX(i)) < .07) (p.getY(i) < 0 ? right : left).push(i);
        }
        expect(Math.min(left.length, right.length)).toBeGreaterThan(1);
        const hemX = (indices: number[]) => indices.reduce((sum, i) => sum + mesh.getVertexPosition(i, vertex).x, 0) / indices.length;
        const advances = [0, Math.PI].map(phase => {
            person.phase = phase; person.motion.vs = 1.4; person.motion.init = false;
            poseNow(person, 'walk', 0);
            return hemX(right) - hemX(left);
        });
        expect(advances[0] * advances[1]).toBeLessThan(-.008);
        person.motion.init = false; poseNow(person, 'sit', 0);
        expect(Math.min(hemX(right), hemX(left))).toBeGreaterThan(.20);
        dressPerson(person, father);
        expect(person.chest.geometry.morphAttributes.position).toBeUndefined();
    });
});
