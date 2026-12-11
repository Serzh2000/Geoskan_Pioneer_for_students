import * as THREE from 'three';
import { createFacadeDetails, facadeDetailColor, facadeDetailFunctions, FACADE_BAY_TEXELS, FACADE_BRICK, type FacadeBay, type FacadeLayout } from './facade-detail.js';

export interface FacadeStyle {
    id: string;
    label: string;
    family: string;
    wall: string;
    accent: string;
    secondary: string;
    base: string;
    frame: string;
    glass: string;
    roof: string;
    pattern: string;
    surface: string;
    bay: number;
    sign?: string;
    layout?: 'paired-towers' | 'accent-base';
}

const CELL = 256,
    GRID = 8,
    BAY = FACADE_BAY_TEXELS;
const { length: brickLength, course, joint } = FACADE_BRICK;
const distantBrickLift = Math.round(11 * (1 - (1 - joint / brickLength) * (1 - joint / course)));
const layoutByMaterial = new WeakMap<THREE.Material, FacadeLayout>();
export const facadeWindowLayout = (material: THREE.Material) => layoutByMaterial.get(material);
export const isClassroom = (style?: FacadeStyle) => style?.id === 'classroom' || style?.id === 'classroom-blue';
const shade = (hex: string, by: number) => {
    const rgb = parseInt(hex.slice(1), 16);
    return 'rgb(' + [16, 8, 0].map((s) => Math.max(0, Math.min(255, Math.round(((rgb >> s) & 255) + by)))).join(',') + ')';
};

function printFacadeSign(ctx: CanvasRenderingContext2D, style: FacadeStyle) {
    ctx.font = 'bold 23px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = style.secondary;
    ctx.fillText(style.sign!, CELL / 2, BAY / 2 + 1, CELL - 16);
}

function detailedSigns(styles: FacadeStyle[]) {
    const signed = styles.flatMap((style, i) => style.sign ? [{ style, i }] : []);
    if (!signed.length) return;
    const scale = Math.min(3, Math.floor(2048 / (BAY * signed.length)));
    const canvas = document.createElement('canvas');
    canvas.width = CELL * scale;
    canvas.height = BAY * scale * signed.length;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const rows = new Float32Array(styles.length).fill(-1);
    signed.forEach(({ style, i }, row) => {
        ctx.save();
        ctx.translate(0, row * BAY * scale);
        ctx.scale(scale, scale);
        ctx.fillStyle = style.accent;
        ctx.fillRect(0, 0, CELL, BAY);
        printFacadeSign(ctx, style);
        ctx.restore();
        rows[i] = signed.length - 1 - row;
    });
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    texture.name = 'Крупные вывески Кудрово';
    return { texture, rows, count: signed.length };
}

