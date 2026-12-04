import type { DroneState, Vector3 } from '../core/state-types.js';
import { emitAltitudeSourceNotice } from '../core/mission-notices.js';
import { getAutopilotRuntimeConfig } from '../autopilot/params-runtime.js';
import { envGroup } from '../environment/index.js';
import { measureSurfaceBelow } from '../sensors/downward.js';
import { downwardRangefinderMaximum } from '../sensors/rangefinder.js';
import { hasTeachingGnssFix, teachingAltitudeSource } from '../sensors/teaching-navigation.js';

const MAX_DROP_M = 0.6;
const DROP_BLEND_SECONDS = 0.8;
type AltitudeFlight = {
    warned?: 'info' | 'loss';
    exercise: boolean;
    takeoff?: Vector3;
    waypoint: Vector3 | null;
    loss?: { startZ: number; elapsed: number };
};
const states = new WeakMap<DroneState, AltitudeFlight>();

export function beginTeachingAltitudeFlight(drone: DroneState) {
    states.delete(drone);
}

export function noteTeachingAltitudeWaypoint(drone: DroneState, target: Vector3, takeoff = false) {
    const maximum = downwardRangefinderMaximum(drone);
    if (maximum === null) {
        states.delete(drone);
        return;
    }
    const state: AltitudeFlight = states.get(drone) ?? { exercise: false, waypoint: null };
    const outsideRange = target.z > maximum && measureSurfaceBelow(target).range > maximum;
    state.exercise = envGroup?.children.some(scene => scene.visible && scene.userData.teachingRangefinderLoss === true) === true;
    if (takeoff) state.takeoff = target.z > maximum ? { ...target } : undefined;
    else state.waypoint = target.z > maximum ? { ...target } : null;
    if (!outsideRange && (takeoff || drone.fsmState !== 'TAKEOFF_PROCESS')) state.loss = undefined;
    states.set(drone, state);

    if (!outsideRange) return;
    const source = teachingAltitudeSource(drone);
    if (source !== 'barometer' && source !== 'gnss') {
        warn(drone, state, lacksAltitudeEstimate(drone, state, source));
    }
}

function warn(drone: DroneState, state: AltitudeFlight, loss: boolean) {
    if (state.warned === 'loss' || (state.warned === 'info' && !loss)) return;
    state.warned = loss ? 'loss' : 'info';
    emitAltitudeSourceNotice(drone.name, drone.model, loss);
}

function lacksAltitudeEstimate(drone: DroneState, state: AltitudeFlight, source = teachingAltitudeSource(drone)) {
    if (source === 'barometer' || source === 'gnss') return false;
    // A normal waypoint uses the board estimate. An exercise can require an explicit source, and a program can select the laser itself.
    return state.exercise || source === 'laser' || (getAutopilotRuntimeConfig(drone.id).barometer.sampleRate <= 0 && !hasTeachingGnssFix(drone));
}

export function teachingAltitudeAdjustment(drone: DroneState, dt: number) {
    const state = states.get(drone);
    const maximum = downwardRangefinderMaximum(drone);
    if (!state || maximum === null || !currentAltitudeTarget(drone, state)) return undefined;
    if (!lacksAltitudeEstimate(drone, state)) {
        state.loss = undefined;
        return undefined;
    }
    const range = measureSurfaceBelow(drone.pos).range;
    if (!state.loss && range > maximum) {
        warn(drone, state, true);
        state.loss = { startZ: drone.pos.z, elapsed: 0 };
    }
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
    const target = state && currentAltitudeTarget(drone, state);
    if (!target || !state || !lacksAltitudeEstimate(drone, state)) return false;
    const maximum = downwardRangefinderMaximum(drone);
    return !!state.loss || (maximum !== null && measureSurfaceBelow(target).range > maximum);
}

function currentAltitudeTarget(drone: DroneState, state: AltitudeFlight) {
    const waypoint = drone.fsmState === 'TAKEOFF_PROCESS' ? state.takeoff : state.waypoint ?? state.takeoff;
    const { x, y, z } = drone.target_pos;
    return waypoint && waypoint.x === x && waypoint.y === y && waypoint.z === z ? waypoint : null;
}
