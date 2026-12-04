import { getAutopilotRuntimeConfig } from '../autopilot/params-runtime.js';
import type { DroneState } from '../core/state.js';
import { simClock } from '../physics/sim-clock.js';
import { readAttitude } from './attitude.js';

type MagneticField = readonly [number, number, number];
type CompassSample = {
    epoch: DroneState['gyro'];
    lastAt: number;
    nextAt: number;
    rate: number;
    field: MagneticField;
};
const samples = new WeakMap<DroneState, CompassSample>();

function measureField(drone: DroneState, config: ReturnType<typeof getAutopilotRuntimeConfig>['sensors']): MagneticField {
    const yaw = readAttitude(drone).yaw;
    // Keep the established SDK2 fixed magnetic field (gauss) and axis convention.
    return [
        0.2 * Math.cos(yaw) - config.compassOffsetX,
        -0.2 * Math.sin(yaw) - config.compassOffsetY,
        -0.45 - config.compassOffsetZ
    ];
}

export function updateCompass(drone: DroneState) {
    const config = getAutopilotRuntimeConfig(drone.id).sensors;
    const rate = config.compassRate;
    const interval = 1 / rate;
    const now = simClock();
    const sample = samples.get(drone);
    if (!sample || sample.epoch !== drone.gyro) {
        samples.set(drone, { epoch: drone.gyro, lastAt: now, nextAt: now + interval, rate, field: measureField(drone, config) });
        return;
    }

    if (sample.rate !== rate) {
        sample.rate = rate;
        sample.nextAt = sample.lastAt + interval;
    }
    if (now + 1e-9 < sample.nextAt) return;
    sample.field = measureField(drone, config);
    sample.lastAt = now;
    sample.nextAt = Math.max(now, sample.nextAt + interval);
}

export function readCompass(drone: DroneState): MagneticField {
    const sample = samples.get(drone);
    return sample?.epoch === drone.gyro ? sample.field : measureField(drone, getAutopilotRuntimeConfig(drone.id).sensors);
}
