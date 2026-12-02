import { getAutopilotRuntimeConfig } from '../autopilot/params-runtime.js';
import { isDroneAirborneState } from '../autopilot/fsm-runtime.js';
import { supportsLanguage } from '../core/drone-models.js';
import { drones, resetRuntimeStatePreservePose, type DroneState } from '../core/state.js';
import { simClock } from '../physics/sim-clock.js';
import { log } from '../shared/logging/logger.js';
import { failScriptRun } from '../core/script-failure.js';
import { releasePanelProfileAtRest, scriptRunToken } from '../core/script-runs.js';
import { runLuaScript, stopLuaScript } from './runtime.js';

export function rebootSimulatedBoard(drone: DroneState) {
    if (!supportsLanguage(drone.model, 'lua') || isDroneAirborneState(drone) || drone.status === 'DISARMED_FALL') return false;

    // A flight controller reset leaves the host Python program and battery intact.
    const hostRunning = Boolean(scriptRunToken(drone, 'python'));
    const hostTime = drone.current_time;
    const supply = {
        battery: drone.battery,
        batteryVoltage: drone.batteryVoltage,
        batteryCurrent: drone.batteryCurrent,
        batteryTerminalVoltage: drone.batteryTerminalVoltage,
        batteryChargeMah: drone.batteryChargeMah,
        batteryChargeEstimateErrorMah: drone.batteryChargeEstimateErrorMah,
        escTemperature: drone.escTemperature
    };
    stopLuaScript(drone.id);
    resetRuntimeStatePreservePose(drone.id);
    Object.assign(drone, supply, { running: hostRunning, manualVelocity: null });
    if (hostRunning) {
        drone.current_time = hostTime;
        drone.status = 'РАБОТАЕТ';
    } else releasePanelProfileAtRest(drone);
    const { enabled, scriptDelayMs } = getAutopilotRuntimeConfig(drone.id).lua;
    const source = drone.uploadedLuaScript;
    if (enabled === 1 && scriptDelayMs > 0 && source?.trim()) {
        drone.pendingLuaBoot = { at: simClock() + scriptDelayMs / 1000 };
    }
    return true;
}

export function processLuaBoardBoots() {
    const now = simClock();
    for (const id in drones) {
        const drone = drones[id];
        const boot = drone.pendingLuaBoot;
        if (!boot) continue;
        if (!supportsLanguage(drone.model, 'lua') || getAutopilotRuntimeConfig(drone.id).lua.enabled !== 1) {
            drone.pendingLuaBoot = undefined;
            continue;
        }
        if (now + 1e-9 < boot.at) continue;
        drone.pendingLuaBoot = undefined;
        // Never start a second flight controller program while the host is flying this drone.
        if (drone.fsmState !== 'IDLE' || drone.status === 'DISARMED_FALL' || drone.status === 'CRASHED') continue;
        const source = drone.uploadedLuaScript;
        if (!source?.trim()) continue;
        if (!scriptRunToken(drone, 'python')) drone.current_time = 0;
        try {
            runLuaScript(drone.id, source);
            if (scriptRunToken(drone, 'lua')) log(`[Lua] ${drone.name}: запущена программа, загруженная в виртуальный автопилот.`, 'success');
        } catch (error) {
            failScriptRun(drone, 'lua', error);
        }
    }
}
