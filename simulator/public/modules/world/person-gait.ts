import type { PersonSize } from './person-model.js';

export const STRIDES = {
    adult: { speed: 1.4, step: .70, arm: 24, lean: 3, rise: .032 },
    child: { speed: .95, step: .43, arm: 20, lean: 3, rise: .025 },
    school: { speed: 1.18, step: .55, arm: 23, lean: 3, rise: .030 },
    teen: { speed: 1.35, step: .68, arm: 19, lean: 4, rise: .032 },
    skip: { speed: 1.75, step: .60, arm: 34, lean: 6, rise: .065 },
    elder: { speed: .75, step: .43, arm: 12, lean: 8, rise: .015 },
    stroller: { speed: 1.05, step: .58, arm: 4, lean: 5, rise: .018 },
    bags: { speed: 1.12, step: .60, arm: 24, lean: 3, rise: .020 },
    jog: { speed: 2.7, step: .95, arm: 38, lean: 9, rise: .055 },
} as const;
export type Stride = keyof typeof STRIDES;

export function stepLength(size: PersonSize, stride: Stride, scale: number): number {
    return Math.min(STRIDES[stride].step * scale, 1.40 * (size.thigh + size.shin));
}
