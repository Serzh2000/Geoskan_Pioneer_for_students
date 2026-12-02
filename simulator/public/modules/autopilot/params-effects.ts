import { currentDroneId, type DroneState, type Vector3 } from '../core/state.js';
import { readActiveRcChannels, readVirtualRcChannels } from './rc-input.js';
import {
    activateAutopilotRtl,
    clearAutopilotRtl,
    clearEmergencyLandingTriggered,
    flightCeiling,
    getAutopilotHomePosition,
    getAutopilotRtlState,
    getAutopilotRuntimeConfig,
    hasEmergencyLandingTriggered,
    markEmergencyLandingTriggered
} from './params-runtime.js';
import { enterLandingProcess, isDroneAirborneState, setDroneFsmState } from './fsm.js';
import { simClock } from '../physics/sim-clock.js';
import { log } from '../shared/logging/logger.js';

const HOME_REACHED_EPSILON = 0.35;
const ALTITUDE_REACHED_EPSILON = 0.12;

export function isRtlApproachingHome(drone: DroneState) {
    if (!getAutopilotRtlState(drone.id).active) return false;
    const home = getAutopilotHomePosition(drone.id);
    return !!home && Math.hypot(drone.pos.x - home.x, drone.pos.y - home.y) > HOME_REACHED_EPSILON;
}

const rcLossSince = new WeakMap<DroneState, { since: number; home: Vector3 | null }>();
const rtlStart = new WeakMap<DroneState, { altitude: number; yaw: number; home: Vector3 }>();
const manualRcFlight = new WeakMap<DroneState, Vector3>();

export function recordManualRcControl(drone: DroneState) {
    if (drone.id !== currentDroneId && !readVirtualRcChannels(drone)) return;
    const home = getAutopilotHomePosition(drone.id);
    if (home) manualRcFlight.set(drone, home);
}

function rcLossDuration(drone: DroneState, home: Vector3 | null) {
    // The simulator has no ground station link. Its connected gamepad represents
    // the available control link, and the physics clock also advances in ROS2/RC sessions without a script.
    if (readActiveRcChannels(drone)) {
        rcLossSince.delete(drone);
        return 0;
    }

    const now = simClock();
    const loss = rcLossSince.get(drone);
    if (loss?.home === home) return now - loss.since;
    rcLossSince.set(drone, { since: now, home });
    return 0;
}

function stopMissionMotion(drone: DroneState) {
    drone.manualVelocity = null;
    drone.timedGoTo = null;
    drone.pendingLocalPoint = false;
    drone.pendingLocalPointSource = null;
    drone.pendingLocalPointTarget = null;
    drone.pointReachedFlag = false;
}

function startEmergencyLanding(drone: DroneState, reason: string) {
    if (drone.fsmState !== 'LANDING_PROCESS' && !enterLandingProcess(drone, { failsafe: true })) return;

    markEmergencyLandingTriggered(drone.id);
    clearAutopilotRtl(drone.id);
    rtlStart.delete(drone);
    drone.target_yaw = drone.orientation.yaw;
    log(`[AP Params] ${drone.id}: аварийная посадка (${reason}).`, 'warn');
}

