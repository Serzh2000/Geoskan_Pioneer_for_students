import type { DroneModelId } from './drone-models.js';

/** Bounds of the stock airframes with guards, measured from the GLBs in metres. */
export const DRONE_DIMENSIONS = {
    'pioneer-basic': { width: 0.2843, depth: 0.2843, height: 0.1055 },
    'pioneer-mini2': { width: 0.199, depth: 0.1492, height: 0.0485 }
} satisfies Record<DroneModelId, { width: number; depth: number; height: number }>;
