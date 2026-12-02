import { currentDroneId, simSettings, type DroneState } from '../core/state.js';
import { simClock } from '../physics/sim-clock.js';

const VIRTUAL_RC_FRAME_TTL_S = 0.5;
const DEFAULT_CHANNELS = [1500, 1500, 1000, 1500, 1000, 1000, 1000, 1000];
const virtualFrames = new WeakMap<DroneState, { epoch: number[]; until: number; channels: number[] }>();
let physicalOwner: DroneState | undefined;

export function markPhysicalRcOwner(drone: DroneState | undefined) {
    physicalOwner = drone;
}

export function readVirtualRcChannels(drone: DroneState): readonly number[] | undefined {
    const frame = virtualFrames.get(drone);
    if (frame?.epoch === drone.rcChannels && simClock() < frame.until) return frame.channels;
    return undefined;
}

export function readActiveRcChannels(drone: DroneState): readonly number[] | undefined {
    if (simSettings.gamepadConnected && (!physicalOwner || (physicalOwner === drone && currentDroneId === drone.id))) {
        return drone.rcChannels;
    }
    return readVirtualRcChannels(drone);
}

export function writeVirtualRcFrame(drone: DroneState, values: readonly unknown[]) {
    const prior = virtualFrames.get(drone);
    const channels = [...(prior?.epoch === drone.rcChannels && simClock() < prior.until ? prior.channels : DEFAULT_CHANNELS)];
    let received = false;
    channels.forEach((_, index) => {
        const value = Number(values[index]);
        if (!Number.isFinite(value) || value === 0xff) return;
        channels[index] = Math.max(1000, Math.min(2000, value));
        received = true;
    });
    if (received) virtualFrames.set(drone, { epoch: drone.rcChannels, channels, until: simClock() + VIRTUAL_RC_FRAME_TTL_S });
}