function drawCell(ctx: CanvasRenderingContext2D, style: FacadeStyle, record?: (column: number, row: number, bay: FacadeBay) => void) {
    function rect(x: number, y: number, w: number, h: number, fill: string) {
        ctx.fillStyle = fill;
        ctx.fillRect(x, y, w, h);
    }
    rect(0, 0, CELL, CELL, style.wall);
    const industrial = ['retail', 'warehouse', 'utility'].includes(style.family);
    const classroom = isClassroom(style);
    for (let row = 0; row < 7; row++)
        for (let col = 0; col < 8; col++) {
            const ground = row === 0,
                crown = row === 5,
                end = row === 6;
            const x = col * BAY,
                y = CELL - (row + 1) * BAY;
            let wall = style.wall;
            switch (style.pattern) {
                case 'stripes':
                    if (col === 1 || col === 2 || col === 6) wall = style.accent;
                    break;
                case 'bands':
                    if (row === 2 || crown) wall = style.accent;
                    break;
                case 'pixels':
                    if ((3 * row + col * col + col) % 7 < 3)
                        wall = (row + col) % 3 ? style.accent : style.secondary;
                    break;
                case 'frames':
                    if (col % 4 === 0 || row === 2)
                        wall = style.layout === 'paired-towers' && col >= 4 ? style.secondary : style.accent;
                    break;
                case 'loggias':
                    if (col % 4 < 2) wall = style.secondary;
                    break;
                case 'masonry':
                    if (col === 1 || col === 6) wall = style.secondary;
                    break;
                case 'endwalls':
                    if (end || crown) wall = style.accent;
                    break;
                case 'panels': {
                    const panel = (row + Math.floor(col / 2)) % 4;
                    if (panel === 0) wall = style.accent;
                    if (panel === 2) wall = style.secondary;
                    break;
                }
            }
            if (ground) wall = style.base;
            if (classroom) wall = ground ? style.base : (col === 3 || col === 4) ? style.secondary : style.wall;
            if (industrial && crown) wall = style.accent;
            const band = ground ? shade(style.base, -17) : style.accent;
            const pier = col === 0 || col === 5;
            const bay: FacadeBay = { wall, surface: style.surface, seam: shade(wall, style.surface === 'brick' ? 11 : -13),
                classroom: classroom ? { band, pier: pier ? style.accent : undefined } : undefined };
            rect(x, y, BAY, BAY, record && style.surface === 'brick' ? shade(wall, distantBrickLift) : wall);
            if (style.surface === 'brick') {
                for (let line = 0; !record && line < 8; line++) {
                    rect(x, y + 4 * line, 32, 0.65, shade(wall, 11));
                    for (let j = (line % 2) * 4; j < 32; j += 8) rect(x + j, y + line * 4, 0.6, 4, shade(wall, 10));
                }
            } else if (style.surface !== 'stucco') {
                const pitch = style.surface === 'metal' ? 4 : 16;
                for (let j = 0; j < 32; j += pitch) rect(x + j, y, 0.8, 32, shade(wall, -13));
                rect(x, y + 31, 32, 0.8, shade(wall, -15));
            }
            if (classroom) {
                // Narrow masonry piers join the storeys. The horizontal sill band spans the bays.
                if (pier) rect(x, y, 3, BAY, style.accent);
                rect(x, y + 28, BAY, 2.7, band);
                rect(x, y + 28, BAY, .8, shade(wall, 17));
            }
            const church = style.family === 'church',
                school = style.family === 'education';
            const balcony =
                !ground &&
                !industrial &&
                !church &&
                !school &&
                style.family === 'home' &&
                ((style.pattern === 'loggias' && col % 4 < 2) || (style.pattern !== 'loggias' && col % 5 === 2));
            const shop =
                (ground && ['retail', 'office', 'shopfront'].includes(style.family)) ||
                (row === 6 && style.family === 'home');
            if ((style.family === 'utility' && (col % 4 !== 1 || !ground)) || (industrial && !ground) || (church && col % 2 === 1)) {
                record?.(col, row, bay);
                continue;
            }
            const width = church ? 12 : school ? 25 : balcony || shop ? 28 : 16;
            const height = church ? 23 : classroom ? (ground ? 21 : 22) : ground ? 23 : balcony ? 25 : 17;
            if (style.family === 'fire' && ground && col % 2 === 0) {
                rect(x + 2, y + 5, 28, 27, shade(style.base, -28));
                for (let i = 0; i < 6; i++) rect(x + 4, y + 7 + i * 4, 24, 3, style.accent);
                rect(x + 5, y + 11, 22, 4, style.glass);
                record?.(col, row, { ...bay, keepAtlas: true });
                continue;
            }
            const left = x + Math.floor((32 - width) / 2),
                top = y + (shop ? 4 : 5);
            const apartment = style.family === 'home' && !ground && !shop;
            const bayTone = (row * 13 + col * 7 + row * col * 3) % 17;
            const tint = apartment ? (bayTone - 8) * 3 : classroom ? (bayTone - 8) * 1.4 : 0;
            const glass: [string, string, string] = [shade(style.glass, (classroom ? 46 : 28) + tint),
                shade(style.glass, (classroom ? 6 : 0) + tint), shade(style.glass, (classroom ? -12 : -21) + tint)];
            const frame = balcony ? style.accent : style.frame;
            const recess = shade(wall, -36), sill = shade(wall, 24);
            const quarterPanes = balcony || shop || (school && !classroom);
            const curtains = apartment && bayTone % 4 === 1;
            const railing = balcony ? shade(style.secondary, -9) : undefined;
            record?.(col, row, { ...bay, keepAtlas: church, window: {
                bounds: [left - x, top - y, width, height], frame, glass, recess, sill,
                classroom, quarterPanes, apartment, curtains, balcony: railing,
            } });
            const pane = (px: number, py: number, pw: number, ph: number) => {
                const grad = ctx.createLinearGradient(px, py, px + pw * 0.4, py + ph);
                grad.addColorStop(0, glass[0]);
                grad.addColorStop(0.48, glass[1]);
                grad.addColorStop(1, glass[2]);
                ctx.fillStyle = grad;
                ctx.fillRect(px, py, pw, ph);
            };
            if (church) {
                ctx.save();
                ctx.beginPath();
                ctx.moveTo(left, top + height);
                ctx.lineTo(left, top + width / 2);
                ctx.arc(left + width / 2, top + width / 2, width / 2, Math.PI, 2 * Math.PI);
                ctx.lineTo(left + width, top + height);
                ctx.closePath();
                ctx.clip();
            }
            rect(left - 1, top - 1, width + 2, height + 2, recess);
            rect(left, top, width, height, frame);
            pane(left + 1.5, top + 1.5, width - 3, height - 3);
            if (apartment) {
                rect(left + 1.5, top + 1.5, width - 3, 1.8, 'rgba(48,53,52,.28)');
                if (curtains) {
                    rect(left + width * .51, top + 2, width * .37, height - 4, 'rgba(224,219,199,.58)');
                }
            }
            if (classroom) {
                rect(left + width / 3, top + 1, 1.1, height - 2, style.frame);
                rect(left + width * 2 / 3, top + 1, 1.1, height - 2, style.frame);
            } else rect(left + width * 0.5, top + 1, 1.3, height - 2, style.frame);
            if (quarterPanes) {
                rect(left + width * 0.25, top + 1, 0.9, height - 2, style.frame);
                rect(left + width * 0.75, top + 1, 0.9, height - 2, style.frame);
            }
            rect(left + 1, top + height * 0.34, width - 2, 0.8, style.frame);
            if (railing) {
                rect(left, top + height * 0.68, width, height * 0.3, railing);
                rect(left, top + height * 0.68, width, 1.2, style.frame);
            }
            if (church) ctx.restore();
            rect(left - 1, top + height, width + 2, 1.4, sill);
        }
    // Narrow classroom piers use the same atlas strip reserved for signs in other tiles.
    rect(0, 0, CELL, BAY, style.accent);
    if (classroom) {
        for (let row = 0; row < 7; row++) {
            const x = row * BAY, wall = row === 0 ? style.base : style.wall;
            const band = row === 0 ? shade(style.base, -17) : style.accent;
            record?.(row, 7, { wall, surface: style.surface, seam: shade(wall, 12), classroom: { band } });
            rect(x, 0, BAY, BAY, record && style.surface === 'brick' ? shade(wall, distantBrickLift) : wall);
            if (style.surface === 'brick' && !record)
                for (let line = 0; line < 8; line++) rect(x, line * 4, BAY, .6, shade(wall, 12));
            rect(x, 28, BAY, 2.7, band);
            rect(x, 28, BAY, .8, shade(wall, 17));
        }
    } else if (style.sign) printFacadeSign(ctx, style);
}

