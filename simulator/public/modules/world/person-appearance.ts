import kit from '../../assets/models/props/people-ru-v2.mesh.json';

type Profile = keyof typeof kit.meta.profiles;
export type CivilianSex = 'female' | 'male';
export type CivilianAppearance = Readonly<{
    id: string; profile: Profile; sex: CivilianSex; index: number;
    skin: number; hair: number; iris: number; wardrobe: number; haircut: string;
    features: readonly number[];
    breadth: number; jaw: number; lowerFace: number;
}>;
const skinTones = [0xdbad93,0xc79977,0xab7b60,0xe3baa0,0x96684f,0xbb876c,0xd1a088,0xdeac8c,0xac806a,0xc1947b];
const hairTones = [0x382a22,0x6a4832,0x302725,0x905e3f,0x614032,0x856549,0x4c3b2e,0x9b7a50,0x382f2a,0x734937];
const silver = [0x928981,0xafaaa0,0x746e66,0xbbada4,0x8e8477,0x706459,0xbaafa1,0xccc1b2,0x857a70,0x9d9790];
const familyOrder: Profile[] = ['Child','Schoolkid','Teen','Adult','Elder'];
const haircuts = {
    male: ['Hair_short02','Hair_bob02','Hair_short02','Hair_short04','Hair_short04','Hair_short02','Hair_short02','Hair_ponytail01','Hair_short04','Hair_short02'],
    female: ['Hair_short04','Hair_ponytail01','Hair_bob01','Hair_ponytail01','Hair_short02','Hair_bob01','Hair_short04','Hair_bob02','Hair_ponytail01','Hair_bob02'],
};
const appearances = new Map<string,CivilianAppearance>();

export function outfitAppearance(outfit: keyof typeof kit.meta.outfits, ordinal: number) {
    const meta=kit.meta.outfits[outfit];
    return civilianAppearance(meta.profile as Profile,meta.silhouette as CivilianSex,ordinal);
}

/** Ten reproducible sets of facial proportions in each of the ten age/sex groups.
 * The ordinal is independent of clothing, season, camera distance and animation. */
export function civilianAppearance(profile: Profile, sex: CivilianSex, ordinal: number): CivilianAppearance {
    const index = Number.isFinite(ordinal) ? ((Math.trunc(ordinal) % 10) + 10) % 10 : 0;
    const id = profile + '/' + sex + '/' + index;
    const cached = appearances.get(id);
    if (cached) return cached;
    const group = familyOrder.indexOf(profile)*2 + Number(sex === 'female');
    const complexion=(index*3+group*7)%10, shade=(index*7+group*3)%10;
    const cuts = haircuts[sex];
    const bald=sex==='male' && ((profile==='Elder' && (index===1 || index===6)) || (profile==='Adult' && index===7));
    const steps = [1,3,7,9,3,1,7,9], offsets = [0,5,7,2,4,8,1,6];
    const strength = profile === 'Child' ? .61 : profile === 'Schoolkid' ? .72 : .85;
    const features = steps.map((step,i) => ((((step*index+offsets[i]+group*(i+1))%10)/4.5)-1)*strength);
    const result = Object.freeze({
        id, profile, sex, index, features:Object.freeze(features),
        skin:skinTones[complexion], hair:(profile === 'Elder' ? silver : hairTones)[shade],
        iris:(index+group)%3, wardrobe:(index+group)%4, haircut:bald ? 'bald' : cuts[(index+group)%cuts.length],
        breadth:[-.10,.12,.02,-.04,.11,-.06,.04,-.09,.075,-.02][(index+group)%10],
        jaw:[.12,-.14,-.095,.14,-.055,.10,-.13,.015,.07,-.04][(index+group)%10],
        lowerFace:[-.032,.045,-.065,.032,.055,-.035,.015,.049,-.042,-.018][(index+group)%10],
    });
    appearances.set(id,result);
    return result;
}
