import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import library from '../../assets/models/props/people-face-close.json';
import atlas from '../../assets/models/props/people-face-atlas.json';
import kit from '../../assets/models/props/people-ru-v2.mesh.json';
import { hatTrim } from './person-hat-trim.js';
import type { CivilianAppearance } from './person-appearance.js';
import { recolourCivilian, wardrobePalette } from './person-wardrobe-variation.js';

type Outfit = keyof typeof kit.meta.outfits;
type Surface = keyof typeof library.surfaces;
type Family = keyof typeof library.families;
type PackedMorph = { at: string; xyz: string };
const decodeMorph = (shape: PackedMorph) => ({ at: new Uint16Array(unpack(shape.at)), xyz: new Int16Array(unpack(shape.xyz)) });
const traits = new Map<Surface, ReturnType<typeof decodeMorph>[][]>();
const regions: Record<string, number[]> = atlas.regions;
const materials: Record<string, { tint?: { gain: number; default: string } | null; baseColorFactor: number[] }> = atlas.materials;
const legacyHats: Record<string, string> = {
    Adult_JacketCap: 'cap', Adult_TrenchScarf: 'kerchief', Elder_CoatScarf: 'kerchief',
    Elder_JacketHat: 'hat', Child_SnowsuitBeanie: 'knit', Child_TeeShorts: 'short',
};
const topology = new Map<Surface, { index: Uint16Array; uv: Uint16Array }>();
let portraitMaterial: THREE.MeshStandardMaterial | undefined;
const traitStrength = [.72,.82,.71,.64,.78,.70,.48,.65];

function previewTexture() {
    const {size,colors,pixels} = atlas.preview;
    const palette = new Uint8Array(unpack(colors)), runs = new Uint8Array(unpack(pixels));
    const rgba = new Uint8Array(size*size*4);
    for (let r=0, p=0; r<runs.length;) {
        const block = runs[r++], count = 1+(block&127), literal = block>=128;
        const repeated = literal ? 0 : runs[r++];
        for (let i=0;i<count;i++) {
            const offset = (literal ? runs[r++] : repeated)*4;
            rgba[p++]=palette[offset]; rgba[p++]=palette[offset+1];
            rgba[p++]=palette[offset+2]; rgba[p++]=palette[offset+3];
        }
    }
    const texture = new THREE.DataTexture(rgba,size,size);
    texture.name = 'Civilian portrait preview';
    texture.magFilter = texture.minFilter = THREE.LinearFilter;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    return texture;
}

export function faceMaterial() {
    if (!portraitMaterial) {
        portraitMaterial = new THREE.MeshStandardMaterial({
            name: 'Civilian portrait', vertexColors: true, roughness: .8,
            alphaTest: .30, side: THREE.DoubleSide,
        });
        if (typeof document !== 'undefined' && typeof document.createElementNS === 'function') {
            const material = portraitMaterial;
            // A decoded atlas is available on the very first frame, even when the network fails.
            // This preserves pupils and the alpha masks of eyelashes, eyebrows and hair cards.
            const preview = previewTexture();
            material.map = preview;
            const pending = new THREE.TextureLoader().load(new URL('../../assets/models/props/people-face-atlas.webp', import.meta.url).href, texture => {
                texture.flipY = false;
                texture.colorSpace = THREE.SRGBColorSpace;
                texture.anisotropy = 4;
                material.map = texture;
                material.needsUpdate = true;
                preview.dispose();
            }, undefined, () => {
                // Keep the embedded atlas usable for this session.
                pending.dispose();
            });
        }
    }
    return portraitMaterial;
}

function unpack(text: string) {
    const binary = atob(text), bytes = new Uint8Array(binary.length);
    for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes.buffer;
}

function surfaceTopology(key: Surface) {
    let entry = topology.get(key);
    if (!entry) {
        const part = library.surfaces[key];
        entry = { index: new Uint16Array(unpack(part.index)), uv: new Uint16Array(unpack(part.uv)) };
        topology.set(key, entry);
    }
    return entry;
}

function atlasUVs(input: Uint16Array, region: number[]) {
    const [x,y,w,h] = region, [width,height] = atlas.size;
    const dest = new Float32Array(input.length);
    for (let i = 0; i < input.length; i += 2) {
        dest[i] = (x + .5 + input[i] / 65535 * (w - 1)) / width;
        dest[i+1] = (y + .5 + input[i+1] / 65535 * (h - 1)) / height;
    }
    return new THREE.BufferAttribute(dest, 2);
}

