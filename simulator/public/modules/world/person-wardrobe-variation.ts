import * as THREE from 'three';
import kit from '../../assets/models/props/people-ru-v2.mesh.json';

type Outfit = keyof typeof kit.meta.outfits;
const zones = ['skin', 'hair', 'top', 'bottom', 'shoes', 'accent'] as const;
export type CivilianPalette = Readonly<Record<typeof zones[number], number>>;
type Fabrics = readonly [number, number, number, number];

// Outer garment, trousers/skirt, shoes and small accessories. Variant zero retains the authored outfit.
const fabrics: readonly Fabrics[] = [
    [0x974854, 0x343e50, 0x4a3534, 0xe7bf9c],
    [0x486658, 0x514b49, 0x594638, 0xd7b99b], [0xca9364, 0x43576a, 0x554945, 0x6c4548],
    [0x617b9a, 0x474454, 0x49464a, 0xe7cfa1], [0x946f86, 0x394751, 0x5a4549, 0xd0a47d],
    [0xb85f44, 0x504d43, 0x56443a, 0xe4c49b], [0x698c8b, 0x384950, 0x51483c, 0xebbf8d],
    [0xb6a68d, 0x41454e, 0x544238, 0x80515f], [0x444964, 0x736b65, 0x423e42, 0xc3a88d],
    [0xb38a9a, 0x544456, 0x584447, 0xe3ceaf], [0x7d895e, 0x474b4b, 0x675341, 0xe1b078],
    [0x526170, 0x7b7166, 0x444449, 0xb47c65], [0xab824e, 0x45495b, 0x594b40, 0x668681],
    [0x67829b, 0x535e5a, 0x554942, 0xd69882], [0x845d5b, 0x4e5053, 0x493e37, 0xc8bc94],
];
const school: readonly Fabrics[] = [
    [0xe8e5da, 0x59565e, 0x493c39, 0x406462], [0xdce5eb, 0x354f48, 0x3c393b, 0x835563],
    [0xeee4d9, 0x554841, 0x503b35, 0x61516c], [0xdae2df, 0x3d4c67, 0x3d3c3b, 0x974e49],
];
const original = new Map<string, CivilianPalette>();
for (const name of Object.keys(kit.meta.outfits) as Outfit[]) {
    const [skin, hair, top, bottom, shoes, accent] = kit.meta.models[name].paletteSRGB.map(hex => parseInt(hex, 16));
    original.set(name, { skin, hair, top, bottom, shoes, accent });
}
const color = (hex: number) => new THREE.Color(hex);
const palettes = new Map<string, CivilianPalette>();

/** Reuse the resident's skin and hair when selecting another outfit. Inputs and outputs are packed sRGB. */
export function wardrobePalette(outfit: string, variant: number, skin?: number, hair?: number): CivilianPalette {
    const base = original.get(outfit);
    if (!base) throw new RangeError('Unknown civilian outfit ' + outfit);
    const count = fabrics.length + 1, n = Number.isFinite(variant) ? Math.trunc(variant) : 0;
    const index = (n % count + count) % count;
    const key = [outfit, index, skin ?? base.skin, hair ?? base.hair].join(':');
    const saved = palettes.get(key);
    if (saved) return saved;
    let { top, bottom, shoes, accent } = base;
    if (index) {
        const look = kit.meta.outfits[outfit as Outfit];
        [top, bottom, shoes, accent] = fabrics[index - 1];
        if (look.season === 'school') {
            [top, bottom, shoes, accent] = school[(index - 1) % school.length];
            if ('top' in look && look.top === 'blazer') [top, bottom, accent] = [bottom, color(bottom).multiplyScalar(.78).getHex(), top];
        } else if ('top' in look && look.top === 'dress') {
            bottom = color(top).multiplyScalar(.83).getHex();
        }
    }
    const result = Object.freeze({ skin: skin ?? base.skin, hair: hair ?? base.hair, top, bottom, shoes, accent });
    if (palettes.size >= 128) palettes.delete(palettes.keys().next().value!);
    palettes.set(key, result);
    return result;
}

// These extra swatches are the two-dye mixes used for surfaced tailoring, nails and shoemaking.
// The six leading slots retain the order of the Blender _ZONE attribute at every distance.
function swatches(p: CivilianPalette, segment: string, outfit: Outfit) {
    const values = zones.map(zone => color(p[zone]));
    const [skin, , cloth, , leather, accent] = values;
    if (segment === 'torso') values.push(cloth.clone().lerp(accent, .12));
    if (segment.startsWith('foreArm')) values.push(skin.clone().lerp(color(0xf1baaa), .3));
    if (segment.startsWith('foot')) {
        const look = kit.meta.outfits[outfit];
        const sneakers = 'footwear' in look ? look.footwear === 'sneakers' : outfit === 'Child_TeeShorts';
        values.push(
            leather.clone().lerp(color(0xe4ddca), sneakers ? .47 : .19),
            sneakers ? accent.clone().lerp(leather, .55) : leather.clone().lerp(color(0xaa8e7c), .13),
            (sneakers ? accent : leather).clone().lerp(leather, .45),
            accent.clone().lerp(leather, .68),
        );
    }
    return values;
}

