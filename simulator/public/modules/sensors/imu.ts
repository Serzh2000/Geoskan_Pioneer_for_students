import { Euler, Quaternion, Vector3 } from 'three';
import { getAutopilotRuntimeConfig, type AutopilotRuntimeConfig } from '../autopilot/params-runtime.js';
import type { DroneState, Vector3 as Components } from '../core/state.js';
import { clamp } from '../shared/math.js';
import { simClock } from '../physics/sim-clock.js';

const GRAVITY = 9.81;
const DEG_TO_RAD = Math.PI / 180;
const classicAccelRanges = [2, 4, 8, 16];
// Accelerometer cutoff by ICM20689 setting, from the Station parameter help.
const classicAccelBandwidthHz = [218.1, 218.1, 99, 44.8, 21.2, 10.2, 5.1, 420, 1046];
const classicGyroRanges = [250, 500, 1000, 2000];
const miniAccelRanges = [32, 16, 8, 4];
const miniGyroRanges = [2000, 1000, 500, 250, 125, 62.5, 31.25, 15.625];

const euler = new Euler(0, 0, 0, 'ZYX');
const inverseBody = new Quaternion();
const delta = new Quaternion();
const bodyAcceleration = new Vector3();
const rawRates = new WeakMap<DroneState, { epoch: Components; reading: Components }>();
const zero = { x: 0, y: 0, z: 0 };
const published = new WeakMap<DroneState, {
    accel: Components; gyro: Components; imu: AutopilotRuntimeConfig['imu']; accelAt: number; gyroAt: number
}>();

export function readRawBodyRates(drone: DroneState): Readonly<Components> {
    const sample = rawRates.get(drone);
    return sample?.epoch === drone.gyro ? sample.reading : zero;
}

export function updateSimulatedImu(
    drone: DroneState, previousVelocity: Components, previousAttitude: DroneState['orientation'], dt: number
) {
    if (!Number.isFinite(dt) || dt <= 0) return;

    // Axes follow the body model: X right, Y forward, Z up.
    const attitude = drone.orientation;
    inverseBody.setFromEuler(euler.set(attitude.pitch, attitude.roll, attitude.yaw)).invert();
    bodyAcceleration.set(
        (drone.vel.x - previousVelocity.x) / dt,
        (drone.vel.y - previousVelocity.y) / dt,
        (drone.vel.z - previousVelocity.z) / dt + GRAVITY
    ).applyQuaternion(inverseBody);

    // Relative quaternion gives the body's shortest turn and handles ±π wrapping.
    delta.setFromEuler(euler.set(previousAttitude.pitch, previousAttitude.roll, previousAttitude.yaw))
        .invert().multiply(inverseBody.invert());
    const turnSine = Math.hypot(delta.x, delta.y, delta.z);
    const signedAngle = 2 * Math.atan2(turnSine, Math.abs(delta.w)) * (delta.w < 0 ? -1 : 1);
    const factor = turnSine > 1e-12 ? signedAngle / (turnSine * dt) : 0;
    let raw = rawRates.get(drone);
    if (!raw || raw.epoch !== drone.gyro) {
        raw = { epoch: drone.gyro, reading: { ...zero } };
        rawRates.set(drone, raw);
    }
    const rates = raw.reading;
    // qPrev^-1 qNow rotates in the prior body frame. For an axis-angle, that
    // axis is identical in the current body frame.
    rates.x = delta.x * factor;
    rates.y = delta.y * factor;
    rates.z = delta.z * factor;

    const imu = getAutopilotRuntimeConfig(drone.id).imu;
    const mini = drone.model === 'pioneer-mini2';
    let output = published.get(drone);
    if (!output || output.imu !== imu || output.accel !== drone.accel || output.gyro !== drone.gyro) {
        output = { accel: drone.accel, gyro: drone.gyro, imu, accelAt: -Infinity, gyroAt: -Infinity };
        published.set(drone, output);
    }

    const time = simClock();
    const chipRate = mini ? Infinity : imu.classicSampleRate;
    if (output.accelAt === -Infinity || time - output.accelAt >= 1 / Math.min(chipRate, imu.accelRate)) {
        const limit = GRAVITY * (mini ? miniAccelRanges[imu.miniAccelRange] : classicAccelRanges[imu.classicAccelRange]);
        const weight = mini || !Number.isFinite(output.accelAt) ? 1 :
            -Math.expm1(-2 * Math.PI * classicAccelBandwidthHz[imu.classicAccelBandwidth] * (time - output.accelAt));
        bodyAcceleration.clampScalar(-limit, limit);
        drone.accel.x += weight * (bodyAcceleration.x - imu.accelOffsetX * GRAVITY - drone.accel.x);
        drone.accel.y += weight * (bodyAcceleration.y - imu.accelOffsetY * GRAVITY - drone.accel.y);
        drone.accel.z += weight * (bodyAcceleration.z - imu.accelOffsetZ * GRAVITY - drone.accel.z);
        output.accelAt = time;
    }
    if (output.gyroAt === -Infinity || time - output.gyroAt >= 1 / Math.min(chipRate, imu.gyroRate)) {
        const limit = DEG_TO_RAD * (mini ? miniGyroRanges[imu.miniGyroRange] : classicGyroRanges[imu.classicGyroRange]);
        drone.gyro.x = clamp(rates.x, -limit, limit) - imu.gyroOffsetX;
        drone.gyro.y = clamp(rates.y, -limit, limit) - imu.gyroOffsetY;
        drone.gyro.z = clamp(rates.z, -limit, limit) - imu.gyroOffsetZ;
        output.gyroAt = time;
    }
}