const expressions = new Map<Surface, { at: Uint16Array; xyz: Int16Array }[]>();
function addExpressions(family: Family, head: THREE.BufferGeometry, parts: Surface[]) {
    const count = head.getAttribute('position').count;
    const targets = [new Float32Array(count*3), new Float32Array(count*3)];
    let offset = 0;
    const scale = library.scales[family]*.00001;
    for (const key of parts) {
        let shapes = expressions.get(key);
        if (!shapes) {
            shapes = library.surfaces[key].expressions.map(shape => ({
                at: new Uint16Array(unpack(shape.at)), xyz: new Int16Array(unpack(shape.xyz)),
            }));
            expressions.set(key,shapes);
        }
        shapes.forEach(({at,xyz},k) => {
            for (let i=0; i<at.length; i++) {
                const j=(offset+at[i])*3;
                for (let axis=0; axis<3; axis++) targets[k][j+axis]=xyz[i*3+axis]*scale;
            }
        });
        offset += surfaceTopology(key).uv.length/2;
    }
    head.morphTargetsRelative = true;
    head.morphAttributes.position = targets.map((array,i) => {
        const attribute = new THREE.BufferAttribute(array,3);
        attribute.name = i === 0 ? 'Blink' : 'Look left';
        return attribute;
    });
}

function shapePoints(family: Family, key: Surface, appearance?: CivilianAppearance) {
    const p = Float32Array.from(new Int16Array(unpack(library.families[family][key])), value => value*.00001);
    if (!appearance) return p;
    let pairs = traits.get(key);
    if (!pairs) {
        pairs=library.surfaces[key].traits.map(pair => pair.map(decodeMorph));
        traits.set(key,pairs);
    }
    const scale = library.scales[family]*.00001;
    // Keep individual morphs within the neutral family sculpt, especially around the resting lips and eyelids.
    for (const [k,amount] of appearance.features.entries()) {
        const {at,xyz}=pairs[k][Number(amount>0)];
        const weight=Math.abs(amount)*scale*traitStrength[k];
        for (let i=0;i<at.length;i++) {
            const j=at[i]*3;
            p[j]+=xyz[i*3]*weight; p[j+1]+=xyz[i*3+1]*weight; p[j+2]+=xyz[i*3+2]*weight;
        }
    }
    // Apply the same craniofacial proportions to the skin, eye sockets, brows
    // and hair. The lower neck seats on the unchanged animation collar.
    const h=kit.meta.profiles[appearance.profile].lengths.head;
    for (let i=0;i<p.length;i+=3) {
        const x=p[i]/h, y=p[i+1]/h, z=p[i+2]/h;
        const neck=THREE.MathUtils.smoothstep(z,-.02,.16);
        const chin=Math.exp(-(((z-.24)/.19)**2));
        const front=THREE.MathUtils.smoothstep(x,.05,.27);
        const cheeks=Math.exp(-(((Math.abs(y)-.205)/.12)**2+((z-.44)/.125)**2));
        const nose=Math.exp(-((y/.076)**2+((z-.385)/.105)**2));
        p[i+1]*=1+neck*(.69*appearance.breadth+.64*appearance.jaw*chin);
        p[i]+=h*front*(.024*appearance.features[4]*cheeks+.028*appearance.features[2]*nose+.024*appearance.features[3]*chin);
        p[i+2]+=h*appearance.lowerFace*neck*Math.exp(-(((z-.23)/.25)**2));
    }
    return p;
}

function surface(outfit: Outfit, family: Family, key: Surface, appearance?: CivilianAppearance) {
    const look = kit.meta.outfits[outfit], model = kit.meta.models[outfit];
    const elder = key === 'Skin' && look.profile === 'Elder';
    const irisVariant = ['Iris','IrisGreen','IrisBlue'][appearance?.iris ?? parseInt(model.paletteSRGB[0],16) % 3];
    let regionName: string = elder ? ((appearance?.sex ?? look.silhouette) === 'male' ? 'SkinElderMale' : 'SkinElderFemale') : key;
    if (key === 'Iris' && regions[irisVariant]) regionName = irisVariant;
    const hair = new THREE.Color(appearance?.hair ?? parseInt(model.paletteSRGB[1],16));
    const skin = new THREE.Color(appearance?.skin ?? parseInt(model.paletteSRGB[0],16));
    let tint = new THREE.Color(0xffffff);
    if (key === 'Skin') tint = skin;
    else if (key.startsWith('Hair')) tint = hair;
    else if (key === 'Eyebrow') tint = hair.clone().lerp(skin,.18);
    else if (key === 'Eyelash') tint = hair.clone().lerp(skin,.42);
    if (key !== 'Iris') tint.multiplyScalar(materials[regionName].tint?.gain ?? 1);
    const geo = new THREE.BufferGeometry();
    const p = shapePoints(family,key,appearance);
    const rgb = new Float32Array(p.length);
    for (let i = 0; i < rgb.length; i += 3) tint.toArray(rgb, i);
    const topo = surfaceTopology(key);
    geo.setIndex(new THREE.BufferAttribute(topo.index, 1));
    geo.setAttribute('position', new THREE.BufferAttribute(p,3));
    geo.setAttribute('uv', atlasUVs(topo.uv,regions[regionName]));
    geo.setAttribute('color', new THREE.BufferAttribute(rgb,3));
    return geo;
}

