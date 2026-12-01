import { hashSeed } from './person-model.js';

function ease(value: number) {
    const u = Math.max(0, Math.min(1, value));
    return u * u * (3 - 2 * u);
}

/** Close-up portrait morphs, sampled from simulation time so the two cameras agree. */
export function updateExpression(weights: number[] | undefined, seed: number, time: number) {
    if (!weights || weights.length < 2) return;
    const blinkCycle = Math.floor(time / 4.5);
    const blink = hashSeed(seed + 71 * blinkCycle);
    const onset = .7 + (blink & 0xffff) / 65535 * 1.45;
    const duration = .16 + (blink >>> 16) / 65535 * .05;
    const phase = (time - blinkCycle * 4.5 - onset) / duration;
    weights[0] = phase < .4 ? ease(phase / .4) : ease((1 - phase) / .6);

    const lookCycle = Math.floor(time / 9);
    const look = hashSeed(seed + 417 + 113 * lookCycle);
    const elapsed = time - lookCycle * 9 - 1 - (look & 0xffff) / 65535 * 3;
    const direction = look & 0x10000 ? 1 : -1;
    const amplitude = .28 + (look >>> 17) / 32767 * .18;
    weights[1] = direction * amplitude * ease(elapsed / .18) * ease((.95 - elapsed) / .25);
}
