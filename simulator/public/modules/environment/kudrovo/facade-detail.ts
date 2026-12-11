import * as THREE from 'three';

export const FACADE_BAY_TEXELS = 32;
export const FACADE_BRICK = { length: .26, course: .075, joint: .009 } as const;
const BAYS = 8, RECORD = 11;
const CLASSROOM = 1, QUARTER_PANES = 2, APARTMENT = 4, CURTAINS = 8;

type WindowDetail = {
    bounds: [left: number, top: number, width: number, height: number];
    frame: string; glass: [string, string, string]; recess: string; sill: string;
    classroom: boolean; quarterPanes: boolean; apartment: boolean; curtains: boolean; balcony?: string;
};

export type FacadeBay = {
    wall: string; surface: string; seam: string;
    classroom?: { band: string; pier?: string };
    window?: WindowDetail; keepAtlas?: boolean;
};

export type FacadeLayout = (style: number, column: number, row: number) => {
    bounds: [number, number, number, number];
    frame: THREE.Color; jamb: THREE.Color; sill: THREE.Color;
    glass: [THREE.Color, THREE.Color, THREE.Color];
    classroom: boolean; quarterPanes: boolean; curtains: boolean; balcony?: THREE.Color;
} | undefined;

/** Layout and palette metadata for close flight. The original mipmapped albedo still covers distant facades. */
export function createFacadeDetails(styles: number) {
    const width = BAYS * BAYS * RECORD;
    const values = new Float32Array(width * styles * 4);
    const texture = new THREE.DataTexture(values, width, styles, THREE.RGBAFormat, THREE.FloatType);
    const ink = new THREE.Color();
    const offset = (style: number, column: number, row: number) => (style * width + (BAYS * row + column) * RECORD) * 4;
    const record = (style: number, column: number, row: number, bay: FacadeBay) => {
        const start = offset(style, column, row);
        function color(cell: number, paint: string, flag = 0) {
            ink.setStyle(paint);
            values.set([ink.r, ink.g, ink.b, flag], start + cell * 4);
        }
        if (bay.keepAtlas) { values[start + 2] = -1; return; }
        const surface = bay.surface === 'brick' ? 1 : bay.surface === 'metal' ? 3 : bay.surface === 'stucco' ? 0 : 2;
        color(1, bay.wall, surface);
        color(6, bay.seam);
        if (bay.classroom) {
            color(7, bay.classroom.band, 1);
            if (bay.classroom.pier) color(10, bay.classroom.pier, 1);
        }
        const w = bay.window;
        if (!w) return;
        values.set(w.bounds, start);
        const flags = Number(w.classroom) * CLASSROOM + Number(w.quarterPanes) * QUARTER_PANES +
            Number(w.apartment) * APARTMENT + Number(w.curtains) * CURTAINS;
        color(2, w.frame, flags);
        for (let i = 0; i < w.glass.length; i++) color(i + 3, w.glass[i]);
        color(8, w.recess, Number(Boolean(w.balcony)));
        color(9, w.sill);
        if (w.balcony) color(10, w.balcony);
    };
    const window: FacadeLayout = (style, column, row) => {
        const start = offset(style, column, row);
        if (!(values[start + 2] > 0)) return;
        const color = (cell: number) => new THREE.Color().fromArray(values, start + cell * 4);
        const flags = values[start + 11];
        return {
            bounds: [values[start], values[start + 1], values[start + 2], values[start + 3]],
            frame: color(2), jamb: color(1).lerp(color(8), .46), sill: color(9),
            glass: [color(3), color(4), color(5)], classroom: Boolean(flags & CLASSROOM),
            quarterPanes: Boolean(flags & QUARTER_PANES), curtains: Boolean(flags & CURTAINS),
            balcony: values[start + 35] ? color(10) : undefined
        };
    };
    return { texture, record, window };
}

