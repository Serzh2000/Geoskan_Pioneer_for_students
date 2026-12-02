import { emitLongFlight, type LongFlightNotice } from '../core/mission-notices.js';
import type { DroneState, Vector3 } from '../core/state.js';
import { MOVEMENT_REACHED_EPSILON } from './fsm-internals.js';
import { getAutopilotHomePosition, getAutopilotRuntimeConfig } from './params-runtime.js';

const LONG_FLIGHT_SECONDS = 120;
const notified = new WeakMap<DroneState, { home: Vector3 | null; epoch: DroneState['gyro'] }>();

export function reportLongWaypoint(drone: DroneState, target: Vector3, commandSeconds?: number) {
    const home = getAutopilotHomePosition(drone.id);
    const previous = notified.get(drone);
    if (previous?.home === home && previous.epoch === drone.gyro) return;

    // Queued waypoints begin at the takeoff altitude. Each axis has its own speed limit.
    const startZ = drone.fsmState === 'TAKEOFF_PROCESS' ? drone.target_alt : drone.pos.z;
    const horizontal = Math.hypot(target.x - drone.pos.x, target.y - drone.pos.y);
    const dz = target.z - startZ;
    const distance = Math.hypot(horizontal, dz);
    const { vMax, vUp, vDown } = getAutopilotRuntimeConfig(drone.id).mission;
    const horizontalSeconds = horizontal / vMax;
    const verticalSeconds = Math.abs(dz) / (dz >= 0 ? vUp : vDown);
    const seconds = commandSeconds ?? Math.max(horizontalSeconds, verticalSeconds);
    if (!Number.isFinite(seconds) || seconds < LONG_FLIGHT_SECONDS || distance <= MOVEMENT_REACHED_EPSILON) return;
    const speedParameter: LongFlightNotice['speedParameter'] = horizontalSeconds >= verticalSeconds
        ? 'Copter_pos_vMax' : dz >= 0 ? 'Copter_pos_vUp' : 'Copter_pos_vDown';
    notified.set(drone, { home, epoch: drone.gyro });
    emitLongFlight({ droneName: drone.name, distance, seconds, speedParameter, commandSeconds });
}
