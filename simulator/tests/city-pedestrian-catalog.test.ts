import {
    hasCityPedestrianProfile, resolveCityPedestrian, streetPedestrianIdentity,
    trainingPedestrianIdentity, type CityAgeGroup, type CityPeopleCatalog
} from '../public/modules/world/city-pedestrian-catalog.js';

function library(): CityPeopleCatalog {
    const items: CityPeopleCatalog['items'] = [];
    const ages: CityAgeGroup[] = ['child', 'teen', 'adult', 'elder'];
    for (const sex of ['female', 'male'] as const) for (const ageGroup of ages) {
        for (const build of ['small', 'slim', 'average', 'broad', 'stocky']) {
            for (const [wardrobe, season, profession] of [
                ['coat', 'winter', 'resident'], ['uniform', 'autumn', 'worker'], ['shirt', 'summer', 'resident']
            ]) items.push({
                id: 'C' + String(items.length + 1).padStart(3, '0'),
                sex, ageGroup, age: ageGroup === 'child' ? 8 : ageGroup === 'teen' ? 15 : ageGroup === 'adult' ? 30 : 75,
                height: 1.5, build, wardrobe, season, profession,
            });
        }
    }
    return { items };
}

test('preserves identity, sex and age, and keeps build across wardrobe changes', () => {
    const cast = library();
    const input = { sex: 'male', profile: 'Schoolkid', identity: streetPedestrianIdentity(220, 1) } as const;
    const summer = resolveCityPedestrian(cast, { ...input, season: 'summer' })!;
    const winter = resolveCityPedestrian(cast, { ...input, season: 'winter' })!;
    const worker = resolveCityPedestrian(cast, { ...input, profession: 'worker' })!;
    expect(summer).toMatchObject({ ageGroup: 'child', sex: 'male', wardrobe: 'shirt' });
    expect(winter).toMatchObject({ build: summer.build, wardrobe: 'coat' });
    expect(worker).toMatchObject({ build: summer.build, wardrobe: 'uniform' });
    expect(resolveCityPedestrian(cast, { ...input, season: 'summer' })).toBe(summer);
    expect(resolveCityPedestrian({ items: [...cast.items].reverse() }, { ...input, season: 'summer' })?.id).toBe(summer.id);
    expect(streetPedestrianIdentity(220, 1)).not.toBe(trainingPedestrianIdentity(220, 1));
});

test('has no cross-age or cross-sex substitute when only an incomplete catalogue is available', () => {
    const cast = { items: library().items.filter(item => item.ageGroup === 'adult' && item.sex === 'female') };
    expect(hasCityPedestrianProfile(cast, { profile: 'Adult', sex: 'female' })).toBe(true);
    expect(resolveCityPedestrian(cast, { profile: 'Adult', sex: 'male', identity: 15 })).toBeUndefined();
    expect(resolveCityPedestrian(cast, { profile: 'Child', sex: 'female', identity: 15 })).toBeUndefined();
});

test('recognises authored wardrobe styles and shoulder-season clothing', () => {
    const cast = { items: library().items.filter(item => item.ageGroup === 'adult' && item.sex === 'female')
        .map(item => ({ ...item, profession: undefined, wardrobeStyle: item.wardrobe === 'uniform' ? 'construction' : 'casual',
            season: item.season === 'autumn' ? 'shoulder' : item.season })) };
    const look = { sex: 'female', profile: 'Adult', identity: 1 } as const;
    expect(resolveCityPedestrian(cast, { ...look, season: 'spring' })?.season).toBe('shoulder');
    expect(resolveCityPedestrian(cast, { ...look, profession: 'worker' })?.wardrobeStyle).toBe('construction');
});

test('the deterministic selector reaches all 120 variants across a regular identity sequence', () => {
    const cast = library(), selected = new Set<string>();
    for (const sex of ['female', 'male'] as const) {
        for (const profile of ['Schoolkid', 'Teen', 'Adult', 'Elder'] as const) {
            for (let i = 0; i < 350; i++) {
                selected.add(resolveCityPedestrian(cast, { profile, sex, identity: trainingPedestrianIdentity(i, i % 10) })!.id);
            }
        }
    }
    expect(selected.size).toBe(120);
});
