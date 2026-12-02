import type { AutopilotRuntimeConfig } from '../autopilot/params-runtime.js';
import type { DroneState } from '../core/state.js';
import { clamp } from '../shared/math.js';

// Board gains apply to normalized throttle. The simulator controls acceleration in m/s².
const VELOCITY_P_SCALE = 16;
const VELOCITY_I_SCALE = 12;
const VERTICAL_DAMPING = 4;
const MAX_ACCELERATION = 12;
const HOVER_THROTTLE = 0.5;
const ANTI_WINDUP_RATE = 8;
const actuation = new WeakMap<DroneState, {
    controller: NonNullable<DroneState['verticalController']>;
    thrust: number;
    phaseTime: number;
}>();

type VerticalCommand = {
    phase: NonNullable<DroneState['verticalController']>['phase'];
    requestedVelocity: number;
    feedForwardVelocity: number;
    feedForwardAcceleration: number;
    gyroRate: number;
    throttleLimit: AutopilotRuntimeConfig['throttleLimit'];
    downLimit: number;
    upLimit: number;
};

function thrustHeadroom(voltage: number, limit: AutopilotRuntimeConfig['throttleLimit']) {
    if (!Number.isFinite(voltage) || limit.lowVoltage <= 0 || limit.highVoltage <= limit.lowVoltage) return Infinity;
    const fraction = clamp((voltage - limit.lowVoltage) / (limit.highVoltage - limit.lowVoltage), 0, 1);
    const maxThrottle = limit.lowThrottle + fraction * (limit.highThrottle - limit.lowThrottle);
    // The throttle curve limits climb authority above the calibrated hover point.
    return Math.max(0, (maxThrottle - HOVER_THROTTLE) / (1 - HOVER_THROTTLE)) * MAX_ACCELERATION;
}

export function updateVerticalVelocity(
    drone: DroneState,
    gains: AutopilotRuntimeConfig['altitude'],
    command: VerticalCommand,
    dt: number
) {
    const { phase, requestedVelocity, feedForwardVelocity, feedForwardAcceleration, gyroRate, throttleLimit, downLimit, upLimit } = command;
    const previousController = drone.verticalController;
    if (drone.verticalController?.phase !== phase || drone.verticalController.integralGain !== gains.i) {
        drone.verticalController = { phase, integralGain: gains.i, integral: 0 };
    }

    const controller = drone.verticalController;
    const target = clamp(requestedVelocity, -downLimit, upLimit);
    const velocity = clamp(drone.vel.z, -downLimit, upLimit);
    let output = actuation.get(drone);
    if (output?.controller !== controller) {
        output = {
            controller,
            thrust: previousController ? output?.thrust ?? 0 : 0,
            phaseTime: 0
        };
        actuation.set(drone, output);
    }
    output.phaseTime += dt;
    const proportionalGain = gains.p * VELOCITY_P_SCALE;
    // Planned trajectories include the thrust needed to maintain their feed-forward speed.
    const feedForward = clamp(feedForwardVelocity, -downLimit, upLimit) * (VERTICAL_DAMPING + proportionalGain * (1 - gains.b));
    // The flight solver runs at a different rate from the board's gyro samples.
    const gyroSamples = Math.floor(output.phaseTime * gyroRate);
    const takeoffRamp = phase === 'TAKEOFF_PROCESS' && gyroRate > 0 && gyroSamples <= gains.takeoffRampSamples
        ? 1.5 * gyroSamples / gyroRate * MAX_ACCELERATION
        : 0;
    const damping = VERTICAL_DAMPING * velocity;
    const baseAcceleration = proportionalGain * (gains.b * target - velocity) - damping
        + feedForward + feedForwardAcceleration + takeoffRamp;
    const minimumAcceleration = Math.max(-MAX_ACCELERATION, (-downLimit - velocity) / dt);
    const climbAuthority = Math.max(-MAX_ACCELERATION, thrustHeadroom(drone.batteryVoltage, throttleLimit) - damping);
    const maximumAcceleration = Math.max(minimumAcceleration, Math.min(MAX_ACCELERATION, climbAuthority, (upLimit - velocity) / dt));

    const integralStep = gains.i * VELOCITY_I_SCALE * (target - velocity) * dt;
    const candidateIntegral = clamp(controller.integral + integralStep, -MAX_ACCELERATION, MAX_ACCELERATION);
    const candidateAcceleration = baseAcceleration + candidateIntegral;
    // At a limit, keep the integral only if it can bring the acceleration back inside the range.
    const wouldWindUp = (candidateAcceleration > maximumAcceleration && integralStep > 0)
        || (candidateAcceleration < minimumAcceleration && integralStep < 0);
    if (!wouldWindUp) {
        controller.integral = candidateIntegral;
    }

    const rawAcceleration = baseAcceleration + controller.integral;
    const throttleStep = gains.maxThrottleRate * MAX_ACCELERATION * dt;
    const requestedThrust = rawAcceleration + damping;
    const thrust = gains.maxThrottleRate > 0
        ? clamp(requestedThrust, output.thrust - throttleStep, output.thrust + throttleStep)
        : requestedThrust;
    // Rate limiting cannot override the hard speed and acceleration bounds.
    const acceleration = clamp(thrust - damping, minimumAcceleration, maximumAcceleration);
    output.thrust = acceleration + damping;
    if (gains.i > 0) {
        // The clipped velocity can equal the target while the integral still pushes past the limit.
        const correction = (acceleration - rawAcceleration) * Math.min(1, ANTI_WINDUP_RATE * dt);
        controller.integral = clamp(controller.integral + correction, -MAX_ACCELERATION, MAX_ACCELERATION);
    }
    drone.vel.z = velocity + acceleration * dt;
    drone.pos.z += drone.vel.z * dt;
}
