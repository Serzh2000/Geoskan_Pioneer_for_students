import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import kit from '../../assets/models/props/people-ru-v2.mesh.json';

import { Detail, Surface, sampled, seam, shade, v, type Point, type RGB } from './person-detail-geometry.js';
import { hands, shoes } from './person-detail-hands-shoes.js';
import { torso } from './person-detail-tailoring.js';

type Look = { profile: string; top?: string; bottom?: string; footwear?: string };
const looks: Record<string, Look> = kit.meta.outfits;
const legacy: Record<string, [string, string, string]> = {
    Adult_JacketCap: ['jacket', 'trousers', 'boots'],
    Adult_TrenchScarf: ['trench', 'longCoat', 'boots'],
    Elder_CoatScarf: ['trench', 'longCoat', 'boots'],
    Elder_JacketHat: ['blazer', 'trousers', 'loafers'],
    Child_SnowsuitBeanie: ['puffer', 'longPuffer', 'boots'],
    Child_TeeShorts: ['tee', 'shorts', 'sneakers']
};
function cuff(
    detail: Detail,
    surf: Surface,
    forearm: number,
    w: number,
    knit: boolean,
    cloth: RGB,
    accent: RGB,
    side: number
) {
    const rows: Point[][] = [];
    for (let i = 0; i <= 16; i++) {
        const angle = (i * Math.PI) / 8;
        const row = sampled(6, (t) =>
            surf.radial(angle, -forearm + (0.011 + 0.035 * t) * w, (0.0015 + 0.003 * Math.sin(t * Math.PI)) * w)
        );
        if (row.length) rows.push(row);
    }
    if (rows.length > 1) detail.panel(rows, shade(cloth, knit ? 0.76 : 0.93));
    if (knit)
        for (let i = 0; i < 12; i++) {
            const angle = (i * Math.PI) / 6;
            seam(
                detail,
                sampled(4, (t) => surf.radial(angle, -forearm + (0.018 + 0.021 * t) * w, 0.004 * w)),
                0.0012 * w,
                shade(cloth, 1.1)
            );
        }
    else {
        const button = surf.side(0.013 * w, -forearm + 0.03 * w, side, 0.005 * w);
        if (button) detail.tube([button, button.clone().add(v(0, 0.0016 * w * side, 0))], 0.0032 * w, accent, 8);
    }
}

/** The unmodified sleeve includes its articulated elbow and the wrist cap. */
function sleeveAboveWrist(base: THREE.BufferGeometry, wrist: number): THREE.BufferGeometry {
    const positions = base.getAttribute('position');
    const indices = base.index!;
    const sleeve: number[] = [];
    for (let i = 0; i < indices.count; i += 3) {
        const a = indices.getX(i),
            b = indices.getX(i + 1),
            c = indices.getX(i + 2);
        if (Math.min(positions.getZ(a), positions.getZ(b), positions.getZ(c)) >= wrist) sleeve.push(a, b, c);
    }
    const result = base.clone();
    result.setIndex(sleeve);
    return result;
}

export function closeClothing(name: string, base: THREE.BufferGeometry): THREE.BufferGeometry {
    const m = /^([A-Za-z]+_[A-Za-z]+)_(torso|upperArm|foreArm|foot|thigh|shin)(?:_(L|R))?$/.exec(name);
    if (!m || !looks[m[1]]) return base;
    const outfit = m[1],
        part = m[2],
        side = m[3] === 'R' ? -1 : 1,
        look = looks[outfit];
    const profile = kit.meta.profiles[look.profile as keyof typeof kit.meta.profiles];
    const palette = kit.meta.models[outfit as keyof typeof kit.meta.outfits].paletteSRGB.map(
        (x) => new THREE.Color('#' + x)
    );
    const [top, bottom, shoe] = legacy[outfit] ?? [look.top!, look.bottom!, look.footwear!];
    const [skin, , fabric, trousers, leather, accent] = palette;
    const detail = new Detail(),
        surf = new Surface(base),
        w = profile.width,
        lengths = profile.lengths;
    const winterGloves = top === 'puffer',
        bare = ['dress', 'blouse', 'tee', 'shirt'].includes(top);
    let source = base;
    if (part === 'torso') torso(detail, surf, top, w, lengths.torso, fabric, accent);
    if (part === 'foot') shoes(detail, surf, shoe, profile.footScale, lengths.ankleToSole, side, leather, accent);
    if (part === 'foreArm') {
        source = sleeveAboveWrist(base, -lengths.foreArm - 0.01 * w);
        hands(detail, w, lengths.foreArm, side, winterGloves, winterGloves ? accent : skin);
        if (!bare) cuff(detail, surf, lengths.foreArm, w, winterGloves || top === 'track', fabric, accent, side);
    }
    if (part === 'upperArm' && top !== 'dress') {
        const count = top === 'puffer' || top === 'quilt' ? 3 : 1;
        for (let i = 0; i < count; i++)
            seam(
                detail,
                sampled(8, (t) =>
                    surf.side(
                        (t - 0.5) * 0.075 * w,
                        -lengths.upperArm * (0.39 + i * 0.18) - 0.013 * w * Math.sin(t * Math.PI),
                        side,
                        0.0014 * w
                    )
                ),
                0.0017 * w,
                shade(fabric, 0.73)
            );
    }
    if (part === 'thigh' || part === 'shin') {
        const covered = ['trousers', 'track'].includes(bottom),
            skirt = ['pleated', 'flared', 'straight', 'dress', 'longCoat', 'longPuffer'].includes(bottom);
        if (covered || (part === 'thigh' && skirt)) {
            const len = part === 'thigh' ? lengths.thigh : lengths.shin;
            const cloth =
                bottom === 'dress' || bottom === 'longCoat' || bottom === 'longPuffer' ? fabric : trousers;
            const from = part === 'shin' ? 0.17 : 0.19,
                to = skirt ? 0.58 : 0.76;
            seam(
                detail,
                sampled(11, (t) =>
                    surf.side(
                        (0.008 - 0.008 * Math.sin(t * Math.PI)) * w,
                        -len * (from + (to - from) * t),
                        side,
                        0.0015 * w
                    )
                ),
                0.0016 * w,
                shade(cloth, 1.22)
            );
            if (covered)
                for (const bend of [0.67, 0.75])
                    seam(
                        detail,
                        sampled(7, (t) =>
                            surf.front(
                                (t - 0.5) * 0.057 * w,
                                -len * (bend + 0.035 * t) + 0.002 * Math.sin(Math.PI * t),
                                0.0012 * w
                            )
                        ),
                        0.00155 * w,
                        shade(cloth, 0.85)
                    );
        }
    }
    const added = detail.geometry();
    if (!added) return base;
    const merged = mergeGeometries([source, added])!;
    added.dispose();
    if (source !== base) source.dispose();
    merged.computeBoundingBox();
    return merged;
}
