import * as THREE from 'three';
import kit from '../public/assets/models/props/people-ru-v2.mesh.json';
import { peopleGeometry, simplifiedSegment, type CivilianOutfit } from '../public/modules/world/person-model.js';
import { recolourCivilian, wardrobePalette, type CivilianPalette } from '../public/modules/world/person-wardrobe-variation.js';

const outfits = Object.keys(kit.meta.outfits) as CivilianOutfit[];
const slots = ['skin', 'hair', 'top', 'bottom', 'shoes', 'accent'] as const;
const skin = 0x96684e, hair = 0x50382d;

test('one identity keeps skin and hair when changing clothes, with coordinated school blazers and shirts', () => {
    for (const outfit of outfits) {
        expect(wardrobePalette(outfit, 0).top).toBe(parseInt(kit.meta.models[outfit].paletteSRGB[2], 16));
        expect(wardrobePalette(outfit, 13, skin, hair)).toMatchObject({ skin, hair });
        expect(wardrobePalette(outfit, 29, skin, hair)).toBe(wardrobePalette(outfit, 13, skin, hair));
    }
    const tops = Array.from({ length: 16 }, (_, variant) => wardrobePalette('Adult_JacketCap', variant).top);
    expect(new Set(tops).size).toBe(16);
    for (let variant = 1; variant < 16; variant++) {
        const shirt = wardrobePalette('Schoolkid_UniformSkirt', variant);
        const blazer = wardrobePalette('Teen_SchoolBlazer', variant);
        expect(blazer.top).toBe(shirt.bottom);
        expect(blazer.accent).toBe(shirt.top);
    }
});

test('shirt fabric, cuff trim, gloves and skin follow the original Blender zone and shade for all outfits', () => {
    let worst = 0;
    for (const outfit of outfits) {
        const palette = wardrobePalette(outfit, 5, skin, hair);
        const target = slots.map(slot => new THREE.Color(palette[slot]));
        for (const segment of ['torso', 'upperArm_L', 'foreArm_R', 'foot_R', 'head']) {
            const name = outfit + '_' + segment, [part] = kit.assets[name as keyof typeof kit.assets];
            const base = new THREE.BufferGeometry();
            base.setAttribute('color', new THREE.Float32BufferAttribute(part.color, 3));
            base.setAttribute('position', new THREE.Float32BufferAttribute(part.position, 3));
            base.setIndex(part.index);
            expect(recolourCivilian(name, base, wardrobePalette(outfit, 0))).toBe(base);
            const painted = recolourCivilian(name, base, palette);
            expect(painted.index).toBe(base.index);
            expect(painted.getAttribute('position')).toBe(base.getAttribute('position'));
            const colors = painted.getAttribute('color');
            for (let i = 0; i < part.zone.length; i++) {
                const dye = target[part.zone[i]], shade = part.shade[i];
                worst = Math.max(worst, Math.abs(colors.getX(i) - Math.min(1, dye.r * shade)),
                    Math.abs(colors.getY(i) - Math.min(1, dye.g * shade)), Math.abs(colors.getZ(i) - Math.min(1, dye.b * shade)));
            }
        }
    }
    expect(worst).toBeLessThan(.0001);
});

test('all distances retain geometry and the same jacket dye while the textured head and felt ribbon keep their own materials', () => {
    const outfit = 'Adult_JacketCap', name = outfit + '_torso';
    const palette = wardrobePalette(outfit, 6, skin, hair);
    const old = new THREE.Color(wardrobePalette(outfit, 0).top), next = new THREE.Color(palette.top);
    const value = new THREE.Color(), result = new THREE.Color();
    for (const base of [peopleGeometry(name), ...([1, 2, 3] as const).map(level => simplifiedSegment(outfit, 'torso', level))]) {
        const before = base.getAttribute('color'), painted = recolourCivilian(name, base, palette);
        expect(painted.getAttribute('normal')).toBe(base.getAttribute('normal'));
        expect(painted.index).toBe(base.index);
        expect(painted.getAttribute('color')).not.toBe(before);
        let fabric = 0;
        for (let i = 0; i < before.count; i++) {
            value.fromBufferAttribute(before, i);
            const shade = value.g / old.g;
            if (Math.abs(value.r - old.r * shade) > .002 || Math.abs(value.b - old.b * shade) > .002) continue;
            result.fromBufferAttribute(painted.getAttribute('color'), i);
            if (Math.abs(result.r - next.r * shade) < .02 && Math.abs(result.b - next.b * shade) < .02) fabric++;
        }
        expect(fabric).toBeGreaterThan(0);
    }
    const head = peopleGeometry('Elder_JacketHat_head');
    expect(recolourCivilian('Elder_JacketHat_head', head, palette)).toBe(head);
    const [raw] = kit.assets.Elder_JacketHat_head, ribbon = raw.zone.findIndex((zone, i) => zone === 1 && raw.color[3 * i] < .15);
    expect(ribbon).toBeGreaterThanOrEqual(0);
    const mask = new THREE.BufferGeometry();
    mask.setAttribute('color', new THREE.Float32BufferAttribute(raw.color.slice(3 * ribbon, 3 * ribbon + 3), 3));
    const blonde: CivilianPalette = { ...wardrobePalette('Elder_JacketHat', 0), hair: 0xe9c383 };
    expect(recolourCivilian('Elder_JacketHat_head', mask, blonde, 'headwear')).toBe(mask);
});

test('finished fingers and tinted nails retain the resident’s skin while winter mittens take the outfit accent', () => {
    for (const outfit of ['Child_TeeShorts', 'Child_SnowsuitBeanie'] as const) {
        const name = outfit + '_foreArm_L', base = peopleGeometry(name);
        const from = wardrobePalette(outfit, 0), to = wardrobePalette(outfit, 1, skin, hair);
        const glove = outfit === 'Child_SnowsuitBeanie', zone = glove ? 'accent' : 'skin';
        const before = new THREE.Color(from[zone]), after = new THREE.Color(to[zone]);
        const expected = [[before, after]];
        if (!glove) {
            for (const shade of [.9, 1.05]) {
                const nail = (tone: THREE.Color) => tone.clone().lerp(new THREE.Color(0xf1baaa), .3).multiplyScalar(shade);
                expected.push([nail(before), nail(after)]);
            }
        }
        const paint = recolourCivilian(name, base, to).getAttribute('color'), source = base.getAttribute('color');
        const pos = base.getAttribute('position'), actual = new THREE.Color(), counts = expected.map(() => 0);
        let error = 0;
        for (let i = 0; i < pos.count; i++) {
            if (pos.getZ(i) > -.18) continue;
            actual.fromBufferAttribute(source, i);
            for (const [j, [old, next]] of expected.entries()) {
                if (Math.abs(actual.r - old.r) + Math.abs(actual.g - old.g) + Math.abs(actual.b - old.b) > 1e-5) continue;
                counts[j]++;
                error = Math.max(error, Math.abs(paint.getX(i) - next.r), Math.abs(paint.getY(i) - next.g), Math.abs(paint.getZ(i) - next.b));
            }
        }
        expect(counts.every(count => count > 10)).toBe(true);
        expect(error).toBeLessThan(1e-5);
    }
});
