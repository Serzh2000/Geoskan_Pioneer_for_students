import type {
    CommandSource,
    DroneState,
    Vector3
} from '../core/state.js';
import { readActiveRcChannels } from './rc-input.js';
import { emitEarlyRoute, emitGenericNotice } from '../core/mission-notices.js';
import { log } from '../shared/logging/logger.js';
import { recordLearningEvent } from '../core/learning-journal.js';
import { canPassMotorCheck, startMotorSpinup } from '../physics/motors.js';
import { outsideFlightArea } from './flight-area.js';
import { reportLongWaypoint } from './waypoint-duration.js';
import { readAttitude } from '../sensors/attitude.js';
import { beginTeachingAltitudeFlight, noteTeachingAltitudeWaypoint, teachingAltitudeBlocksArrival } from '../physics/teaching-altitude.js';
import { enableTeachingGnss, markAltitudeObservation } from '../sensors/teaching-navigation.js';
import {
    clearDroneAutopilotContext,
    flightCeiling,
    getAutopilotRuntimeConfig,
    rememberAutopilotLiftoff,
    rememberAutopilotHomePosition
} from './params-runtime.js';
import {
    MOVEMENT_REACHED_EPSILON,
    PREFLIGHT_TIMEOUT_MS
} from './fsm-internals.js';
import {
    getCommandSource,
    getCurrentTickMs,
    isAutopilotFailsafeActive,
    recordTickCommand,
    rejectCommandByFsm,
    setDroneFsmState,
    throwFsmTransitionError
} from './fsm-runtime.js';
export {
    beginEventCallbackPhase,
    getCommandSource,
    getCurrentTickMs,
    isDroneAirborneState,
    isDroneMovingState,
    queueMceCommand,
    recordTickCommand,
    setDroneFsmState,
    shouldSpinRotors,
    withCommandSource
} from './fsm-runtime.js';

// Timer callbacks and Python scripts issue goToLocalPoint asynchronously and can't
// resequence around a still-running takeoff, so they get the target queued instead
// of rejected; direct Lua calls are expected to wait for callback(event) instead.
function canDeferGoToLocalPointDuringTakeoff(commandSource: CommandSource): boolean {
    return commandSource === 'timer' || commandSource === 'python';
}

const altitudeFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4 });

function reportWaypointLimit(drone: DroneState, target: Vector3, ceiling: number, title: string) {
    const { maxAltitude, flightRadius } = getAutopilotRuntimeConfig(drone.id).mission;
    const message = target.z > ceiling
        ? `Цель z = ${altitudeFormat.format(target.z)} м выше допустимой координаты z = ${altitudeFormat.format(ceiling)} м. `
            + `Параметр Flight_com_maxAltitude задаёт потолок ${altitudeFormat.format(maxAltitude)} м над местом взлёта. Выберите точку ниже или измените потолок в параметрах автопилота.`
        : `Точка (${altitudeFormat.format(target.x)}, ${altitudeFormat.format(target.y)}) за пределами области полёта. Flight_com_flyAreaSize задаёт радиус ${altitudeFormat.format(flightRadius)} м от точки старта.`;
    log(`[AP] ${drone.id}: ${title}. ${message}`, 'warn');
    emitGenericNotice(title, message, 'warn');
}

/** Revalidate an accepted waypoint after a profile edit, before physics can report arrival. */
export function enforceWaypointLimits(drone: DroneState, ceiling: number) {
    const pending = drone.pendingLocalPointTarget;
    const movingToPoint = drone.fsmState === 'FLYING_MOVING' && !drone.manualVelocity && !isAutopilotFailsafeActive(drone);
    const waypoint = pending ?? (movingToPoint ? drone.target_pos : null);
    if (waypoint && (waypoint.z > ceiling || outsideFlightArea(drone, waypoint))) {
        reportWaypointLimit(drone, waypoint, ceiling, 'Маршрутная точка отменена');
        drone.timedGoTo = null;
        drone.pendingLocalPoint = false;
        drone.pendingLocalPointSource = null;
        drone.pendingLocalPointTarget = null;
        drone.pointReachedFlag = false;
        const holdZ = pending ? drone.target_pos.z : drone.pos.z;
        drone.target_pos = { x: drone.pos.x, y: drone.pos.y, z: Math.min(holdZ, ceiling) };
        drone.target_alt = drone.target_pos.z;
        if (movingToPoint) setDroneFsmState(drone, 'FLYING_HOVER');
    } else if (drone.target_pos.z > ceiling) {
        drone.target_pos.z = ceiling;
        drone.target_alt = ceiling;
    }
}

