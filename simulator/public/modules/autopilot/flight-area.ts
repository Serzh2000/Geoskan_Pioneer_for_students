import type { DroneState, Vector3 } from '../core/state.js';
import { flightAreaCenter, getAutopilotRuntimeConfig } from './params-runtime.js';

export function outsideFlightArea(drone: DroneState, point: Vector3): boolean {
    const radius = getAutopilotRuntimeConfig(drone.id).mission.flightRadius;
    const home = flightAreaCenter(drone.id);
    return !!home && radius > 0 && Math.hypot(point.x - home.x, point.y - home.y) > radius + 1e-8;
}

/** Limit outward motion only. A reduced radius must allow a drone outside it to return. */
export function limitHorizontalTravel(drone: DroneState, previous: Vector3) {
    const home = flightAreaCenter(drone.id);
    const radius = getAutopilotRuntimeConfig(drone.id).mission.flightRadius;
    if (!home || radius === 0) return;
    const dx = drone.pos.x - home.x;
    const dy = drone.pos.y - home.y;
    const distance = Math.hypot(dx, dy);
    if (distance <= radius) return;
    const limit = Math.max(radius, Math.hypot(previous.x - home.x, previous.y - home.y));
    if (distance < limit) return;
    const nx = dx / distance;
    const ny = dy / distance;
    drone.pos.x = home.x + nx * limit;
    drone.pos.y = home.y + ny * limit;
    const outward = Math.max(0, drone.vel.x * nx + drone.vel.y * ny);
    drone.vel.x -= outward * nx;
    drone.vel.y -= outward * ny;
}
