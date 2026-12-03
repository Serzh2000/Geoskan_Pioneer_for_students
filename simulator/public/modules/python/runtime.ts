import { drones } from '../core/state.js';
import type { DroneState, PythonExecutionTarget } from '../core/state.js';
import { disposeLocalPythonRunState, runLocalPythonScript, stopLocalPythonScript } from './local-runtime.js';
import { ensureDronePythonConnectionSettings } from '../core/state.js';
import { executionTargetForProgram } from './sdk-compatibility.js';
import { beginScriptRun, finishScriptRun, scriptRunToken } from '../core/script-runs.js';
import {
    cancelBrowserPythonRun,
    disposeBrowserPythonRunState,
    hasActiveBrowserPythonRun,
    runBrowserPythonScript
} from './browser-runtime.js';

const hostTargets = new WeakMap<DroneState, PythonExecutionTarget>();

export function disposePythonRunState(droneId: string): void {
    disposeLocalPythonRunState(droneId);
    disposeBrowserPythonRunState(droneId);
}

export async function runPythonScript(droneId: string, code: string): Promise<boolean> {
    const drone = drones[droneId];
    if (!drone) return false;
    const connection = ensureDronePythonConnectionSettings(droneId);
    const target = executionTargetForProgram(code, connection.executionTarget);
    hostTargets.set(drone, target);
    const token = beginScriptRun(drone, 'python');
    const isCurrent = () => drones[droneId] === drone && scriptRunToken(drone, 'python') === token;
    try {
        return target === 'local'
            ? await runLocalPythonScript(droneId, code, isCurrent)
            : await runBrowserPythonScript(droneId, code, isCurrent);
    } catch (error) {
        if (!isCurrent()) return false;
        finishScriptRun(drone, 'python', 'ОШИБКА', token);
        throw error;
    }
}

function resetPendingPointState(drone: DroneState): void {
    finishScriptRun(drone, 'python', 'ОСТАНОВЛЕН');
    if (scriptRunToken(drone, 'lua')) return;
    drone.pendingLocalPoint = false;
    drone.pendingLocalPointSource = null;
    drone.pendingLocalPointTarget = null;
    drone.pointReachedFlag = false;
}

export function stopPythonScript(droneId: string): void {
    const drone = drones[droneId];
    if (!drone) return;
    const connection = ensureDronePythonConnectionSettings(droneId);
    const target = scriptRunToken(drone, 'python') ? hostTargets.get(drone) ?? connection.executionTarget : connection.executionTarget;
    if (target === 'local') {
        stopLocalPythonScript(droneId);
        resetPendingPointState(drone);
        return;
    }

    const hasActiveRun = hasActiveBrowserPythonRun(droneId);
    cancelBrowserPythonRun(droneId);
    resetPendingPointState(drone);
    if (!hasActiveRun) {
        disposePythonRunState(droneId);
    }
}