export function applyGoToLocalPointRequest(
    drone: DroneState,
    target: Vector3,
    options?: { yaw?: number | null; duration?: number; teachingGnss?: boolean }
) {
    if (isAutopilotFailsafeActive(drone)) return false;
    const ceiling = flightCeiling(drone);
    if (target.z > ceiling || outsideFlightArea(drone, target)) {
        reportWaypointLimit(drone, target, ceiling, 'Маршрутная точка отклонена');
        return false;
    }
    recordTickCommand(drone, 'goToLocalPoint');
    const commandSource = getCommandSource(drone);
    const canQueueDuringTakeoff = canDeferGoToLocalPointDuringTakeoff(commandSource);

    const queued = drone.fsmState === 'TAKEOFF_PROCESS' && canQueueDuringTakeoff;
    if (!queued && (drone.fsmState === 'PREFLIGHT' || drone.fsmState === 'TAKEOFF_PROCESS' || drone.fsmState === 'LANDING_PROCESS')) {
        if (commandSource === 'timer') {
            emitEarlyRoute();
            log('WARNING: Delayed command was rejected because FSM state has already changed.', 'warn');
            return false;
        }
        throwFsmTransitionError(drone, 'GO_TO_LOCAL_POINT');
    }

    if (!queued && drone.fsmState !== 'FLYING_HOVER' && drone.fsmState !== 'FLYING_MOVING') {
        return rejectCommandByFsm(
            drone,
            'GO_TO_LOCAL_POINT',
            'CRITICAL WARNING: goToLocalPoint is rejected on the ground. Move the drone to the airborne state first.'
        );
    }

    const duration = options?.duration && Number.isFinite(options.duration) && options.duration > 0 ? options.duration : undefined;
    drone.timedGoTo = duration ? { to: { ...target }, duration, from: null, startTime: null } : null;
    if (typeof options?.yaw === 'number') drone.target_yaw = options.yaw;
    drone.pointReachedFlag = false;
    drone.lastAcceptedGoToTickMs = getCurrentTickMs(drone);
    if (options?.teachingGnss) {
        enableTeachingGnss(drone);
        markAltitudeObservation(drone, 'gnss');
    }
    noteTeachingAltitudeWaypoint(drone, target);
    reportLongWaypoint(drone, target, duration);

    if (queued) {
        drone.target_pos = {
            x: target.x,
            y: target.y,
            z: drone.target_pos.z
        };
        drone.pendingLocalPoint = true;
        drone.pendingLocalPointSource = commandSource;
        drone.pendingLocalPointTarget = { ...target };
        return true;
    }

    // A point command takes over from velocity control. Otherwise its watchdog
    // can replace this new target with the current position on the next tick.
    drone.manualVelocity = null;
    drone.target_pos = target;
    drone.pendingLocalPoint = false;
    drone.pendingLocalPointSource = null;
    drone.pendingLocalPointTarget = null;
    setDroneFsmState(drone, 'FLYING_MOVING');
    return true;
}