type Binding = { swatch: number; shade: number };
type PaintPlan = { slots: Uint16Array; bindings: Binding[]; reference: THREE.Color[] };
const plans = new WeakMap<THREE.BufferGeometry, Map<string, PaintPlan>>();
// More precision than a baked sRGB swatch, including linear stitch highlights greater than one.
const rgbKey = (r: number, g: number, b: number) =>
    Math.round(r * 16384) * 4294967296 + Math.round(g * 16384) * 65536 + Math.round(b * 16384);

/** LODs quantise the original dyes to sRGB. Fit the remaining quantisation error along the dye's brightness axis. */
function nearest(value: THREE.Color, reference: THREE.Color[], allowed: Set<number>): Binding {
    let error = Infinity, swatch = 0, shade = 0;
    for (const i of allowed) {
        const dye = reference[i];
        const length = dye.r ** 2 + dye.g ** 2 + dye.b ** 2;
        const t = THREE.MathUtils.clamp((value.r * dye.r + value.g * dye.g + value.b * dye.b) / Math.max(1e-10, length), .25, 1.8);
        const distance = (value.r - t * dye.r) ** 2 + (value.g - t * dye.g) ** 2 + (value.b - t * dye.b) ** 2;
        if (distance < error) { error = distance; swatch = i; shade = t; }
    }
    return { swatch, shade };
}

function paintPlan(name: string, base: THREE.BufferGeometry, outfit: Outfit, segment: string, headwear: boolean): PaintPlan {
    const key = name + (headwear ? ':hat' : '');
    let byName = plans.get(base);
    if (!byName) { byName = new Map(); plans.set(base, byName); }
    const saved = byName.get(key);
    if (saved) return saved;
    const [part] = kit.assets[name as keyof typeof kit.assets];
    const reference = swatches(original.get(outfit)!, segment, outfit);
    const allowed = new Set(part.zone.filter(zone => !headwear || zone >= 2));
    for (let i = zones.length; i < reference.length; i++) allowed.add(i);
    // Both the unmodified Blender vertices and the majority of baked faces have exact source swatches.
    const known = new Map<number, Binding>(), rgb = new THREE.Color();
    for (let i = 0; i < part.zone.length; i++) {
        const swatch = part.zone[i];
        if (headwear && swatch === 0) continue;
        const binding = { swatch, shade: part.shade[i] };
        rgb.fromArray(part.color, i * 3);
        known.set(rgbKey(rgb.r, rgb.g, rgb.b), binding);
        rgb.setHex(rgb.getHex());
        known.set(rgbKey(rgb.r, rgb.g, rgb.b), binding);
    }
    const colors = base.getAttribute('color'), slots = new Uint16Array(colors.count);
    const bindings: Binding[] = [], unique = new Map<number, number>();
    for (let i = 0; i < colors.count; i++) {
        rgb.fromBufferAttribute(colors, i);
        const k = rgbKey(rgb.r, rgb.g, rgb.b);
        let slot = unique.get(k);
        if (slot === undefined) {
            slot = bindings.length;
            bindings.push(known.get(k) ?? nearest(rgb, reference, allowed));
            unique.set(k, slot);
        }
        slots[i] = slot;
    }
    const plan = { slots, bindings, reference };
    byName.set(key, plan);
    return plan;
}

/** A variant owns its colour buffer, while all silhouettes share the original topology and normals. */
export function recolourCivilian(name: string, base: THREE.BufferGeometry, palette: CivilianPalette, part?: 'headwear'): THREE.BufferGeometry {
    const split = name.indexOf('_', name.indexOf('_') + 1);
    const outfit = name.slice(0, split) as Outfit, segment = name.slice(split + 1);
    const source = original.get(outfit), colors = base.getAttribute('color');
    if (!source || !colors || !Object.hasOwn(kit.assets, name) || base.userData.civilianPortrait) return base;
    if (zones.every(zone => palette[zone] === source[zone])) return base;
    const headwear = part === 'headwear';
    const { slots, bindings, reference } = paintPlan(name, base, outfit, segment, headwear);
    const target = swatches(palette, segment, outfit);
    if (headwear) target[1] = reference[1]; // The felt ribbon occupies the hair slot in the Blender source.
    const deltas = bindings.map(({ swatch, shade }) => {
        const from = reference[swatch], to = target[swatch];
        return new THREE.Vector3(to.r - from.r, to.g - from.g, to.b - from.b).multiplyScalar(shade);
    });
    if (deltas.every(d => d.lengthSq() === 0)) return base;
    const painted = new THREE.BufferAttribute(new Float32Array(colors.count * 3), 3);
    for (let i = 0; i < colors.count; i++) {
        const d = deltas[slots[i]];
        painted.setXYZ(i,
            THREE.MathUtils.clamp(colors.getX(i) + d.x, 0, 1),
            THREE.MathUtils.clamp(colors.getY(i) + d.y, 0, 1),
            THREE.MathUtils.clamp(colors.getZ(i) + d.z, 0, 1));
    }
    const result = new THREE.BufferGeometry();
    result.name = base.name;
    result.setIndex(base.index);
    for (const [key, attr] of Object.entries(base.attributes)) result.setAttribute(key, key === 'color' ? painted : attr);
    result.groups = base.groups.map(group => ({ ...group }));
    result.drawRange = { ...base.drawRange };
    result.boundingSphere = base.boundingSphere;
    result.boundingBox = base.boundingBox;
    result.userData = { ...base.userData };
    return result;
}