export const facadeDetailFunctions = /* glsl */`
    uniform highp sampler2D facadeDetails;
    varying vec2 vFacadeMetres;

    float facadeRectangle(vec2 p, vec4 box, vec2 aa) {
        vec2 distanceToEdge = max(box.xy - p, p - box.xy - box.zw);
        vec2 coverage = 1.0 - smoothstep(-aa, aa, distanceToEdge);
        return coverage.x * coverage.y;
    }

    float facadeSeam(float p, float pitch, float width, float aa) {
        float centreDistance = abs(mod(p - width * .5 + pitch * .5, pitch) - pitch * .5);
        return 1.0 - smoothstep(width * .5 - aa, width * .5 + aa, centreDistance);
    }

    float facadeJointIntegral(float p, float pitch, float width) {
        return floor(p / pitch) * width + min(mod(p, pitch), width);
    }

    float facadeJointCoverage(float p, float pitch, float width, float aa) {
        return clamp((facadeJointIntegral(p + aa, pitch, width) - facadeJointIntegral(p - aa, pitch, width)) / (2.0 * aa), 0.0, 1.0);
    }

    vec4 facadeBayData(ivec2 address, int offset) {
        return texelFetch(facadeDetails, address + ivec2(offset, 0), 0);
    }

    vec3 closeFacadeColor(ivec2 address, vec2 p, vec2 aa, vec2 metreAA, vec3 atlasColor, bool masonry) {
        vec4 window = facadeBayData(address, 0);
        if (window.z < 0.0) return atlasColor;
        vec4 wall = facadeBayData(address, 1);
        vec3 color = wall.rgb;
        if (wall.w > .5) {
            float seam;
            if (wall.w < 1.5) {
                const float brickLength = ${FACADE_BRICK.length};
                const float courseHeight = ${FACADE_BRICK.course};
                const float mortar = ${FACADE_BRICK.joint};
                float course = floor(vFacadeMetres.y / courseHeight);
                float bond = vFacadeMetres.x - mod(course, 2.0) * brickLength * .5;
                float bed = facadeJointCoverage(vFacadeMetres.y, courseHeight, mortar, metreAA.y);
                float head = facadeJointCoverage(bond, brickLength, mortar, metreAA.x);
                float subpixelCourse = smoothstep(courseHeight * .22, courseHeight * .55, metreAA.y);
                head = mix(head, mortar / brickLength, subpixelCourse);
                seam = bed + (1.0 - bed) * head;
                float shade = fract(dot(vec2(floor(bond / brickLength), course), vec2(.754878, .569840))) - .5;
                color *= 1.0 + shade * .035 * (1.0 - subpixelCourse);
            } else {
                float pitch = wall.w > 2.5 ? 4.0 : 16.0;
                seam = max(facadeSeam(p.x, pitch, .8, aa.x), facadeRectangle(p, vec4(0.0, 31.0, 32.0, .8), aa));
            }
            color = mix(color, facadeBayData(address, 6).rgb, seam);
        }
        vec4 band = facadeBayData(address, 7);
        if (band.w > .5) {
            vec4 pier = facadeBayData(address, 10);
            if (pier.w > .5) color = mix(color, pier.rgb, facadeRectangle(p, vec4(0.0, 0.0, 3.0, 32.0), aa));
            color = mix(color, band.rgb, facadeRectangle(p, vec4(0.0, 28.0, 32.0, 2.7), aa));
            color = mix(color, min(wall.rgb * 1.18, 1.0), facadeRectangle(p, vec4(0.0, 28.0, 32.0, .8), aa));
        }
        if (masonry || window.z <= 0.0 || any(lessThan(p, window.xy - 1.0 - aa)) ||
            any(greaterThan(p, window.xy + window.zw + vec2(1.0, 1.4) + aa))) return color;

        vec2 q = p - window.xy;
        vec2 span = window.zw;
        vec4 frame = facadeBayData(address, 2);
        int flags = int(frame.w + .5);
        vec4 recess = facadeBayData(address, 8);
        color = mix(color, recess.rgb, facadeRectangle(q, vec4(vec2(-1.0), span + 2.0), aa));
        color = mix(color, frame.rgb, facadeRectangle(q, vec4(vec2(0.0), span), aa));
        vec2 glass = span - 3.0;
        vec2 slope = vec2(.4 * glass.x, glass.y);
        float t = clamp(dot(q - 1.5, slope) / dot(slope, slope), 0.0, 1.0);
        vec3 middle = facadeBayData(address, 4).rgb;
        vec3 reflection = t < .48 ? mix(facadeBayData(address, 3).rgb, middle, t / .48)
            : mix(middle, facadeBayData(address, 5).rgb, (t - .48) / .52);
        color = mix(color, reflection, facadeRectangle(q, vec4(vec2(1.5), glass), aa));
        if ((flags & ${APARTMENT}) != 0) {
            color = mix(color, vec3(.03, .035, .034), .28 * facadeRectangle(q, vec4(1.5, 1.5, glass.x, 1.8), aa));
        }
        if ((flags & ${CURTAINS}) != 0) {
            color = mix(color, vec3(.745, .708, .571), .58 * facadeRectangle(q, vec4(span.x * .51, 2.0, span.x * .37, span.y - 4.0), aa));
        }
        float bars;
        if ((flags & ${CLASSROOM}) != 0) {
            bars = max(facadeRectangle(q, vec4(span.x / 3.0, 1.0, 1.1, span.y - 2.0), aa),
                facadeRectangle(q, vec4(span.x * 2.0 / 3.0, 1.0, 1.1, span.y - 2.0), aa));
        } else bars = facadeRectangle(q, vec4(span.x * .5, 1.0, 1.3, span.y - 2.0), aa);
        if ((flags & ${QUARTER_PANES}) != 0) {
            bars = max(bars, max(facadeRectangle(q, vec4(span.x * .25, 1.0, .9, span.y - 2.0), aa),
                facadeRectangle(q, vec4(span.x * .75, 1.0, .9, span.y - 2.0), aa)));
        }
        bars = max(bars, facadeRectangle(q, vec4(1.0, span.y * .34, span.x - 2.0, .8), aa));
        color = mix(color, frame.rgb, bars);
        if (recess.w > .5) {
            color = mix(color, facadeBayData(address, 10).rgb, facadeRectangle(q, vec4(0.0, span.y * .68, span.x, span.y * .3), aa));
            color = mix(color, frame.rgb, facadeRectangle(q, vec4(0.0, span.y * .68, span.x, 1.2), aa));
        }
        return mix(color, facadeBayData(address, 9).rgb, facadeRectangle(q, vec4(-1.0, span.y, span.x + 2.0, 1.4), aa));
    }
`;

