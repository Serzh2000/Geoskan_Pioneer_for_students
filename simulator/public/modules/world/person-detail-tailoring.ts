import * as THREE from 'three';
import { Detail, Surface, sampled, seam, shade, v, type Point, type RGB } from './person-detail-geometry.js';

export function torso(detail: Detail, surf: Surface, style: string, w: number, h: number, fabric: RGB, trim: RGB) {
    const front = (y: number, z: number, lift: number) => surf.front(y * w, z * h, lift * w);
    const line = (y0: number, z0: number, y1: number, z1: number, bow: number, radius: number, color: RGB) => {
        seam(
            detail,
            sampled(9, (t) =>
                front(
                    THREE.MathUtils.lerp(y0, y1, t),
                    THREE.MathUtils.lerp(z0, z1, t) + bow * Math.sin(t * Math.PI),
                    0.0018
                )
            ),
            radius * w,
            color
        );
    };
    if (style === 'puffer' || style === 'quilt') {
        // Separate baffles on either side of the zip. The raised middle and compressed seam give each chamber volume.
        for (const side of [-1, 1])
            for (const level of [0.18, 0.32, 0.46, 0.6, 0.74]) {
                const columns: Point[][] = [];
                for (let i = 0; i <= 7; i++) {
                    const t = i / 7,
                        y = side > 0 ? 0.013 + t * 0.112 : -0.125 + t * 0.112;
                    const wave = (0.023 * Math.abs(y)) / 0.125,
                        width = 0.102;
                    const row = sampled(7, (f) =>
                        front(
                            y,
                            level + wave + f * width,
                            0.0015 + 0.016 * Math.sin(f * Math.PI) * Math.sin(t * Math.PI)
                        )
                    );
                    if (row.length) columns.push(row);
                }
                if (columns.length > 1) detail.panel(columns, fabric);
                line(side * 0.013, level, side * 0.124, level + 0.021, -0.007, 0.0014, shade(fabric, 0.65));
                if (style === 'quilt')
                    line(
                        side * 0.026,
                        level + 0.01,
                        side * 0.107,
                        level + 0.109,
                        0.003,
                        0.0012,
                        shade(fabric, 0.82)
                    );
            }
    } else {
        const tailored = ['blazer', 'trench', 'uniform', 'jacket'].includes(style);
        for (const side of [-1, 1]) {
            if (tailored || style === 'track' || style === 'windbreaker') {
                // A pocket flap with a turned lower lip and two shallow gussets at its corners.
                const patch: Point[][] = [];
                for (let i = 0; i <= 8; i++) {
                    const t = i / 8,
                        y = side > 0 ? 0.045 + t * 0.069 : -0.114 + t * 0.069;
                    const row = sampled(6, (f) =>
                        front(
                            y,
                            0.21 + 0.014 * Math.abs(t - 0.5) + 0.113 * f,
                            0.002 + 0.011 * Math.sin(t * Math.PI) * Math.sin(f * Math.PI * 0.79)
                        )
                    );
                    if (row.length) patch.push(row);
                }
                if (patch.length > 1) detail.panel(patch, shade(fabric, 0.9));
                const cols: Point[][] = [];
                for (let i = 0; i < 7; i++) {
                    const t = i / 6,
                        y = side > 0 ? 0.045 + t * 0.069 : -0.114 + t * 0.069;
                    const z = 0.31 + (0.036 * Math.abs(y)) / 0.114,
                        dip = 0.012 * Math.sin(Math.PI * t);
                    const row = sampled(4, (f) =>
                        front(y, z + f * 0.044 - dip, 0.002 + (0.01 - 0.004 * f) * Math.sin(Math.PI * t))
                    );
                    if (row.length) cols.push(row);
                }
                if (cols.length > 1) detail.panel(cols, shade(fabric, 1.08));
                line(side * 0.045, 0.312, side * 0.113, 0.338, -0.007, 0.0017, shade(fabric, 0.65));
                const snap = front(side * 0.079, 0.342, 0.012);
                if (snap && tailored)
                    detail.tube([snap, snap.clone().add(v(0.002 * w, 0, 0))], 0.0037 * w, shade(trim, 0.8), 8);
            } else {
                // Bust dart and the two softer folds released from the waist of a dress or blouse.
                for (const y of [0.062, 0.084]) {
                    const pleat: Point[][] = [];
                    for (let i = 0; i < 5; i++) {
                        const across = (i / 4 - 0.5) * 0.021;
                        const row = sampled(8, (t) =>
                            front(
                                side * (y + 0.017 * t) + across,
                                style === 'dress' ? 0.40 + t * 0.17 : 0.3 + t * 0.27,
                                0.001 + 0.005 * Math.sin(t * Math.PI) * Math.sin((i / 4) * Math.PI)
                            )
                        );
                        if (row.length) pleat.push(row);
                    }
                    if (pleat.length > 1) detail.panel(pleat, shade(fabric, 0.97));
                }
                line(side * 0.067, style === 'dress' ? 0.40 : 0.28, side * 0.1, 0.64, -0.018, 0.0018, shade(fabric, 1.1));
                line(side * 0.1, 0.29, side * 0.119, 0.2, 0.005, 0.0013, shade(fabric, 0.77));
            }
            line(side * 0.041, 0.785, side * 0.128, 0.847, 0.011, 0.0017, shade(fabric, 0.79));
        }
    }
    if (['jacket', 'shirt', 'blazer'].includes(style)) {
        const welt: Point[][] = [];
        for (let i = 0; i <= 8; i++) {
            const t = i / 8;
            const y = 0.049 + t * 0.066;
            const row = sampled(5, (f) =>
                front(
                    y,
                    0.62 + 0.014 * t + 0.026 * f,
                    0.002 + 0.006 * Math.sin(f * Math.PI) * Math.sin(t * Math.PI)
                )
            );
            if (row.length) welt.push(row);
        }
        if (welt.length > 1) detail.panel(welt, fabric.clone().lerp(trim, 0.12));
        line(0.049, 0.644, 0.115, 0.658, 0, 0.0016, shade(fabric, 0.64));
    }
    if (['jacket', 'puffer', 'quilt', 'windbreaker', 'track'].includes(style)) {
        const zipper = shade(trim, 0.94);
        for (const y of [-0.006, 0.006]) line(y, 0.21, y, 0.82, 0, 0.0013, zipper);
        // Suspended slider and a hollow pull-tab.
        const tab = front(0, 0.69, 0.012);
        if (tab) {
            detail.tube([tab, tab.clone().add(v(0, 0, 0.009 * w))], 0.0032 * w, zipper);
            const loop = [
                v(0, 0, 0),
                v(0.004, -0.003, -0.009),
                v(0.004, -0.003, -0.021),
                v(0.004, 0.003, -0.021),
                v(0.004, 0.003, -0.009),
                v(0, 0, 0)
            ].map((p) => p.multiplyScalar(w).add(tab));
            detail.tube(loop.slice(0, 4), 0.0014 * w, zipper);
            detail.tube(loop.slice(3), 0.0014 * w, zipper);
        }
    }
}
