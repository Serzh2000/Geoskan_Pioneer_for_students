import { getAutopilotRuntimeConfig } from '../autopilot/params-runtime.js';
import type { DroneState } from '../core/state.js';
import { simClock } from '../physics/sim-clock.js';

type Barometer = {
    epoch: DroneState['gyro'];
    lastAt: number;
    nextAt: number;
    altitude: number;
    sample: number;
    priorSample: number;
    rate: number;
};

const barometers = new WeakMap<DroneState, Barometer>();

export function updateBarometer(drone: DroneState) {
    const config = getAutopilotRuntimeConfig(drone.id).barometer;
    const now = simClock();
    const height = drone.pos.z;
    const dtSample = 1 / config.sampleRate;
    const previous = barometers.get(drone);
    if (!previous || previous.epoch !== drone.gyro) {
        barometers.set(drone, {
            epoch: drone.gyro, lastAt: now, nextAt: now + dtSample,
            altitude: height, sample: height, priorSample: height, rate: config.sampleRate
        });
        return;
    }

    if (previous.rate !== config.sampleRate) {
        previous.rate = config.sampleRate;
        previous.nextAt = previous.lastAt + dtSample;
    }
    if (now + 1e-9 < previous.nextAt) return;

    // Pressure and converted height are monotone, so their three-sample
    // medians select the same sample without synthesizing an absolute pressure.
    const a = previous.priorSample;
    const b = previous.sample;
    const median = Math.max(Math.min(a, b), Math.min(Math.max(a, b), height));
    const sample = config.pressureFiltering ? median : height;
    const elapsed = now - previous.lastAt;
    const alpha = -Math.expm1(-2 * Math.PI * config.bandwidth * elapsed);
    previous.altitude += alpha * (sample - previous.altitude);
    previous.priorSample = b;
    previous.sample = height;
    previous.lastAt = now;
    previous.nextAt = Math.max(now, previous.nextAt + dtSample);
}

export function readBarometer(drone: DroneState) {
    const sample = barometers.get(drone);
    return sample?.epoch === drone.gyro ? sample.altitude : drone.pos.z;
}