export function enterPreflight(drone: DroneState) {
    const needsRadio = getAutopilotRuntimeConfig(drone.id).failsafe.flyWithoutRc === 0 && !readActiveRcChannels(drone);
    recordLearningEvent(drone.id, { kind: 'arm', time: drone.current_time, state: drone.fsmState,
        accepted: drone.fsmState === 'IDLE' && !needsRadio });
    if (drone.fsmState !== 'IDLE') {
        if (getCommandSource(drone) === 'timer') {
            log('WARNING: Delayed command was rejected because FSM state has already changed.', 'warn');
            return false;
        }
        throwFsmTransitionError(drone, 'MCE_PREFLIGHT');
    }

    if (needsRadio) {
        return rejectCommandByFsm(
            drone,
            'MCE_PREFLIGHT',
            'WARNING: PREFLIGHT command is blocked because Copter_flyWithoutRc requires an active RC link. Подключите пульт или установите Copter_flyWithoutRc=1 для автономного запуска.'
        );
    }

    drone.pendingLocalPoint = false;
    drone.pendingLocalPointSource = null;
    drone.pendingLocalPointTarget = null;
    drone.preflightDeadlineMs = getCurrentTickMs(drone) + PREFLIGHT_TIMEOUT_MS;
    drone.rcRearmBlocked = false;
    drone.liftoffZ = null;
    clearDroneAutopilotContext(drone.id);
    beginTeachingAltitudeFlight(drone);
    rememberAutopilotHomePosition(drone);
    startMotorSpinup(drone);
    setDroneFsmState(drone, 'PREFLIGHT');
    return true;
}

export function enterTakeoffProcess(drone: DroneState, manual = false) {
    if (drone.fsmState !== 'PREFLIGHT') {
        if (getCommandSource(drone) === 'timer') {
            log('WARNING: Delayed command was rejected because FSM state has already changed.', 'warn');
            return false;
        }
        if (drone.fsmState !== 'IDLE') {
            throwFsmTransitionError(drone, 'MCE_TAKEOFF');
        }
        return rejectCommandByFsm(
            drone,
            'MCE_TAKEOFF',
            'WARNING: TAKEOFF command is ignored because the drone is not in PREFLIGHT.'
        );
    }

    const config = getAutopilotRuntimeConfig(drone.id);
    const attitude = readAttitude(drone);
    const tiltDeg = Math.max(Math.abs(attitude.roll), Math.abs(attitude.pitch)) * 180 / Math.PI;
    if (!manual && tiltDeg > config.motors.maxTakeoffAng) {
        return rejectCommandByFsm(drone, 'MCE_TAKEOFF', 'WARNING: TAKEOFF exceeds Copter_maxTakeoffAng.');
    }
    if (!canPassMotorCheck(drone, config.motors)) {
        return rejectCommandByFsm(
            drone,
            'MCE_TAKEOFF',
            'WARNING: TAKEOFF command is blocked because motor speeds cannot meet the preflight limits.'
        );
    }

    drone.preflightDeadlineMs = null;
    drone.target_pos.x = drone.pos.x;
    drone.target_pos.y = drone.pos.y;
    // Высота взлёта - над точкой старта, как у настоящего Пионера: с холма или крыши
    // дрон поднимается на ту же высоту над опорой, что и с земли (на ровной земле z = 0 - как раньше).
    rememberAutopilotLiftoff(drone);
    drone.target_pos.z = Math.min(flightCeiling(drone), drone.pos.z + config.mission.takeoffAlt);
    drone.target_alt = drone.target_pos.z;
    drone.pointReachedFlag = false;
    drone.pendingLocalPoint = false;
    drone.pendingLocalPointSource = null;
    drone.pendingLocalPointTarget = null;
    setDroneFsmState(drone, 'TAKEOFF_PROCESS');
    if (!manual) noteTeachingAltitudeWaypoint(drone, drone.target_pos, true);
    return true;
}

