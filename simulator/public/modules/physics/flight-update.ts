import { terrainHeightAt } from './ground.js';
import { getAutopilotRuntimeConfig, type AutopilotRuntimeConfig } from '../autopilot/params-runtime.js';
import { rcModeForSlot, rcSlotForChannel } from '../autopilot/rc-modes.js';
import { readActiveRcChannels } from '../autopilot/rc-input.js';
import { readOpticalFlow } from '../sensors/downward.js';
import { readRawBodyRates } from '../sensors/imu.js';
import { isRtlApproachingHome, recordManualRcControl } from '../autopilot/params-effects.js';
import { isAutopilotFailsafeActive, isDroneAirborneState } from '../autopilot/fsm-runtime.js';
import type { DroneState } from '../core/state.js';
import { emitMissionGamepadOverride } from '../core/mission-notices.js';
import { enterPreflight, enterTakeoffProcess } from '../autopilot/fsm.js';
import { matchesAuxRange, simSettings } from '../core/state.js';
import { droneModelProfile } from '../core/drone-models.js';
import { triggerLuaCallback } from '../lua/index.js';
import { shouldDispatchLuaEvent } from '../lua/mission-guard.js';
import { disarmAtCurrentPosition } from './events.js';
import {
    MANUAL_TAKEOFF_THROTTLE,
    NON_COLLIDABLE_TYPES,
    PHYSICS_FIXED_DT
} from './constants.js';
import { bodyPlanarToWorld, worldPlanarToBody } from './frames.js';
import { updateVerticalVelocity } from './vertical-controller.js';
import { teachingAltitudeAdjustment } from './teaching-altitude.js';
import { updateLandingContactSearch } from './landing-detection.js';
import { clamp } from '../shared/math.js';
import {
    PHYSICS_TUNING,
    applyDeadzone,
    approach,
    clampStick,
    normalizeThrottle,
    type ObstacleProvider
} from './helpers.js';

function isAutonomousMissionControlling(simState: DroneState) {
    return simState.running && (
        simState.fsmState === 'TAKEOFF_PROCESS'
        || simState.fsmState === 'FLYING_HOVER'
        || simState.fsmState === 'FLYING_MOVING'
        || simState.fsmState === 'LANDING_PROCESS'
    );
}

function updateFlightModeFromRc(simState: DroneState, id: string, isFlying: boolean, failsafeActive: boolean, channels: readonly number[] | undefined) {
    if (!channels) {
        simState.rcArmSwitch = null;
        return;
    }

    const virtual = channels !== simState.rcChannels;
    const source = virtual ? 'virtual' : 'physical';
    if (!failsafeActive) {
        const slot = rcSlotForChannel(channels[4], virtual);
        const mode = slot && rcModeForSlot(slot, id).mode;
        if (mode) simState.flightMode = mode;
    }

    const ch6 = channels[5];
    const armActive = virtual ? ch6 > 1750 : matchesAuxRange(ch6, simSettings.gamepadAuxRanges.arm);
    if (!armActive) simState.rcRearmBlocked = false;
    // An idle arm switch is not a repeated disarm command. Scripts may start
    // a mission using another RC channel (the official example uses CH8).
    // A deliberate armed -> disarmed switch transition still stops the motors.
    const previous = simState.rcArmSwitch;
    const switchedOff = previous?.source === source && previous.active;
    const disarmRequested = !armActive && (switchedOff
        || (!failsafeActive && !simState.running && simState.fsmState === 'PREFLIGHT'));
    if (previous?.source !== source || previous.active !== armActive) simState.rcArmSwitch = { source, active: armActive };
    if (armActive && !simState.rcRearmBlocked && simState.fsmState === 'IDLE' && simState.status !== 'DISARMED_FALL') {
        if (enterPreflight(simState)) {
            // Manual arming should stay latched while the arm switch remains active.
            simState.preflightDeadlineMs = null;
            if (shouldDispatchLuaEvent(simState, 11)) triggerLuaCallback(id, 11);
        }
    } else if (disarmRequested && (simState.fsmState === 'PREFLIGHT' || isFlying)) {
        disarmAtCurrentPosition(simState, id, 'DISARM в воздухе: двигатели отключены, начинается свободное падение.');
    }

    const throttle = channels[2];
    if (armActive && simState.fsmState === 'PREFLIGHT' && throttle >= MANUAL_TAKEOFF_THROTTLE) {
        enterTakeoffProcess(simState, true);
    }
}

