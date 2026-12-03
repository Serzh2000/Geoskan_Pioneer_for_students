import type { DroneState, Vector3 } from '../core/state-types.js';
import { emitAltitudeSourceNotice } from '../core/mission-notices.js';
import { envGroup } from '../environment/index.js';
import { measureSurfaceBelow } from '../sensors/downward.js';
import { downwardRangefinderMaximum } from '../sensors/rangefinder.js';
import { teachingAltitudeSource } from '../sensors/teaching-navigation.js';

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
    const maximum = downwardRangefinderMaximum(drone);
    if (maximum === null) {
        states.delete(drone);
        return;
    }
    const state = states.get(drone) ?? { warned: false, waypoint: null };
    const outsideRange = target.z > maximum && measureSurfaceBelow(target).range > maximum;
    const simulateLoss = envGroup?.children.some(scene => scene.visible && scene.userData.teachingRangefinderLoss === true) === true;
    state.waypoint = outsideRange && simulateLoss ? { ...target } : null;
    if (!state.waypoint) state.loss = undefined;
    states.set(drone, state);

    if (outsideRange && !state.warned && !hasHighAltitudeSource(drone)) {
        state.warned = true;
        emitAltitudeSourceNotice(drone.name, drone.model, simulateLoss);
    }
}

export function teachingAltitudeAdjustment(drone: DroneState, dt: number) {
    const state = states.get(drone);
    const maximum = downwardRangefinderMaximum(drone);
    if (!state || maximum === null || !isCurrentTeachingWaypoint(drone, state.waypoint)) return undefined;
    if (hasHighAltitudeSource(drone)) {
        state.loss = undefined;
        return undefined;
    }
    const range = measureSurfaceBelow(drone.pos).range;
    if (!state.loss && range > maximum) state.loss = { startZ: drone.pos.z, elapsed: 0 };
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
