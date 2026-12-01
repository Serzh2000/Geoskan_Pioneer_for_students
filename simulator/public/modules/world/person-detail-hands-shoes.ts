import * as THREE from 'three';
import { Detail, Surface, sampled, seam, shade, v, type Point, type RGB } from './person-detail-geometry.js';

export function hands(detail: Detail, w: number, forearm: number, side: number, gloved: boolean, skin: RGB) {
    const point = (x: number, y: number, z: number) => v(x * w, y * w * side, -forearm + z * w);
    const palm = [
        [-0.049, 0.012, 0.014, 0.026],
        [-0.043, 0.01, 0.019, 0.032],
        [-0.032, 0.009, 0.025, 0.035],
        [-0.017, 0.006, 0.026, 0.034],
        [-0.004, 0.004, 0.027, 0.031],
        [0.007, 0.003, 0.029, 0.031]
    ];
    detail.loft(
        palm.map(([z, x, rx, ry]) => [x * w, 0, -forearm + z * w, rx * w, ry * w]),
        skin
    );
    // Four gently curled digits. The webbing disappears inside the palm; different distal lengths preserve daylight between fingertips.
    for (const [i, y] of [-0.0235, -0.008, 0.008, 0.023].entries()) {
        const length = [0.033, 0.039, 0.036, 0.027][i],
            r = [0.0082, 0.0084, 0.0078, 0.0068][i];
        const pts = [
            point(0.013, y, -0.038),
            point(0.015, y * 1.04, -0.047),
            point(0.016, y * 1.08, -0.041 - length * 0.54),
            point(0.013, y * 1.12, -0.041 - length * 0.79),
            point(0.01, y * 1.13, -0.041 - length * 0.95),
            point(0.008, y * 1.13, -0.041 - length)
        ];
        detail.tube(
            pts,
            [r, r * 1.04, r * 0.9, r * 0.89, r * 0.73, r * 0.32].map((k) => k * w),
            skin,
            10
        );
        if (!gloved) {
            // Almond-shaped nail lying against the distal phalanx, with a warmer nail bed.
            const nail: Point[][] = [];
            for (let col = 0; col < 7; col++) {
                const u = col / 6,
                    across = (u - 0.5) * r * 1.12 * w;
                const row: Point[] = [];
                for (let k = 0; k < 4; k++) {
                    const t = k / 3,
                        p = pts[3].clone().lerp(pts[4], 0.13 + 0.73 * t);
                    p.x += (0.82 - 0.14 * ((u - 0.5) * 2) ** 2) * r * w;
                    p.y += across * (0.55 + 0.45 * Math.sin(Math.PI * t));
                    row.push(p);
                }
                nail.push(row.reverse());
            }
            detail.panel(nail, skin.clone().lerp(new THREE.Color(0xf1baaa), 0.3));
        }
    }
    const thumb = [
        point(0.016, -0.016, -0.013),
        point(0.024, -0.027, -0.023),
        point(0.034, -0.035, -0.031),
        point(0.039, -0.041, -0.039),
        point(0.038, -0.045, -0.046),
        point(0.035, -0.046, -0.049)
    ];
    detail.tube(
        thumb,
        [0.013, 0.013, 0.011, 0.0095, 0.0078, 0.0038].map((n) => n * w),
        skin,
        10
    );
}