function updateManualFlight(simState: DroneState, dt: number, getObstacles: ObstacleProvider, channels: readonly number[]) {
    const config = getAutopilotRuntimeConfig(simState.id);
    const rollInput = applyDeadzone(clampStick(channels[0]));
    const pitchInput = applyDeadzone(clampStick(channels[1]));
    const throttleInput = normalizeThrottle(channels[2]);
    const yawInput = applyDeadzone(clampStick(channels[3]));

    // Чувствительность по крену/тангажу задают масштабы режима (attScale - только
    // Stabilize, velScale - Althold/Loiter), поэтому сам стик здесь не масштабируется:
    // иначе attScale применялся бы дважды (к вводу и к максимальной скорости).
    const roll = rollInput;
    const pitch = pitchInput;
    const yaw = Math.max(-1, Math.min(1, yawInput * (config.manual.yawScale / 3)));
    // Режим 0 - стик без пружины, середина = удержание высоты: мёртвая зона у
    // середины, чтобы дрейф оси геймпада не уводил дрон вверх/вниз.
    const throttleCentered = config.manual.throttleMode === 0
        ? 0.5 + applyDeadzone((throttleInput - 0.5) * 2) / 2
        : Math.max(0, Math.min(1, (throttleInput - 0.5) * 2));
    const throttle = Math.max(0, Math.min(1, throttleCentered));

    let maxBodySpeed: number;
    let maxClimbRate: number;
    let bodyAccel = PHYSICS_TUNING.STABILIZE_BODY_ACCEL;
    let targetTiltLimit = PHYSICS_TUNING.STABILIZE_MAX_TILT;

    if (simState.flightMode === 'ALTHOLD') {
        maxBodySpeed = PHYSICS_TUNING.ALTHOLD_MAX_BODY_SPEED * config.manual.velScale;
        maxClimbRate = PHYSICS_TUNING.ALTHOLD_MAX_CLIMB_RATE * config.manual.vzScale;
        bodyAccel = PHYSICS_TUNING.ALTHOLD_BODY_ACCEL;
        targetTiltLimit = PHYSICS_TUNING.ALTHOLD_MAX_TILT;
    } else if (simState.flightMode === 'LOITER' || simState.flightMode === 'HEADLESS' || simState.flightMode === 'OPTICAL_FLOW') {
        maxBodySpeed = PHYSICS_TUNING.LOITER_MAX_BODY_SPEED * config.manual.velScale;
        maxClimbRate = PHYSICS_TUNING.LOITER_MAX_CLIMB_RATE * config.manual.vzScale;
        bodyAccel = PHYSICS_TUNING.LOITER_BODY_ACCEL;
        targetTiltLimit = PHYSICS_TUNING.LOITER_VISUAL_TILT_LIMIT;
    } else {
        maxBodySpeed = PHYSICS_TUNING.STABILIZE_MAX_BODY_SPEED * config.manual.attScale;
        maxClimbRate = PHYSICS_TUNING.STABILIZE_MAX_CLIMB_RATE * config.manual.vzScale;
    }

    // Паспортная скорость модели: масштаб к базовым скоростям и потолок (у Мини 2 — 15 км/ч).
    const manual = droneModelProfile(simState.model).manualFlight;
    maxBodySpeed *= manual.speedScale;
    if (manual.maxSpeed !== null) maxBodySpeed = Math.min(maxBodySpeed, manual.maxSpeed);

    const headless = simState.flightMode === 'HEADLESS';
    const currentBodyVelocity = worldPlanarToBody(simState.vel.x, simState.vel.y, headless ? 0 : simState.orientation.yaw);
    const targetBodyForwardSpeed = pitch * maxBodySpeed;
    const targetBodyRightSpeed = roll * maxBodySpeed;
    const optical = simState.flightMode === 'OPTICAL_FLOW' ? readOpticalFlow(simState) : null;
    const correctionLimit = bodyAccel * dt;
    let nextBodyForwardSpeed: number;
    let nextBodyRightSpeed: number;
    if (optical?.quality) {
        const rotation = readRawBodyRates(simState);
        const observedForward = (optical.flowX - rotation.x) * optical.range;
        const observedRight = (optical.flowY + rotation.y) * optical.range;
        nextBodyForwardSpeed = currentBodyVelocity.forward + clamp(targetBodyForwardSpeed - observedForward, -correctionLimit, correctionLimit);
        nextBodyRightSpeed = currentBodyVelocity.right + clamp(targetBodyRightSpeed - observedRight, -correctionLimit, correctionLimit);
    } else if (optical) {
        // With no usable optical reference the sticks still command motion, but neutral does not cancel drift.
        nextBodyForwardSpeed = clamp(currentBodyVelocity.forward + pitch * correctionLimit, -maxBodySpeed, maxBodySpeed);
        nextBodyRightSpeed = clamp(currentBodyVelocity.right + roll * correctionLimit, -maxBodySpeed, maxBodySpeed);
    } else {
        nextBodyForwardSpeed = approach(currentBodyVelocity.forward, targetBodyForwardSpeed, correctionLimit);
        nextBodyRightSpeed = approach(currentBodyVelocity.right, targetBodyRightSpeed, correctionLimit);
    }
    const targetVerticalSpeed = ((throttle - 0.5) * 2) * maxClimbRate;

    simState.orientation.yaw -= yaw * PHYSICS_TUNING.MAX_YAW_RATE * dt;

    simState.vel.z = approach(simState.vel.z, targetVerticalSpeed, PHYSICS_TUNING.MANUAL_VERTICAL_ACCEL * dt);
    if (simState.flightMode === 'LOITER' || headless) {
        let terrainAlt = 0;
        const obstacles = getObstacles();
        for (const obj of obstacles) {
            // Плита земли (и прочие плоские непроходимые слои) лежит в начале координат:
            // без этого у старта нельзя было опуститься ниже 0.5 м.
            if (obj.userData?.collidable === false || NON_COLLIDABLE_TYPES.has(String(obj.userData?.type || obj.name || ''))) continue;
            if (
                obj.position.z < simState.pos.z
                && Math.abs(obj.position.x - simState.pos.x) < 0.5
                && Math.abs(obj.position.y - simState.pos.y) < 0.5
            ) {
                terrainAlt = Math.max(terrainAlt, obj.position.z + 0.5);
            }
        }
        if (simState.pos.z <= terrainAlt && simState.vel.z < 0) {
            simState.vel.z = 0;
            simState.pos.z = terrainAlt;
        }
    }

    const targetWorldVelocity = bodyPlanarToWorld(
        nextBodyRightSpeed,
        nextBodyForwardSpeed,
        headless ? 0 : simState.orientation.yaw
    );

    simState.vel.x = targetWorldVelocity.x;
    simState.vel.y = targetWorldVelocity.y;
    simState.pos.x += simState.vel.x * dt;
    simState.pos.y += simState.vel.y * dt;
    simState.pos.z += simState.vel.z * dt;

    if (simState.flightMode === 'LOITER' || headless) {
        const bodyVelocity = worldPlanarToBody(simState.vel.x, simState.vel.y, simState.orientation.yaw);
        simState.orientation.pitch = Math.max(
            -PHYSICS_TUNING.LOITER_VISUAL_TILT_LIMIT,
            Math.min(PHYSICS_TUNING.LOITER_VISUAL_TILT_LIMIT, -bodyVelocity.forward * PHYSICS_TUNING.LOITER_VISUAL_TILT_GAIN)
        );
        simState.orientation.roll = Math.max(
            -PHYSICS_TUNING.LOITER_VISUAL_TILT_LIMIT,
            Math.min(PHYSICS_TUNING.LOITER_VISUAL_TILT_LIMIT, bodyVelocity.right * PHYSICS_TUNING.LOITER_VISUAL_TILT_GAIN)
        );
    } else {
        const tiltLimit = simState.flightMode === 'STABILIZE'
            ? targetTiltLimit * Math.min(1, config.manual.attScale * 2)
            : targetTiltLimit;
        const tiltGain = tiltLimit / Math.max(0.001, maxBodySpeed);
        // Положительный pitch поднимает нос: при полёте вперёд нос опускается.
        simState.orientation.pitch = Math.max(-tiltLimit, Math.min(tiltLimit, -nextBodyForwardSpeed * tiltGain));
        simState.orientation.roll = Math.max(-tiltLimit, Math.min(tiltLimit, nextBodyRightSpeed * tiltGain));
    }

    simState.target_pos = { ...simState.pos };
    simState.target_alt = simState.pos.z;
    simState.target_yaw = simState.orientation.yaw;
}

