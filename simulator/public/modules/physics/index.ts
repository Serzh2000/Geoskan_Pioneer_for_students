/**
 * Модуль физического движка симулятора.
 * Отвечает за расчет кинематики полета каждого дрона:
 * применение управляющих воздействий (от автопилота или скрипта),
 * расчет скоростей, координат, ориентации (кватернионов),
 * а также обработку столкновений с объектами сцены (препятствиями).
 */
import { drones, isSceneEditDragActive } from '../core/state.js';
import { releasePanelProfileAtRest } from '../core/script-runs.js';
import { flightCeiling, getAutopilotRuntimeConfig } from '../autopilot/params-runtime.js';
import { updateAutopilotParameterEffects } from '../autopilot/params-effects.js';
import { isAutopilotFailsafeActive } from '../autopilot/fsm-runtime.js';
import { enforceWaypointLimits, handlePreflightTimeout } from '../autopilot/fsm.js';
import { limitHorizontalTravel } from '../autopilot/flight-area.js';
import { readAttitude } from '../sensors/attitude.js';
import { MCECommands } from '../autopilot/mce-events.js';
import { updateTimers } from '../lua/index.js';
import { processLuaBoardBoots } from '../lua/board-boot.js';
import { getObstacles } from '../drone/index.js';
import { beginDisarmedFall, checkPhysicsEvents } from './events.js';
import { checkMotorStall } from './motors.js';
import { updateBatteryState } from './battery.js';
import { advanceSimClock } from './sim-clock.js';
import { updateSimulatedImu } from '../sensors/imu.js';
import { updateBarometer } from '../sensors/barometer.js';
import { updateCompass } from '../sensors/compass.js';
import { updateOpticalFlow } from '../sensors/downward.js';
import { updateTeachingGnss } from '../sensors/teaching-navigation.js';
import { updateDetachedCargoPhysics, updateMagnetGripper } from './magnet-gripper.js';
import { processCommandQueue } from './commands.js';
import { updateActiveFlight } from './flight-update.js';
import { isDroneFlying } from './helpers.js';
import {
    resolveGroundContact,
    updateCrashedState,
    updateDisarmedFallState,
    updateGroundedState
} from './state-transitions.js';
import { updateTracePath } from './tracing.js';
import { updateVehicles } from '../vehicles/engine.js';
import { updateWorld } from '../world/runtime.js';

export function updatePhysics(dt: number) {
    // The user is manually repositioning an object with the scene-editor gizmo -
    // hold the whole simulation still so ground contact / autopilot tracking
    // doesn't fight the drag, and so the tracer doesn't log it as a flight.
    if (isSceneEditDragActive) return;

    advanceSimClock(dt);

    processLuaBoardBoots();
    updateTimers();
    // Before the drones, so collisions and sensors see this frame's vehicle positions.
    updateVehicles(dt);
    updateWorld(dt);
    updateDetachedCargoPhysics(dt, getObstacles);

    for (const id in drones) {
        const simState = drones[id];
        releasePanelProfileAtRest(simState);
        const prevPos = { ...simState.pos };
        const prevVelocity = { ...simState.vel };
        const prevOrientation = { ...simState.orientation };
        handlePreflightTimeout(simState);
        if (simState.command_queue.length > 0 && isAutopilotFailsafeActive(simState)) {
            // Explicit disarm remains available while the failsafe owns the flight path.
            simState.command_queue = simState.command_queue.filter(command => command.commandId === MCECommands.ENGINES_DISARM);
        }
        processCommandQueue(simState, id);

        if (simState.running) {
            simState.current_time += dt;
        }

        updateAutopilotParameterEffects(simState);
        if (isDroneFlying(simState)) {
            const config = getAutopilotRuntimeConfig(simState.id);
            const { pitch, roll } = readAttitude(simState);
            // The body up vector's vertical component for the simulator's ZYX orientation.
            const tiltCosine = Math.cos(roll) * Math.cos(pitch);
            if (tiltCosine < config.safety.overturnThr) {
                simState.rcRearmBlocked = true;
                beginDisarmedFall(simState, id, 'Copter_overturnThr: превышен допустимый наклон коптера.');
            } else {
                const limit = config.motors.stallRpm;
                const peak = config.motors.useStallGuard ? checkMotorStall(simState, limit) : null;
                if (peak !== null) {
                    simState.rcRearmBlocked = true;
                    beginDisarmedFall(simState, id, `Copter_stallRpm: ${peak.toFixed(0)} об/мин превышает порог ${limit} об/мин.`);
                }
            }
        }
        const ceiling = flightCeiling(simState);
        const wasFlying = isDroneFlying(simState);
        if (wasFlying) enforceWaypointLimits(simState, ceiling);
        updateActiveFlight(simState, id, dt, wasFlying, getObstacles);
        // RC takeoff can change the FSM here, but movement begins on the next step.
        // Ground contact must not complete or cancel takeoff before any motion.
        const isFlying = wasFlying && isDroneFlying(simState);
        if (isFlying) limitHorizontalTravel(simState, prevPos);
        // Includes RC throttle and a velocity command. Lowering a ceiling in flight must not teleport the drone.
        if (isFlying && simState.pos.z >= ceiling && simState.vel.z > 0) {
            simState.pos.z = Math.min(simState.pos.z, Math.max(prevPos.z, ceiling));
            simState.vel.z = 0;
            simState.target_pos.z = Math.min(simState.target_pos.z, ceiling);
            simState.target_alt = Math.min(simState.target_alt, ceiling);
        }
        updateMagnetGripper(simState, getObstacles);
        updateTracePath(id, simState, dt, isFlying);

        const landingSupport = isFlying ? resolveGroundContact(simState, id, prevPos) : undefined;
        if (!isFlying) {
            if (simState.status === 'DISARMED_FALL') updateDisarmedFallState(simState, id, dt, prevPos);
            else if (simState.status === 'CRASHED') updateCrashedState(simState, dt);
            else updateGroundedState(simState, dt);
        }

        updateBarometer(simState);
        updateCompass(simState);
        if (simState.status !== 'CRASHED') {
            checkPhysicsEvents(simState, prevPos, landingSupport);
        }

        updateSimulatedImu(simState, prevVelocity, prevOrientation, dt);
        updateOpticalFlow(simState);
        updateTeachingGnss(simState);
        updateBatteryState(simState, id, dt);
    }
}