export function updateAutopilotParameterEffects(drone: DroneState) {
    const { id } = drone;
    const previousManualFlight = manualRcFlight.get(drone);
    manualRcFlight.delete(drone);
    if (!isDroneAirborneState(drone)) {
        clearAutopilotRtl(id);
        clearEmergencyLandingTriggered(id);
        rcLossSince.delete(drone);
        rtlStart.delete(drone);
        return;
    }

    const config = getAutopilotRuntimeConfig(id);
    const { landingVol, rtlVoltage, rtlCharge, autoFlightT, immedLand } = config.failsafe;
    const home = getAutopilotHomePosition(id);
    const timeWithoutRc = rcLossDuration(drone, home);
    // Use the previous physical step's owner and flight, before a disconnect can change the selection or mode.
    const manualRcLost = !readActiveRcChannels(drone) && previousManualFlight === home;

    if (!hasEmergencyLandingTriggered(id)) {
        if (drone.batteryChargeMah <= 0) {
            startEmergencyLanding(drone, 'АКБ разряжена');
        } else if (landingVol > 0 && drone.batteryVoltage <= landingVol) {
            startEmergencyLanding(drone, 'Flight_com_landingVol');
        } else if (drone.escTemperature > config.failsafe.engineMaxTemperature) {
            startEmergencyLanding(drone, 'Flight_com_engineMaxT: перегрев регуляторов');
        } else if (immedLand === 1 && manualRcLost) {
            startEmergencyLanding(drone, 'Flight_com_immedLand: потеря ручного управления');
        }
    }

    if (hasEmergencyLandingTriggered(id)) {
        stopMissionMotion(drone);
        return;
    }

    if (drone.fsmState === 'LANDING_PROCESS') {
        if (getAutopilotRtlState(id).active) stopMissionMotion(drone);
        return;
    }

    if (!getAutopilotRtlState(id).active) {
        rtlStart.delete(drone);
        if (rtlVoltage >= 0 && drone.batteryVoltage <= rtlVoltage) {
            activateAutopilotRtl(id, `АКБ достигла порога RTL ${rtlVoltage.toFixed(2)} V`);
            log(`[AP Params] ${id}: активирован возврат домой по порогу RTL-напряжения.`, 'warn');
        } else if (rtlCharge > 0 && drone.battery <= rtlCharge) {
            activateAutopilotRtl(id, `Заряд АКБ достиг порога RTL ${rtlCharge}%`);
            log(`[AP Params] ${id}: активирован возврат домой по Flight_com_rtlCharge.`, 'warn');
        } else if (autoFlightT > 0 && timeWithoutRc >= autoFlightT) {
            activateAutopilotRtl(id, `Нет связи более ${autoFlightT} с`);
            log(`[AP Params] ${id}: активирован возврат домой по ограничению Flight_com_autoFlightT.`, 'warn');
        } else {
            return;
        }
    }

    if (!home) {
        startEmergencyLanding(drone, 'нет сохранённой точки возврата');
        stopMissionMotion(drone);
        return;
    }

    stopMissionMotion(drone);
    let start = rtlStart.get(drone);
    if (start?.home !== home) {
        start = { altitude: drone.pos.z, yaw: drone.orientation.yaw, home };
        rtlStart.set(drone, start);
    }

    // All supported navigation selections can use the scene's world coordinates for local RTL.
    const ceiling = flightCeiling(drone);
    const homeHoverZ = Math.min(ceiling, home.z + config.failsafe.homeAlt);
    const returnZ = home.z + config.failsafe.returnAlt;
    const cruiseZ = config.failsafe.rtlAltMode === 0
        ? Math.max(start.altitude, returnZ, homeHoverZ)
        : Math.max(homeHoverZ, Math.min(start.altitude, Math.max(returnZ, homeHoverZ)));
    const homeReached = Math.hypot(drone.pos.x - home.x, drone.pos.y - home.y) <= HOME_REACHED_EPSILON;
    drone.target_yaw = start.yaw;

    if (homeReached && config.failsafe.landAtHome === 1) {
        if (enterLandingProcess(drone, { failsafe: true })) {
            log(`[AP Params] ${id}: возврат домой завершен, начата посадка по Flight_com_landAtHome.`, 'info');
        }
        return;
    }

    const targetZ = homeReached ? homeHoverZ : Math.min(ceiling, cruiseZ);
    drone.target_pos = { x: home.x, y: home.y, z: targetZ };
    drone.target_alt = targetZ;

    const settledAtHome = homeReached && Math.abs(drone.pos.z - homeHoverZ) <= ALTITUDE_REACHED_EPSILON;
    const nextState = settledAtHome ? 'FLYING_HOVER' : 'FLYING_MOVING';
    if (drone.fsmState !== nextState) setDroneFsmState(drone, nextState);
}