// A timed goto never asks for more than this; a `time` too short for it just
// arrives later.
const TIMED_GOTO_MAX_SPEED = 5;
// Room above the trajectory speed, so the drone can catch up the lag that
// Copter_pos_aMax gives it at the start.
const TIMED_GOTO_SPEED_HEADROOM = 1.25;
const TIMED_GOTO_REARM_TIME = 0.25;
const TIMED_GOTO_REARM_VELOCITY = 0.25;
const timedGoToRecovery = new WeakMap<NonNullable<DroneState['timedGoTo']>, {
    armed: boolean;
    trackingSince: number | null;
}>();

type TimedGoToStep = {
    setpoint: { x: number; y: number; z: number };
    velocity: { x: number; y: number; z: number };
    acceleration: { x: number; y: number; z: number };
    planarLimit: number;
    verticalLimit: number;
};

function timedProgress(elapsed: number, duration: number, ramp: number) {
    const cruise = duration - ramp;
    if (elapsed < ramp) {
        const speed = elapsed / ramp;
        return { position: 0.5 * speed * (elapsed / cruise), speed, accel: 1 / ramp };
    }
    const remaining = duration - elapsed;
    if (remaining <= 0) return { position: 1, speed: 0, accel: 0 };
    if (remaining < ramp) {
        const speed = remaining / ramp;
        return { position: 1 - 0.5 * speed * (remaining / cruise), speed, accel: -1 / ramp };
    }
    return { position: (elapsed - ramp / 2) / cruise, speed: 1, accel: 0 };
}

