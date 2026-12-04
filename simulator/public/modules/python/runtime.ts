import { drones } from '../core/state.js';
import type { DroneState } from '../core/state.js';
import { beginScriptRun, finishScriptRun, scriptRunToken } from '../core/script-runs.js';
import {
    cancelBrowserPythonRun,
    disposeBrowserPythonRunState,
    hasActiveBrowserPythonRun,
    runBrowserPythonScript
} from './browser-runtime.js';

export function disposePythonRunState(droneId: string): void {
    disposeBrowserPythonRunState(droneId);
}

export async function runPythonScript(droneId: string, code: string): Promise<boolean> {
    const drone = drones[droneId];
    if (!drone) return false;
    if (scriptRunToken(drone, 'python')) stopPythonScript(droneId);
    const token = beginScriptRun(drone, 'python');
    const isCurrent = () => drones[droneId] === drone && scriptRunToken(drone, 'python') === token;
    try {
        return await runBrowserPythonScript(droneId, code, isCurrent);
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
    const hasActiveRun = hasActiveBrowserPythonRun(droneId);
    cancelBrowserPythonRun(droneId);
    resetPendingPointState(drone);
    if (!hasActiveRun) {
        disposePythonRunState(droneId);
    }
}

