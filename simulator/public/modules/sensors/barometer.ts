import { getAutopilotRuntimeConfig } from '../autopilot/params-runtime.js';
import type { DroneState } from '../core/state.js';
import { simClock } from '../physics/sim-clock.js';

// Isothermal pressure scale height in metres. Pressure ratios are sufficient
// to calibrate a reference without introducing a simulated weather setting.
const PRESSURE_SCALE_HEIGHT = 8434;
type Calibration = {
    firstSampleAt: number;
    sampleCount: number;
    referenceZ: number;
    count: number;
    meanPressureDelta: number;
};
type Barometer = {
    epoch: DroneState['gyro'];
    lastAt: number;
    nextAt: number;
    altitude: number;
    sample: number;
    priorSample: number;
    rate: number;
    calibration: Calibration | null;
    offset: number;
};

const barometers = new WeakMap<DroneState, Barometer>();

function calibrate(barometer: Barometer, height: number, now: number) {
    const calibration = barometer.calibration;
    if (!calibration || now + 1e-9 < calibration.firstSampleAt) return;
    const pressureDelta = Math.expm1((calibration.referenceZ - height) / PRESSURE_SCALE_HEIGHT);
    calibration.count++;
    calibration.meanPressureDelta += (pressureDelta - calibration.meanPressureDelta) / calibration.count;
    if (calibration.count < calibration.sampleCount) return;
    // Anchor the mean sampled pressure to the power-on position. Movement
    // during a ground calibration can therefore shift the indicated zero.
    barometer.offset = PRESSURE_SCALE_HEIGHT * Math.log1p(calibration.meanPressureDelta);
    barometer.calibration = null;
}

export function updateBarometer(drone: DroneState) {
    const config = getAutopilotRuntimeConfig(drone.id).barometer;
    const now = simClock();
    const height = drone.pos.z;
    const dtSample = 1 / config.sampleRate;
    const previous = barometers.get(drone);
    const onGround = drone.fsmState === 'IDLE' && drone.status === 'IDLE';
    if (!previous || previous.epoch !== drone.gyro) {
        const initial: Barometer = {
            epoch: drone.gyro, lastAt: now, nextAt: now + dtSample,
            altitude: height, sample: height, priorSample: height, rate: config.sampleRate,
            calibration: onGround && config.sampleRate > 0 ? {
                firstSampleAt: now + config.calibrationDelayMs / 1000,
                sampleCount: config.calibrationSamples,
                referenceZ: height, count: 0, meanPressureDelta: 0
            } : null,
            offset: 0
        };
        calibrate(initial, height, now);
        barometers.set(drone, initial);
        return;
    }

    if (!onGround) previous.calibration = null;
    if (previous.rate !== config.sampleRate) {
        previous.rate = config.sampleRate;
        previous.nextAt = previous.lastAt + dtSample;
    }
    if (now + 1e-9 < previous.nextAt) return;
    calibrate(previous, height, now);

    // Pressure and converted height are monotone, so their three-sample
    // medians select the same sample without synthesizing an absolute pressure.
    const a = previous.priorSample;
    const b = previous.sample;
    const median = Math.max(Math.min(a, b), Math.min(Math.max(a, b), height));
    const sample = (config.pressureFiltering ? median : height) + previous.offset;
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
