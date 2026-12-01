import type { PersonSize } from './person-model.js';

export const STRIDES = {
    // Arm, lean, knee, twist and toe angles are in degrees. Clearance is a fraction of leg length.
    adult: { speed: 1.4, step: .70, arm: 24, lean: 2, knee: 7, twist: 7, toe: 22, clearance: .135 },
    child: { speed: .95, step: .43, arm: 26, lean: 2, knee: 14, twist: 8, toe: 15, clearance: .145 },
    school: { speed: 1.18, step: .55, arm: 24, lean: 2, knee: 10, twist: 7.5, toe: 18, clearance: .142 },
    teen: { speed: 1.35, step: .68, arm: 20, lean: 1.5, knee: 7.5, twist: 6, toe: 22, clearance: .13 },
    skip: { speed: 1.75, step: .60, arm: 34, lean: 6, rise: .065 },
    elder: { speed: .75, step: .43, arm: 15, lean: 3.5, knee: 14.5, twist: 5, toe: 16, clearance: .119 },
    stroller: { speed: 1.05, step: .58, arm: 4, lean: 5, knee: 13 },
    bags: { speed: 1.12, step: .60, arm: 24, lean: 3, knee: 13 },
    jog: { speed: 2.7, step: .95, arm: 38, lean: 9, rise: .055 },
} as const;
export type Stride = keyof typeof STRIDES;
// Fraction of a half-cycle on either side of the change of support.
export const JOG_FLIGHT = .16;

export function briskWalk(stride: Stride, speed: number) {
    const gait = STRIDES[stride];
    return 'clearance' in gait && speed > gait.speed * 1.14;
}

/** Points the toe down after release and raises it before landing. The planted sole stays flat. */
export function swingFootPitch(phase: number, leg: number, amplitude: number, flight = 0) {
    const t = ((phase / Math.PI + .5 + leg) % 2 + 2) % 2;
    if (t >= flight && t <= 1 - flight) return 0;
    const u = (t + 1 + flight) % 2 / (1 + 2 * flight);
    const angle = Math.PI * u;
    return amplitude * 1.54 * Math.sin(angle) ** 2 * Math.sin(2 * angle);
}

export function stepLength(size: PersonSize, stride: Stride, scale: number): number {
    return Math.min(STRIDES[stride].step * scale, 1.40 * (size.thigh + size.shin));
}

/** Vertical hip-to-ankle distance as the body travels over its planted foot. */
export function stanceDepth(size: PersonSize, stride: Stride, length: number, t: number, scale: number, jogging = false) {
    const gait = STRIDES[stride], { thigh, shin } = size;
    if (jogging) {
        const stance = Math.max(JOG_FLIGHT, Math.min(1 - JOG_FLIGHT, t));
        const progress = (stance - JOG_FLIGHT) / (1 - 2 * JOG_FLIGHT);
        const bend = (22 + 21 * Math.sin(Math.PI * progress) ** 2) * Math.PI / 180;
        const reach2 = thigh * thigh + shin * shin + 2 * thigh * shin * Math.cos(bend);
        return Math.sqrt(reach2 - (length * (.5 - stance)) ** 2);
    }
    if ('rise' in gait) {
        return Math.sqrt((thigh + shin) ** 2 - (length * .55) ** 2) - .005
            + gait.rise * scale * Math.sin(Math.PI * t) ** 2;
    }
    // Load the knee after contact; extend it as the pelvis passes over the ankle.
    const bend = (gait.knee + 5 * (1 + Math.cos(2 * Math.PI * (t - .18)))) * Math.PI / 180;
    const radius2 = thigh * thigh + shin * shin + 2 * thigh * shin * Math.cos(bend);
    const contactDepth = Math.sqrt(radius2 - (length / 2) ** 2);
    const arcDepth = Math.sqrt(radius2 - (length * (.5 - t)) ** 2);
    // Round the bottom of the arc as weight transfers between the two feet.
    const u = Math.min(1, Math.min(t, 1 - t) / .12);
    return contactDepth + (arcDepth - contactDepth) * u * u * (3 - 2 * u);
}