/**
 * ap.goToLocalPoint(x, y, z, time): the setpoint slides from the start to the
 * target over `time` seconds and the drone tracks it, with the slide's speed
 * as feed-forward, so it arrives at `time` whatever Copter_pos_vMax says.
 */
function resolveTimedGoTo(simState: DroneState, mission: AutopilotRuntimeConfig['mission']): TimedGoToStep | null {
    const { maxError, positionFeedForward, velocityFeedForward, accelerationFeedForward } = mission;
    const timed = simState.timedGoTo;
    if (!timed) return null;
    // A goto queued during takeoff starts once the takeoff completes.
    if (simState.fsmState === 'TAKEOFF_PROCESS' && simState.pendingLocalPoint) return null;
    const target = simState.target_pos;
    // Reached, or another command (a new goto, landing) took over.
    if (simState.fsmState !== 'FLYING_MOVING'
        || target.x !== timed.to.x || target.y !== timed.to.y || target.z !== timed.to.z) {
        simState.timedGoTo = null;
        return null;
    }
    if (!timed.from || timed.startTime === null) {
        timed.from = { ...simState.pos };
        timed.startTime = simState.current_time;
    }

    const from = timed.from;
    const delta = { x: target.x - from.x, y: target.y - from.y, z: target.z - from.z };
    const distance = Math.hypot(delta.x, delta.y, delta.z);
    if (distance === 0) {
        simState.timedGoTo = null;
        return null;
    }
    // A trajectory with motion needs at least one integration step.
    const requestedDuration = Math.max(PHYSICS_FIXED_DT, timed.duration);
    const ramp = Math.min(0.12, requestedDuration * 0.15);
    const minimumDuration = distance / TIMED_GOTO_MAX_SPEED + ramp;
    const duration = Math.max(requestedDuration, minimumDuration);
    const peak = {
        x: delta.x / (duration - ramp),
        y: delta.y / (duration - ramp),
        z: delta.z / (duration - ramp)
    };
    const recovery = timedGoToRecovery.get(timed);
    // Let normal acceleration limits slow the aircraft if a new segment needs less speed.
    const planarLimit = Math.max(
        Math.hypot(peak.x, peak.y) * TIMED_GOTO_SPEED_HEADROOM,
        recovery ? Math.hypot(simState.vel.x, simState.vel.y) : 0
    );
    const verticalLimit = Math.max(Math.abs(peak.z) * TIMED_GOTO_SPEED_HEADROOM, recovery ? Math.abs(simState.vel.z) : 0);

    const elapsed = simState.current_time - timed.startTime;
    if (elapsed >= duration) {
        // The slide is over: hold the target, still allowed the trajectory's speed to catch up.
        return { setpoint: timed.to, velocity: { x: 0, y: 0, z: 0 }, acceleration: { x: 0, y: 0, z: 0 }, planarLimit, verticalLimit };
    }
    const progress = timedProgress(elapsed, duration, ramp);
    const pointAt = (fraction: number) => ({
        x: from.x + delta.x * fraction,
        y: from.y + delta.y * fraction,
        z: from.z + delta.z * fraction
    });
    const setpoint = pointAt(progress.position);
    const velocity = {
        x: peak.x * progress.speed,
        y: peak.y * progress.speed,
        z: peak.z * progress.speed
    };
    if (maxError > 0) {
        const error = Math.hypot(simState.pos.x - setpoint.x, simState.pos.y - setpoint.y, simState.pos.z - setpoint.z);
        if (recovery && !recovery.armed) {
            // Re-arm only after the actual motion follows the segment again. A segment
            // already at the generator limit has no speed margin for another correction.
            const velocityError = Math.hypot(simState.vel.x - velocity.x, simState.vel.y - velocity.y, simState.vel.z - velocity.z);
            if (minimumDuration < timed.duration && error < maxError / 2 && velocityError < TIMED_GOTO_REARM_VELOCITY) {
                recovery.trackingSince ??= simState.current_time;
                if (simState.current_time - recovery.trackingSince >= TIMED_GOTO_REARM_TIME) recovery.armed = true;
            } else {
                recovery.trackingSince = null;
            }
        } else if (error > maxError) {
            // Keep the destination and preserve the deadline when the remaining distance permits it.
            timedGoToRecovery.set(timed, { armed: false, trackingSince: null });
            timed.duration = duration - elapsed;
            timed.from = { ...simState.pos };
            timed.startTime = simState.current_time;
            return resolveTimedGoTo(simState, mission);
        }
    }

    // Position preview, planned velocity and planned acceleration feed distinct stages.
    const preview = timedProgress(elapsed + 0.12, duration, ramp).position - progress.position;
    const plannedAccel = progress.accel * accelerationFeedForward;
    return {
        setpoint: pointAt(clamp(progress.position + (positionFeedForward - 1) * preview, 0, 1)),
        velocity: {
            x: velocity.x * (1 + velocityFeedForward),
            y: velocity.y * (1 + velocityFeedForward),
            z: velocity.z * (1 + velocityFeedForward)
        },
        acceleration: { x: peak.x * plannedAccel, y: peak.y * plannedAccel, z: peak.z * plannedAccel },
        planarLimit,
        verticalLimit
    };
}