function headwear(base: THREE.BufferGeometry, zones: number[], style: string, height: number) {
    const pos = base.getAttribute('position'), color = base.getAttribute('color'), index = base.index!;
    const lookup = new Map<number, number>(), kept: number[] = [];
    for (let i = 0; i < index.count; i += 3) {
        const a = index.getX(i), b = index.getX(i + 1), c = index.getX(i + 2);
        // The felt hat's dark ribbon is assigned to the hair slot in the wardrobe.
        const z = (pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / (3 * height);
        const ribbon = style === 'hat' && zones[a] === 1 && z >= .74 && z <= .79 && color.getX(a) < .15;
        if (zones[a] < 2 && !ribbon) continue;
        for (const original of [a, b, c]) {
            if (!lookup.has(original)) lookup.set(original, lookup.size);
            kept.push(lookup.get(original)!);
        }
    }
    const geom = new THREE.BufferGeometry();
    for (const key of ['position','color','normal']) {
        const attr = base.getAttribute(key), buffer: number[] = [];
        for (const v of lookup.keys()) buffer.push(attr.getX(v),attr.getY(v),attr.getZ(v));
        geom.setAttribute(key,new THREE.Float32BufferAttribute(buffer,3));
    }
    geom.setIndex(kept);
    geom.computeBoundingBox();
    const trim = hatTrim(style,geom);
    if (trim !== geom) geom.dispose();
    trim.setAttribute('uv',atlasUVs(new Uint16Array(trim.getAttribute('position').count*2).fill(32768),regions.White));
    return trim;
}

function fitCrown(pieces: THREE.BufferGeometry[], height: number, covered: boolean) {
    let crown=height;
    for (const piece of pieces) {
        piece.computeBoundingBox();
        crown=Math.max(crown,piece.boundingBox!.max.z);
    }
    const base=height*.66, lift=(height*(covered ? .84 : 1)-base)/(crown-base);
    for (const piece of pieces) {
        const pos=piece.getAttribute('position');
        for (let i=0;i<pos.count;i++) {
            const z=pos.getZ(i);
            if (z<=base) continue;
            const taper=covered ? 1-.21*(z-base)/(crown-base) : 1;
            pos.setXYZ(i,pos.getX(i)*taper,pos.getY(i)*taper,base+(z-base)*lift);
        }
        piece.computeVertexNormals();
    }
}

export function closeFace(outfit: Outfit, base: THREE.BufferGeometry, zones: number[], appearance?: CivilianAppearance) {
    const look = kit.meta.outfits[outfit], profile = look.profile as keyof typeof kit.meta.profiles;
    const style = 'headwear' in look ? look.headwear : legacyHats[outfit];
    const family=(profile+'/'+(appearance?.sex ?? look.silhouette)) as Family;
    let hair=appearance?.haircut ?? library.wardrobeHair[outfit];
    const covered=style!=='short' && style!=='bob', height=kit.meta.profiles[profile].lengths.head;
    // Long side locks are tucked under scarves and gathered beneath knit hats.
    if (covered && hair.startsWith('Hair_bob')) hair=style==='kerchief' ? 'Hair_short04' : 'Hair_ponytail01';
    const parts: Surface[]=['Skin','Eye','Iris','Eyebrow','Eyelash'];
    if (hair!=='bald') parts.push(hair as Surface);
    const pieces=parts.map(key=>surface(outfit,family,key,appearance));
    fitCrown(pieces,height,covered);
    if (covered) {
        const hat=headwear(base,zones,style,height);
        if (appearance) {
            const palette=wardrobePalette(outfit,appearance.wardrobe,appearance.skin,appearance.hair);
            const tinted=recolourCivilian(outfit+'_head',hat,palette,'headwear');
            pieces.push(tinted);
            if (tinted!==hat) hat.dispose();
        } else pieces.push(hat);
    }
    const result = mergeGeometries(pieces)!;
    addExpressions(family,result,parts);
    for (const piece of pieces) piece.dispose();
    result.userData.civilianPortrait = true;
    return result;
}