export function shoes(
    detail: Detail,
    surf: Surface,
    style: string,
    s: number,
    a: number,
    side: number,
    leather: RGB,
    accent: RGB
) {
    const top = (x: number, y: number, lift: number) => surf.top(x * s, y * s, lift * s);
    const thread = leather.clone().lerp(new THREE.Color(0xe4ddca), style === 'sneakers' ? 0.47 : 0.19);
    const moc = style === 'loafers',
        tan = Math.PI / 180;
    const upper = style === 'sneakers' ? accent : leather;
    const counter = upper
        .clone()
        .lerp(style === 'sneakers' ? leather : new THREE.Color(0xaa8e7c), style === 'sneakers' ? 0.55 : 0.13);
    for (const sign of [-1, 1]) {
        const quarters: Point[][] = [];
        for (let i = 0; i < 11; i++) {
            const t = sign < 0 ? i / 10 : 1 - i / 10,
                x = -0.044 + 0.157 * t;
            const lo = 0.02 + 0.003 * Math.sin(t * Math.PI);
            const hi = 0.044 + 0.016 * Math.sin(Math.PI * (t + 0.13)) - 0.011 * t;
            const row = sampled(4, (f) =>
                surf.side(x * s, -a + (lo + f * (hi - lo)) * s, sign, (0.0015 + 0.0024 * Math.sin(f * Math.PI)) * s)
            );
            if (row.length) quarters.push(row);
        }
        if (quarters.length > 1) detail.panel(quarters, counter);
    }
    // Raised welt follows the toe and both quarters around the widest part of the last.
    for (const direction of [-1, 1]) {
        const welt = sampled(13, (t) => {
            const theta = direction * (20 + 145 * t) * tan;
            return top(0.059 + 0.11 * Math.cos(theta), 0.048 * Math.sin(theta), 0.0015);
        });
        seam(detail, welt, 0.0017 * s, thread);
    }
    if (moc) {
        const saddle: Point[][] = [];
        for (let i = 0; i <= 8; i++) {
            const y = -0.043 + (0.086 * i) / 8;
            const row = sampled(4, (t) =>
                top(0.061 - 0.022 * t + 0.006 * (y / 0.043) ** 2, y, 0.002 + 0.003 * Math.sin(t * Math.PI))
            );
            if (row.length) saddle.push(row);
        }
        // columns advance along y, rows toward the heel: outward normal is up
        if (saddle.length > 1) detail.panel(saddle, counter);
        seam(
            detail,
            sampled(5, (t) => top(0.051, -0.015 + 0.03 * t, 0.006)),
            0.00145 * s,
            shade(leather, 0.45)
        );
    } else {
        const tongue: Point[][] = [];
        for (let i = 0; i < 9; i++) {
            const y = -0.019 + (0.038 * i) / 8;
            const row = sampled(9, (t) =>
                top(0.099 - 0.054 * t, y * (0.8 + 0.2 * t), 0.002 + 0.003 * (1 - (y / 0.02) ** 2))
            );
            if (row.length) tongue.push(row);
        }
        if (tongue.length > 1) detail.panel(tongue, upper.clone().lerp(leather, 0.45));
        const lace = style === 'boots' ? accent.clone().lerp(leather, 0.68) : thread;
        for (let i = 0; i < 4; i++) {
            const start = 0.05 + i * 0.014,
                span = 0.02 + 0.002 * i;
            for (const sign of [-1, 1]) {
                const eye = top(start, sign * span, 0.0025);
                if (eye)
                    detail.tube([eye, eye.clone().add(v(0, 0, 0.002 * s))], 0.0036 * s, shade(leather, 1.58), 8);
                if (i < 3)
                    seam(
                        detail,
                        sampled(8, (t) =>
                            top(
                                start + 0.014 * t,
                                sign * span * (1 - 2 * t),
                                0.007 + (sign > 0 ? 0.0015 : 0) * Math.sin(t * Math.PI)
                            )
                        ),
                        0.0019 * s,
                        lace
                    );
            }
        }
        if (style === 'sneakers')
            for (const x of [0.122, 0.133])
                for (const y of [-0.013, 0, 0.013]) {
                    const hole = top(x, y, 0.0008);
                    if (hole)
                        detail.tube(
                            [hole, hole.clone().add(v(0, 0, 0.0007 * s))],
                            0.00145 * s,
                            shade(counter, 0.55),
                            7
                        );
                }
        // Heel counter side seam.
        seam(
            detail,
            sampled(7, (t) =>
                surf.side(
                    (-0.036 + 0.053 * t) * s,
                    -a + (0.029 + 0.014 * Math.sin(t * Math.PI)) * s,
                    side,
                    0.0013 * s
                )
            ),
            0.00155 * s,
            thread
        );
    }
    // Small sidewall tread lugs stay above the existing sole contact plane.
    for (const sign of [-1, 1])
        for (let i = 0; i < 5; i++) {
            const x = (-0.004 + i * 0.024) * s;
            const pts = sampled(3, (t) =>
                surf.side(x + 0.003 * t * s, -a + (0.004 + 0.008 * t) * s, sign, 0.0008 * s)
            );
            seam(detail, pts, 0.0014 * s, shade(leather, 0.6));
        }
}