/** One albedo atlas for the complete city. Unwrapped gradients stop mip seams at each window. */
export function facadeMaterial(styles: FacadeStyle[], enhanced = false) {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    if (!styles.length || typeof document === 'undefined') return mat;
    if (styles.length > GRID * GRID) throw Error('Facade atlas capacity exceeded');
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = GRID * CELL;
    const ctx = canvas.getContext('2d');
    if (!ctx) return mat;
    const details = enhanced ? createFacadeDetails(styles.length) : undefined;
    const signs = enhanced ? detailedSigns(styles) : undefined;
    styles.forEach((style, i) => {
        ctx.save();
        ctx.translate((i % GRID) * CELL, Math.floor(i / GRID) * CELL);
        drawCell(ctx, style, details && ((column, row, bay) => details.record(i, column, row, bay)));
        ctx.restore();
    });
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 4;
    mat.map = map;
    if (details) {
        details.texture.needsUpdate = true;
        layoutByMaterial.set(mat, details.window);
        // Follow the owning material's lifetime as the map is replaced or closed.
        mat.addEventListener('dispose', () => details.texture.dispose());
    }
    if (signs) mat.addEventListener('dispose', () => signs.texture.dispose());
    mat.onBeforeCompile = (shader) => {
        if (details) shader.uniforms.facadeDetails = { value: details.texture };
        if (signs) {
            shader.uniforms.facadeSignAtlas = { value: signs.texture };
            shader.uniforms.facadeSignRow = { value: signs.rows };
        }
        const metres = details ? '\nvFacadeMetres = vec2(dot(position.xy, vec2(-normal.y, normal.x)), position.z);' : '';
        shader.vertexShader =
            'attribute vec4 facadeInfo; varying vec4 vFacadeInfo;\n' + (details ? 'varying vec2 vFacadeMetres;\n' : '') +
            shader.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\nvFacadeInfo = facadeInfo;' + metres);
        shader.fragmentShader =
            'varying vec4 vFacadeInfo;\n' + (details ? facadeDetailFunctions : '') +
            (signs ? `uniform sampler2D facadeSignAtlas; uniform float facadeSignRow[${styles.length}];\n` : '') +
            shader.fragmentShader.replace(
                '#include <map_fragment>',
                `
            vec2 coord = vMapUv;
            float encodedMode = floor(vFacadeInfo.w + .5);
            float mode = mod(encodedMode, 8.0);
            float styleIndex = floor(vFacadeInfo.x + .5);
            float row = 1.0 + mod(floor(coord.y), 4.0);
            if (mode > 0.5 && mode < 1.5) row = 6.0;
            if (coord.y >= vFacadeInfo.y - 1.0 && vFacadeInfo.y > 2.0) row = 5.0;
            if (mode > 3.5 && mode < 4.5) row = coord.y < max(2.0,vFacadeInfo.y*0.30) ? 2.0 : 1.0;
            if (coord.y < 1.0) row = (mode > 2.5 && mode < 3.5) ? 6.0 : 0.0;
            float column = mod(coord.x + vFacadeInfo.z,8.0);
            if (mode > 4.5) column = mod(column,4.0) + (mode > 5.5 ? 4.0 : 0.0);
            vec2 sub = vec2(column, row+clamp(fract(coord.y),.025,.975))/8.0;
            vec2 scale = vec2(1.0/64.0);
            if (mode > 1.5 && mode < 2.5) {
                sub = vec2(clamp(coord.x,.005,.995), (7.0+clamp(coord.y,.025,.975))/8.0);
                scale.x = 1.0/8.0;
            }
            if (mode > 6.5)
                sub = vec2(row + clamp(fract(coord.x),.025,.975), 7.0 + clamp(fract(coord.y),.025,.975))/8.0;
            vec2 cell = vec2(mod(styleIndex,8.0),7.0-floor(styleIndex/8.0));
            vec4 facadeColor = textureGrad(map,(cell+sub)/8.0,dFdx(coord)*scale,dFdy(coord)*scale);
            ${details ? facadeDetailColor : ''}
            ${signs ? `
            vec2 signScale = vec2(1.0,1.0/${signs.count}.0);
            vec2 signDx = dFdx(coord) * signScale, signDy = dFdy(coord) * signScale;
            if (mode > 1.5 && mode < 2.5) {
                float signRow = facadeSignRow[int(styleIndex)];
                if (signRow >= 0.0) {
                    vec2 signUV = (clamp(coord,vec2(.002,.007),vec2(.998,.993)) + vec2(0.0,signRow)) * signScale;
                    facadeColor = textureGrad(facadeSignAtlas,signUV,signDx,signDy);
                }
            }` : ''}
            diffuseColor *= facadeColor;
        `
            );
    };
    mat.customProgramCacheKey = () => details ? `kudrovo-facade-atlas-v5-detail-${styles.length}-${signs?.count ?? 0}` : 'kudrovo-facade-atlas-v5';
    return mat;
}