// Доля aMax, которую позиционный контур закладывает на торможение (остальное - запас на отставание по скорости).
const BRAKING_ACCEL_SHARE = 0.5;
const GRAVITY_MPS2 = 9.81;
const ALTITUDE_POSITION_GAIN = 3.66;
const filteredYawRates = new WeakMap<DroneState, number>();

function accelerationFromAngle(degrees: number) {
    return GRAVITY_MPS2 * Math.tan(degrees * Math.PI / 180);
}

function approachAutoTilt(angle: number, target: number, tuning: AutopilotRuntimeConfig['tuning'], dt: number) {
    const response = PHYSICS_TUNING.AUTO_TILT_RESPONSE * tuning.xyRateBandwidth / 20;
    const step = (target - angle) * Math.min(1, response * dt);
    const unconstrainedStep = tuning.xyRateLimit * dt;
    const excess = Math.max(0, Math.abs(step) - unconstrainedStep);
    return angle + step - Math.sign(step) * excess * tuning.xyRateLimitGain / (1 + tuning.xyRateLimitGain);
}

function updateAutoFlight(simState: DroneState, dt: number) {
    const config = getAutopilotRuntimeConfig(simState.id);
    const kp = Math.max(1.2, Math.min(6.5, 2.4 + config.tuning.xyRateKp * 18));
    const kd = Math.max(0.8, Math.min(5.5, 1.1 + config.tuning.xyRateKi * 0.07));
    const kpYaw = Math.max(2.5, Math.min(7.5, 2.5 + config.manual.yawScale * 0.7));
    const tiltLimit = config.mission.maxAttitude;
    // At level altitude the horizontal thrust is the vertical thrust times tan(tilt).
    const planarAccelLimit = Math.min(config.mission.aMax, GRAVITY_MPS2 * Math.tan(tiltLimit));
    let upwardVelocityLimit = config.mission.vUp;
    let downwardVelocityLimit = config.mission.vDown;
    let verticalPhase: NonNullable<DroneState['verticalController']>['phase'] = simState.fsmState;

    if (simState.fsmState === 'TAKEOFF_PROCESS') {
        upwardVelocityLimit = config.mission.vTakeoff;
    }

    if (simState.fsmState === 'LANDING_PROCESS') {
        const heightAboveTerrain = simState.pos.z - terrainHeightAt(simState.pos.x, simState.pos.y);
        downwardVelocityLimit = config.mission.vLanding;
        if (heightAboveTerrain > config.mission.landingAlt) {
            downwardVelocityLimit += config.mission.vDesc;
            verticalPhase = 'LANDING_APPROACH';
        }
        downwardVelocityLimit *= updateLandingContactSearch(simState, config.landing, dt);
    }

    // set_manual_speed: follow the commanded velocity while it's fresh; once
    // commands stop, hold the position reached.
    const manual = simState.manualVelocity;
    const manualActive = !!manual && performance.now() < manual.expiresAt;
    if (manual && !manualActive) {
        simState.manualVelocity = null;
        simState.target_pos = { ...simState.pos };
        if (manual.yawRate) simState.target_yaw = simState.orientation.yaw;
    }

    const timed = manualActive ? null : resolveTimedGoTo(simState, config.mission);
    const setpoint = timed?.setpoint ?? simState.target_pos;
    const feedForward = timed?.velocity ?? { x: 0, y: 0, z: 0 };
    const teaching = !manualActive && !isAutopilotFailsafeActive(simState)
        && (simState.fsmState === 'TAKEOFF_PROCESS' || simState.fsmState === 'FLYING_MOVING' || simState.fsmState === 'FLYING_HOVER')
        ? teachingAltitudeAdjustment(simState, dt) : undefined;
    const planarVelocityLimit = Math.max(config.mission.vMax, timed?.planarLimit ?? 0) * (teaching?.planarScale ?? 1);
    if (timed) {
        upwardVelocityLimit = Math.max(upwardVelocityLimit, timed.verticalLimit);
        downwardVelocityLimit = Math.max(downwardVelocityLimit, timed.verticalLimit);
    }

    const errZ = Math.min(setpoint.z, teaching?.maxZ ?? Infinity) - simState.pos.z;
    const verticalFeedForward = teaching ? 0 : feedForward.z;
    let desiredVz = verticalFeedForward + errZ * ALTITUDE_POSITION_GAIN;
    if (simState.fsmState === 'LANDING_PROCESS') desiredVz = -downwardVelocityLimit;
    else if (config.failsafe.rtlAltMode === 0 && config.failsafe.descentThreshold > 0 && isRtlApproachingHome(simState)) {
        // The stopping speed proportional to sqrt(distance) yields a gradual deceleration to the return altitude.
        const ratio = Math.sqrt(Math.min(1, Math.abs(errZ) / config.failsafe.descentThreshold));
        desiredVz = clamp(desiredVz, -downwardVelocityLimit * ratio, upwardVelocityLimit * ratio);
    }
    if (manualActive) {
        desiredVz = manual.z;
        verticalPhase = 'VELOCITY_COMMAND';
    } else if (timed) {
        verticalPhase = 'TIMED_WAYPOINT';
    }
    updateVerticalVelocity(simState, config.altitude, {
        phase: verticalPhase,
        requestedVelocity: desiredVz,
        feedForwardVelocity: verticalFeedForward,
        feedForwardAcceleration: teaching ? 0 : timed?.acceleration.z ?? 0,
        gyroRate: config.imu.gyroRate,
        throttleLimit: config.throttleLimit,
        downLimit: downwardVelocityLimit,
        upLimit: upwardVelocityLimit
    }, dt);

    // SDK speed commands specify a physical rate and bypass the heading regulator.
    if (manualActive && manual.yawRate) {
        simState.target_yaw = simState.orientation.yaw + manual.yawRate / kpYaw;
        simState.orientation.yaw += manual.yawRate * dt;
        filteredYawRates.delete(simState);
    } else {
        let errYaw = simState.target_yaw - simState.orientation.yaw;
        while (errYaw > Math.PI) errYaw -= 2 * Math.PI;
        while (errYaw < -Math.PI) errYaw += 2 * Math.PI;
        const desiredRate = errYaw * kpYaw * config.tuning.yawHeadingGain / 3;
        const previousRate = filteredYawRates.get(simState) ?? 0;
        const weight = 1 - Math.exp(-config.tuning.yawBandwidth * dt);
        const filteredRate = config.tuning.yawBandwidth > 0 ? previousRate + (desiredRate - previousRate) * weight : 0;
        const increment = filteredRate * config.tuning.yawOutputGain / 6 * dt;
        const arrives = Math.sign(increment) === Math.sign(errYaw) && Math.abs(increment) >= Math.abs(errYaw);
        simState.orientation.yaw += arrives ? errYaw : increment;
        filteredYawRates.set(simState, arrives ? 0 : filteredRate);
    }
    const yaw = simState.orientation.yaw;

    // Apply navigation attitude limits to AUTO thrust in body axes.
    const rightAccelLimit = accelerationFromAngle(config.mission.navMaxRoll);
    const backwardAccelLimit = accelerationFromAngle(config.mission.navMaxPitch);
    const forwardAccelLimit = accelerationFromAngle(-config.mission.navMinPitch);
    const errX = setpoint.x - simState.pos.x;
    const errY = setpoint.y - simState.pos.y;
    const distance = Math.hypot(errX, errY);
    let positionGain = kp * config.mission.positionK;
    if (distance > 0) {
        const brakeDirection = worldPlanarToBody(-errX / distance, -errY / distance, yaw);
        const pitchLimit = brakeDirection.forward >= 0 ? forwardAccelLimit : backwardAccelLimit;
        // Braking must fit the body axes in the direction opposite to travel.
        const availableAccel = Math.min(
            planarAccelLimit,
            Math.abs(brakeDirection.right) > 1e-12 ? rightAccelLimit / Math.abs(brakeDirection.right) : Infinity,
            Math.abs(brakeDirection.forward) > 1e-12 ? pitchLimit / Math.abs(brakeDirection.forward) : Infinity
        );
        const stopSpeed = Math.sqrt(2 * BRAKING_ACCEL_SHARE * availableAccel * distance);
        positionGain = Math.min(positionGain, stopSpeed / distance);
    }
    let desiredVx = manualActive ? manual.x : feedForward.x + errX * positionGain;
    let desiredVy = manualActive ? manual.y : feedForward.y + errY * positionGain;
    const desiredSpeed = Math.hypot(desiredVx, desiredVy);
    if (desiredSpeed > planarVelocityLimit) {
        const scale = planarVelocityLimit / desiredSpeed;
        desiredVx *= scale;
        desiredVy *= scale;
    }
    let ax = (desiredVx - simState.vel.x) * kd + (timed?.acceleration.x ?? 0);
    let ay = (desiredVy - simState.vel.y) * kd + (timed?.acceleration.y ?? 0);
    const accelMagnitude = Math.hypot(ax, ay);
    if (accelMagnitude > planarAccelLimit) {
        const scale = planarAccelLimit / accelMagnitude;
        ax *= scale;
        ay *= scale;
    }

    const bodyAccel = worldPlanarToBody(ax, ay, yaw);
    bodyAccel.right = clamp(bodyAccel.right, -rightAccelLimit, rightAccelLimit);
    bodyAccel.forward = clamp(bodyAccel.forward, -backwardAccelLimit, forwardAccelLimit);
    const worldAccel = bodyPlanarToWorld(bodyAccel.right, bodyAccel.forward, yaw);
    simState.vel.x += worldAccel.x * dt;
    simState.vel.y += worldAccel.y * dt;
    const planarSpeed = Math.hypot(simState.vel.x, simState.vel.y);
    if (planarSpeed > planarVelocityLimit && planarSpeed > 0) {
        const speedScale = planarVelocityLimit / planarSpeed;
        simState.vel.x *= speedScale;
        simState.vel.y *= speedScale;
    }
    simState.pos.x += simState.vel.x * dt;
    simState.pos.y += simState.vel.y * dt;

    const limitedAccelMagnitude = Math.hypot(bodyAccel.right, bodyAccel.forward);
    const tiltPerAccel = limitedAccelMagnitude > 0
        ? Math.atan2(limitedAccelMagnitude, GRAVITY_MPS2) / limitedAccelMagnitude
        : 0;
    const targetPitch = -bodyAccel.forward * tiltPerAccel;
    const targetRoll = bodyAccel.right * tiltPerAccel;

    simState.orientation.pitch = approachAutoTilt(simState.orientation.pitch, targetPitch, config.tuning, dt);
    simState.orientation.roll = approachAutoTilt(simState.orientation.roll, targetRoll, config.tuning, dt);
}