export const facadeDetailColor = /* glsl */`
    // Derivatives of the unwrapped wall UV give the footprint before choosing a storey or bay.
    vec2 facadeFootprint = fwidth(coord) * ${FACADE_BAY_TEXELS}.0;
    vec2 facadeMetreAA = max(fwidth(vFacadeMetres) * .5, vec2(.0001));
    float detailWeight = 1.0 - smoothstep(.62, 1.25, max(facadeFootprint.x, facadeFootprint.y));
    bool masonry = encodedMode >= 8.0;
    if (masonry) detailWeight = 1.0;
    if (detailWeight > 0.0 && (mode < 1.5 || mode > 2.5)) {
        vec2 bayUV = vec2(fract(column), fract(coord.y));
        int bay = int(row) * ${BAYS} + int(floor(column));
        if (mode > 6.5) {
            bayUV.x = fract(coord.x);
            bay = 7 * ${BAYS} + int(row);
        }
        ivec2 address = ivec2(bay * ${RECORD}, int(styleIndex));
        vec2 p = vec2(bayUV.x, 1.0 - bayUV.y) * ${FACADE_BAY_TEXELS}.0;
        vec3 detailed = closeFacadeColor(address, p, max(facadeFootprint * .5, vec2(.001)), facadeMetreAA, facadeColor.rgb, masonry);
        facadeColor.rgb = mix(facadeColor.rgb, detailed, detailWeight);
    }
`;
