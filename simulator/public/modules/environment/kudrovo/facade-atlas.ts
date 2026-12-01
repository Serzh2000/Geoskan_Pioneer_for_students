import * as THREE from 'three';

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
    BAY = 32;
export const isClassroom = (style?: FacadeStyle) => style?.id === 'classroom' || style?.id === 'classroom-blue';
const shade = (hex: string, by: number) => {
    const rgb = parseInt(hex.slice(1), 16);
    return 'rgb(' + [16, 8, 0].map((s) => Math.max(0, Math.min(255, ((rgb >> s) & 255) + by))).join(',') + ')';
};

function drawCell(ctx: CanvasRenderingContext2D, style: FacadeStyle) {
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
            rect(x, y, BAY, BAY, wall);
            if (style.surface === 'brick') {
                for (let line = 0; line < 8; line++) {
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
                if (col === 0 || col === 5) rect(x, y, 3, BAY, style.accent);
                rect(x, y + 28, BAY, 2.7, ground ? shade(style.base, -17) : style.accent);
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
            if (style.family === 'utility' && (col % 4 !== 1 || !ground)) continue;
            if (industrial && !ground) continue;
            if (church && col % 2 === 1) continue;
            const width = church ? 12 : school ? 25 : balcony || shop ? 28 : 16;
            const height = church ? 23 : classroom ? (ground ? 21 : 22) : ground ? 23 : balcony ? 25 : 17;
            if (style.family === 'fire' && ground && col % 2 === 0) {
                rect(x + 2, y + 5, 28, 27, shade(style.base, -28));
                for (let i = 0; i < 6; i++) rect(x + 4, y + 7 + i * 4, 24, 3, style.accent);
                rect(x + 5, y + 11, 22, 4, style.glass);
                continue;
            }
            const left = x + Math.floor((32 - width) / 2),
                top = y + (shop ? 4 : 5);
            const apartment = style.family === 'home' && !ground && !shop;
            const bayTone = (row * 13 + col * 7 + row * col * 3) % 17;
            const pane = (px: number, py: number, pw: number, ph: number) => {
                const grad = ctx.createLinearGradient(px, py, px + pw * 0.4, py + ph);
                const tint = apartment ? (bayTone - 8) * 3 : classroom ? (bayTone - 8) * 1.4 : 0;
                grad.addColorStop(0, shade(style.glass, (classroom ? 46 : 28) + tint));
                grad.addColorStop(0.48, shade(style.glass, (classroom ? 6 : 0) + tint));
                grad.addColorStop(1, shade(style.glass, (classroom ? -12 : -21) + tint));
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
            rect(left - 1, top - 1, width + 2, height + 2, shade(wall, -36));
            rect(left, top, width, height, balcony ? style.accent : style.frame);
            pane(left + 1.5, top + 1.5, width - 3, height - 3);
            if (apartment) {
                rect(left + 1.5, top + 1.5, width - 3, 1.8, 'rgba(48,53,52,.28)');
                if (bayTone % 4 === 1) {
                    rect(left + width * .51, top + 2, width * .37, height - 4, 'rgba(224,219,199,.58)');
                }
            }
            if (classroom) {
                rect(left + width / 3, top + 1, 1.1, height - 2, style.frame);
                rect(left + width * 2 / 3, top + 1, 1.1, height - 2, style.frame);
            } else rect(left + width * 0.5, top + 1, 1.3, height - 2, style.frame);
            if (balcony || shop || (school && !classroom)) {
                rect(left + width * 0.25, top + 1, 0.9, height - 2, style.frame);
                rect(left + width * 0.75, top + 1, 0.9, height - 2, style.frame);
            }
            rect(left + 1, top + height * 0.34, width - 2, 0.8, style.frame);
            if (balcony) {
                rect(left, top + height * 0.68, width, height * 0.3, shade(style.secondary, -9));
                rect(left, top + height * 0.68, width, 1.2, style.frame);
            }
            if (church) ctx.restore();
            rect(left - 1, top + height, width + 2, 1.4, shade(wall, 24));
        }
    // Narrow classroom piers use the same atlas strip reserved for signs in other tiles.
    rect(0, 0, CELL, BAY, style.accent);
    if (classroom) {
        for (let row = 0; row < 7; row++) {
            const x = row * BAY, wall = row === 0 ? style.base : style.wall;
            rect(x, 0, BAY, BAY, wall);
            if (style.surface === 'brick')
                for (let line = 0; line < 8; line++) rect(x, line * 4, BAY, .6, shade(wall, 12));
            rect(x, 28, BAY, 2.7, row === 0 ? shade(style.base, -17) : style.accent);
            rect(x, 28, BAY, .8, shade(wall, 17));
        }
    } else if (style.sign) {
        ctx.font = 'bold 23px Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = style.secondary;
        ctx.fillText(style.sign, CELL / 2, BAY / 2 + 1, CELL - 16);
    }
}

/** One albedo atlas for the complete city. Unwrapped gradients stop mip seams at each window. */
export function facadeMaterial(styles: FacadeStyle[]) {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    if (!styles.length || typeof document === 'undefined') return mat;
    if (styles.length > GRID * GRID) throw Error('Facade atlas capacity exceeded');
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = GRID * CELL;
    const ctx = canvas.getContext('2d');
    if (!ctx) return mat;
    styles.forEach((style, i) => {
        ctx.save();
        ctx.translate((i % GRID) * CELL, Math.floor(i / GRID) * CELL);
        drawCell(ctx, style);
        ctx.restore();
    });
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 4;
    mat.map = map;
    mat.onBeforeCompile = (shader) => {
        shader.vertexShader =
            'attribute vec4 facadeInfo; varying vec4 vFacadeInfo;\n' +
            shader.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\nvFacadeInfo = facadeInfo;');
        shader.fragmentShader =
            'varying vec4 vFacadeInfo;\n' +
            shader.fragmentShader.replace(
                '#include <map_fragment>',
                `
            vec2 coord = vMapUv;
            float mode = vFacadeInfo.w;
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
            vec2 cell = vec2(mod(vFacadeInfo.x,8.0),7.0-floor(vFacadeInfo.x/8.0));
            diffuseColor *= textureGrad(map,(cell+sub)/8.0,dFdx(coord)*scale,dFdy(coord)*scale);
        `
            );
    };
    mat.customProgramCacheKey = () => 'kudrovo-facade-atlas-v3';
    return mat;
}