export function updateActiveFlight(
    simState: DroneState,
    id: string,
    dt: number,
    isFlying: boolean,
    getObstacles: ObstacleProvider
) {
    const failsafeActive = isAutopilotFailsafeActive(simState);
    const channels = readActiveRcChannels(simState);
    updateFlightModeFromRc(simState, id, isFlying, failsafeActive, channels);

    if (!isFlying || !isDroneAirborneState(simState)) {
        simState.verticalController = undefined;
        filteredYawRates.delete(simState);
        return;
    }

    if (failsafeActive) {
        simState.flightMode = 'AUTO';
        updateAutoFlight(simState, dt);
        return;
    }

    const autonomousMissionControlling = isAutonomousMissionControlling(simState);
    if (!autonomousMissionControlling) {
        simState.missionRcOverrideNoticeShown = false;
    }

    if (autonomousMissionControlling) {
        if (channels && simState.flightMode !== 'AUTO' && !simState.missionRcOverrideNoticeShown) {
            simState.missionRcOverrideNoticeShown = true;
            emitMissionGamepadOverride();
        }
        simState.flightMode = 'AUTO';
    }

    if (!autonomousMissionControlling && channels && simState.flightMode !== 'AUTO') {
        simState.verticalController = undefined;
        filteredYawRates.delete(simState);
        updateManualFlight(simState, dt, getObstacles, channels);
        recordManualRcControl(simState);
        return;
    }

    updateAutoFlight(simState, dt);
}