export function enterLandingProcess(drone: DroneState, options?: { failsafe?: boolean }) {
    // pioneer_sdk.land() не ждёт конца взлёта (официальные примеры шлют
    // команды подряд), и настоящий автопилот в этом случае просто садится.
    // Lua ждёт TAKEOFF_COMPLETE из callback и сюда во время взлёта не попадает.
    const landsDuringTakeoff = drone.fsmState === 'TAKEOFF_PROCESS'
        && (options?.failsafe || getCommandSource(drone) === 'python');
    if (drone.fsmState !== 'FLYING_HOVER' && drone.fsmState !== 'FLYING_MOVING' && !landsDuringTakeoff) {
        if (getCommandSource(drone) === 'timer') {
            log('WARNING: Delayed command was rejected because FSM state has already changed.', 'warn');
            return false;
        }
        if (drone.fsmState === 'TAKEOFF_PROCESS' || drone.fsmState === 'LANDING_PROCESS') {
            throwFsmTransitionError(drone, 'MCE_LANDING');
        }
        return rejectCommandByFsm(
            drone,
            'MCE_LANDING',
            'WARNING: LANDING command is ignored because the drone is not airborne.'
        );
    }

    if (drone.fsmState === 'FLYING_MOVING' || drone.lastAcceptedGoToTickMs === getCurrentTickMs(drone)) {
        log('WARNING: LANDING overrides the active goToLocalPoint movement.', 'warn');
    }

    drone.manualVelocity = null;
    drone.timedGoTo = null;
    drone.target_pos = { x: drone.pos.x, y: drone.pos.y, z: 0 };
    drone.target_alt = 0;
    drone.pendingLocalPoint = false;
    drone.pendingLocalPointSource = null;
    drone.pendingLocalPointTarget = null;
    drone.pointReachedFlag = false;
    setDroneFsmState(drone, 'LANDING_PROCESS');
    return true;
}

export function handlePreflightTimeout(drone: DroneState) {
    if (drone.fsmState !== 'PREFLIGHT' || drone.preflightDeadlineMs === null) return false;
    if (getCurrentTickMs(drone) < drone.preflightDeadlineMs) return false;

    drone.preflightDeadlineMs = null;
    drone.pendingLocalPoint = false;
    drone.pendingLocalPointSource = null;
    drone.pendingLocalPointTarget = null;
    setDroneFsmState(drone, 'IDLE');
    log('WARNING: Preflight timeout expired. The drone is returned to IDLE.', 'warn');
    return true;
}

export function completeTakeoff(drone: DroneState) {
    if (drone.fsmState !== 'TAKEOFF_PROCESS') return false;
    const pendingTarget = drone.pendingLocalPointTarget;
    drone.pendingLocalPoint = false;
    drone.pendingLocalPointSource = null;
    drone.pendingLocalPointTarget = null;

    if (pendingTarget) {
        drone.target_pos = { ...pendingTarget };
        if (isMovementReached(drone)) {
            drone.pointReachedFlag = true;
            setDroneFsmState(drone, 'FLYING_HOVER');
        } else {
            setDroneFsmState(drone, 'FLYING_MOVING');
        }
        return true;
    }

    setDroneFsmState(drone, 'FLYING_HOVER');
    return true;
}

export function completePointReached(drone: DroneState) {
    if (drone.fsmState !== 'FLYING_MOVING') return false;
    drone.pointReachedFlag = true;
    setDroneFsmState(drone, 'FLYING_HOVER');
    return true;
}

const landingCompletions = new WeakMap<DroneState, number>();
let nextLandingCompletion = 0;

export function landingCompletionId(drone: DroneState): number {
    return landingCompletions.get(drone) ?? 0;
}

export function completeLanding(drone: DroneState) {
    if (isAutopilotFailsafeActive(drone)) drone.rcRearmBlocked = true;
    drone.preflightDeadlineMs = null;
    drone.pendingLocalPoint = false;
    drone.pendingLocalPointSource = null;
    drone.pendingLocalPointTarget = null;
    setDroneFsmState(drone, 'IDLE');
    landingCompletions.set(drone, ++nextLandingCompletion);
}

export function isMovementReached(drone: DroneState) {
    return Math.sqrt(
        (drone.target_pos.x - drone.pos.x) ** 2
        + (drone.target_pos.y - drone.pos.y) ** 2
        + (drone.target_pos.z - drone.pos.z) ** 2
    ) < MOVEMENT_REACHED_EPSILON && !teachingAltitudeBlocksArrival(drone);
}

export function isPointReached(drone: DroneState): boolean {
    if (isAutopilotFailsafeActive(drone)) return false;
    if (drone.fsmState === 'FLYING_HOVER' && drone.pointReachedFlag) {
        return true;
    }
    if (drone.fsmState === 'FLYING_MOVING' && drone.target_pos.z <= flightCeiling(drone) && !outsideFlightArea(drone, drone.target_pos) && isMovementReached(drone)) {
        return true;
    }
    return false;
}
