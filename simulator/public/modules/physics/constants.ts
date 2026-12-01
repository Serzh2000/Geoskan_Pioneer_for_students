import { OBJECT_TYPE } from '../shared/object-types.js';
import type { DroneModelId } from '../core/drone-models.js';
import { DRONE_DIMENSIONS } from '../core/drone-dimensions.js';

export const TRACE_SAMPLE_INTERVAL = 0.05;
// Физика интегрируется фиксированным шагом независимо от частоты кадров и
// simSpeed — иначе один большой Euler-шаг (при просадке FPS или ускорении)
// даёт другое поведение полёта на разных машинах и может дать PD-регуляторам
// автопилота (updateAutoFlight/updateManualFlight) шаг, близкий к границе
// устойчивости. simSpeed управляет ЧИСЛОМ подшагов за кадр (см. animation-loop.ts),
// а не их размером.
export const PHYSICS_FIXED_DT = 1 / 120;
export const DRONE_COLLISION_RADIUS = 0.15;

const COLLISION_CLEARANCE = {
    'pioneer-basic': { radius: DRONE_COLLISION_RADIUS, wallRadius: 0.171 },
    'pioneer-mini2': { radius: 0.10, wallRadius: 0.11 }
} as const;

export type DroneCollisionClearance = { radius: number; wallRadius: number };

/**
 * Gate clearance uses the guarded half-width. Walls use the furthest vertex
 * of the guard from the yaw axis, with extra reach for a banked airframe.
 */
export function droneCollisionClearance(model: DroneModelId = 'pioneer-basic', orientation?: { pitch: number; roll: number }): DroneCollisionClearance {
    const clearance = COLLISION_CLEARANCE[model];
    if (!orientation) return clearance;
    const cosTilt = Math.cos(orientation.pitch) * Math.cos(orientation.roll);
    const sinTilt = Math.sqrt(Math.max(0, 1 - cosTilt * cosTilt));
    const { height } = DRONE_DIMENSIONS[model];
    const wallRadius = Math.min(
        clearance.wallRadius + height * sinTilt,
        Math.hypot(clearance.wallRadius, height)
    );
    return { radius: clearance.radius, wallRadius };
}
export const COLLISION_SAMPLE_STEP = 0.08;
export const MANUAL_TAKEOFF_THROTTLE = 1200;

export const NON_COLLIDABLE_TYPES = new Set([
    'Ground',
    OBJECT_TYPE.GROUND,
    OBJECT_TYPE.GATE,
    OBJECT_TYPE.FPV_CUBE,
    OBJECT_TYPE.ROAD,
    OBJECT_TYPE.RAILWAY,
    'Площадка H',
    'Площадка ⚡',
    OBJECT_TYPE.START_POSITION,
    OBJECT_TYPE.HELIPORT,
    OBJECT_TYPE.CHARGE_STATION,
    OBJECT_TYPE.CARGO,
    OBJECT_TYPE.CARGO_SMALL
]);
