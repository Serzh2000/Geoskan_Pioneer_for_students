import type { AutopilotRuntimeConfig } from '../autopilot/params-runtime.js';
import { getAutopilotRuntimeConfig } from '../autopilot/params-runtime.js';
import { shouldSpinRotors } from '../autopilot/fsm-runtime.js';
import type { DroneState } from '../core/state.js';
import { clamp } from '../shared/math.js';
import { simClock } from './sim-clock.js';

const SPINUP_SECONDS = 0.24;
const BASIC_IDLE_RPM = [3270, 3300, 3260, 3290];
const MINI2_IDLE_RPM = [8810, 8890, 8840, 8870];
const MOTOR_OFFSETS = [-25, 15, -12, 22];
type MotorRpm = [number, number, number, number];
const stallSample: MotorRpm = [0, 0, 0, 0];
const spinups = new WeakMap<DroneState, { startedAt: number; idleRpm: number[] }>();

function voltageFactor(voltage: number) {
    return 0.85 + 0.15 * clamp((voltage - 6.6) / 1.8, 0, 1);
}

function idleRpm(drone: DroneState) {
    const nominal = drone.model === 'pioneer-mini2' ? MINI2_IDLE_RPM : BASIC_IDLE_RPM;
    return nominal.map(rpm => rpm * voltageFactor(drone.batteryTerminalVoltage));
}

export function startMotorSpinup(drone: DroneState) {
    spinups.set(drone, { startedAt: simClock(), idleRpm: idleRpm(drone) });
}

export function checkMotorStall(drone: DroneState, limit: number) {
    sampleMotorRpm(drone, stallSample);
    const peak = Math.max(stallSample[0], stallSample[1], stallSample[2], stallSample[3]);
    if (peak <= limit) return null;
    return peak;
}

export function canPassMotorCheck(drone: DroneState, motors: AutopilotRuntimeConfig['motors']) {
    if (motors.useStallGuard) {
        // Takeoff switches directly from the idle ramp to the loaded motor model.
        sampleFlightMotorRpm(drone, stallSample, motors.minPwm);
        if (Math.max(...stallSample) > motors.stallRpm) return false;
    }
    if (motors.motorCheckTime === 0) return true;

    // The four motors share a linear ramp and have slightly different idle speeds.
    // Check whether a sample can satisfy all limits within the allotted window.
    // The result is available immediately so arm/takeoff issued back-to-back work.
    const idle = spinups.get(drone)?.idleRpm ?? idleRpm(drone);
    const slowest = Math.min(...idle);
    const fastest = Math.max(...idle);
    const firstEligibleFraction = motors.startRpmMin / slowest;
    const lastEligibleFraction = Math.min(
        1,
        motors.motorCheckTime / SPINUP_SECONDS,
        motors.startRpmMax / fastest,
        motors.startRpmSigma / (fastest - slowest)
    );
    return lastEligibleFraction > 0 && firstEligibleFraction <= lastEligibleFraction;
}

function sampleMotorRpm(drone: DroneState, rpm: MotorRpm) {
    if (!shouldSpinRotors(drone)) {
        rpm.fill(0);
        return;
    }

    if (drone.fsmState === 'PREFLIGHT') {
        const ramp = spinups.get(drone);
        if (!ramp) {
            rpm.fill(0);
            return;
        }
        const fraction = clamp((simClock() - ramp.startedAt) / SPINUP_SECONDS, 0, 1);
        for (let i = 0; i < rpm.length; i++) rpm[i] = ramp.idleRpm[i] * fraction;
        return;
    }

    sampleFlightMotorRpm(drone, rpm, getAutopilotRuntimeConfig(drone.id).motors.minPwm);
}

function sampleFlightMotorRpm(drone: DroneState, rpm: MotorRpm, minPwm: number) {
    // Approximate loaded speed and attitude mixing. The kinematic simulator has
    // no propeller/ESC dynamics, and these readings do not calibrate real motors.
    const nominal = drone.model === 'pioneer-mini2' ? 15400 : 11900;
    const planarLoad = Math.min(1200, Math.hypot(drone.vel.x, drone.vel.y) * 120);
    const verticalLoad = clamp(drone.vel.z * 800, -1000, 1200);
    const supply = voltageFactor(drone.batteryTerminalVoltage);
    const base = (nominal + planarLoad + verticalLoad) * supply;
    const roll = clamp(drone.orientation.roll * 600, -400, 400);
    const pitch = clamp(drone.orientation.pitch * 600, -400, 400);
    rpm[0] = base + (pitch + roll) + MOTOR_OFFSETS[0];
    rpm[1] = base + (-pitch + roll) + MOTOR_OFFSETS[1];
    rpm[2] = base + (-pitch - roll) + MOTOR_OFFSETS[2];
    rpm[3] = base + (pitch - roll) + MOTOR_OFFSETS[3];
    // Minimum in-flight ESC duty, approximated with the motor's unloaded full-duty speed.
    const minRpm = minPwm * (drone.model === 'pioneer-mini2' ? 24000 : 18000) * supply;
    for (let i = 0; i < rpm.length; i++) rpm[i] = Math.max(minRpm, rpm[i]);
}

export function readMotorRpm(drone: DroneState): MotorRpm {
    const rpm: MotorRpm = [0, 0, 0, 0];
    sampleMotorRpm(drone, rpm);
    return rpm;
}
