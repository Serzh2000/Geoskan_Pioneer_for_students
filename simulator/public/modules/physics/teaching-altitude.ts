import type { DroneState, Vector3 } from '../core/state-types.js';
import { emitAltitudeSourceNotice } from '../core/mission-notices.js';
import { measureSurfaceBelow } from '../sensors/downward.js';
import { teachingAltitudeSource } from '../sensors/teaching-navigation.js';

const TEACHING_RANGE_M = 4;
const MAX_DROP_M = 0.6;
const DROP_BLEND_SECONDS = 0.8;
const states = new WeakMap<DroneState, {
    warned: boolean;
    waypoint: Vector3 | null;
    loss?: { startZ: number; elapsed: number };
}>();

export function beginTeachingAltitudeFlight(drone: DroneState) {
    states.delete(drone);
}

export function noteTeachingAltitudeWaypoint(drone: DroneState, target: Vector3) {
    const state = states.get(drone) ?? { warned: false, waypoint: null };
    const outsideRange = target.z > TEACHING_RANGE_M && measureSurfaceBelow(target).range > TEACHING_RANGE_M;
    state.waypoint = outsideRange ? { ...target } : null;
    if (!outsideRange) state.loss = undefined;
    states.set(drone, state);

    if (outsideRange && !state.warned && !hasHighAltitudeSource(drone)) {
        state.warned = true;
        emitAltitudeSourceNotice(drone.name, drone.model);
    }
}

export function teachingAltitudeAdjustment(drone: DroneState, dt: number) {
    const state = states.get(drone);
    if (!state || !isCurrentTeachingWaypoint(drone, state.waypoint)) return undefined;
    if (hasHighAltitudeSource(drone)) {
        state.loss = undefined;
        return undefined;
    }
    const range = measureSurfaceBelow(drone.pos).range;
    if (!state.loss && range > TEACHING_RANGE_M) state.loss = { startZ: drone.pos.z, elapsed: 0 };
    if (!state.loss) return undefined;
    state.loss.elapsed += dt;
    const blend = Math.min(1, state.loss.elapsed / DROP_BLEND_SECONDS);
    const surfaceZ = drone.pos.z - range;
    return {
        maxZ: Math.max(surfaceZ + 0.35, state.loss.startZ - MAX_DROP_M * blend),
        planarScale: 1 - 0.3 * blend
    };
}

export function teachingAltitudeBlocksArrival(drone: DroneState) {
    const state = states.get(drone);
    return Boolean(state && isCurrentTeachingWaypoint(drone, state.waypoint) && !hasHighAltitudeSource(drone));
}

function hasHighAltitudeSource(drone: DroneState) {
    const source = teachingAltitudeSource(drone);
    return source === 'barometer' || source === 'gnss';
}

function isCurrentTeachingWaypoint(drone: DroneState, waypoint: Vector3 | null) {
    const { x, y, z } = drone.target_pos;
    return Boolean(waypoint && waypoint.x === x && waypoint.y === y && waypoint.z === z);
}
