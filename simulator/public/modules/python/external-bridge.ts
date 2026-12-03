import { drones, ensureDronePythonConnectionSettings, type DroneState } from '../core/state.js';
import { backgroundTimeout, clearBackgroundTimeout } from '../shared/background-ticker.js';
import { log } from '../shared/logging/logger.js';
import { bridgeCommandRejectedNotice } from '../shared/notice-messages/catalog.js';
import {
    type ExternalBridgeState,
    type ExternalDroneBinding,
    type ExternalPythonBridgeEvent
} from './external-bridge-binding.js';
import {
    applyExternalEvent,
    ensureExternalBridgeRuntimeInstalled,
    syncExternalBridgeStates
} from './external-bridge-runtime.js';

const state: ExternalBridgeState = {
    nextAfterId: 0,
    timerId: null,
    bindings: new Map<string, ExternalDroneBinding>()
};
let bridgeConnectionSyncTimerId: number | null = null;
const pendingEnables = new WeakMap<DroneState, symbol>();

function buildConfiguredConnectionKey(parts: Array<string | number>): string {
    return parts.map((value) => String(value ?? '').trim().toLowerCase()).join('::');
}

function hasEnabledExternalBridgeDrones(): boolean {
    return Object.keys(drones).some((droneId) => isExternalBridgeEnabled(droneId));
}

function isBridgeAllowedForDrone(droneId: string): boolean {
    return Boolean(drones[droneId] && ensureDronePythonConnectionSettings(droneId).allowExternalBridge);
}

function clearBindingsForDrone(droneId: string): void {
    for (const [bindingKey, binding] of state.bindings.entries()) {
        if (binding.droneId === droneId) {
            state.bindings.delete(bindingKey);
        }
    }
}

function clearDisabledBindings(): void {
    for (const [bindingKey, binding] of state.bindings.entries()) {
        if (!isBridgeAllowedForDrone(binding.droneId) || !drones[binding.droneId]) {
            state.bindings.delete(bindingKey);
        }
    }
}

function emitExternalBridgeStateChanged(droneId: string): void {
    window.dispatchEvent(new CustomEvent('external-drone-state-changed', {
        detail: {
            droneId
        }
    }));
}

function emitExternalBridgeQueueCleared(): void {
    window.dispatchEvent(new CustomEvent('external-bridge-queue-cleared'));
}

async function latestExternalEventId(): Promise<number> {
    const response = await fetch('/api/external-python-bridge/events');
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || 'Нет связи с локальным сервером симулятора.');
    }
    const latestId = Number(payload.latestId);
    return Number.isFinite(latestId) ? latestId : 0;
}

async function syncConfiguredBridgeConnections(): Promise<void> {
    const uniqueConnections = new Map<string, Record<string, unknown>>();
    for (const [droneId, drone] of Object.entries(drones)) {
        const connection = ensureDronePythonConnectionSettings(droneId);
        if (!connection.allowExternalBridge) {
            continue;
        }

        const connectionMethod = connection.connectionMethod === 'serial' || connection.connectionMethod === 'udpin'
            ? connection.connectionMethod
            : 'udpout';
        const droneIp = String(connection.ip || '127.0.0.1').trim() || '127.0.0.1';
        const mavlinkPort = Number(connection.mavlinkPort || 8001);
        const cameraPort = Number(connection.cameraPort || (mavlinkPort + 10000));
        const key = buildConfiguredConnectionKey([connectionMethod, droneIp, mavlinkPort, cameraPort]);
        uniqueConnections.set(key, {
            droneId,
            droneName: drone.name || 'pioneer',
            droneIp,
            mavlinkPort,
            cameraPort,
            connectionMethod,
            device: connection.device || '/dev/serial0',
            baud: Number(connection.baud || 115200)
        });
    }

    await fetch('/api/mavlink-bridge/connections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            connections: Array.from(uniqueConnections.values())
        })
    }).catch(() => undefined);
}

async function pollConfiguredBridgeConnections(): Promise<void> {
    if (!hasEnabledExternalBridgeDrones()) {
        await syncConfiguredBridgeConnections();
        bridgeConnectionSyncTimerId = null;
        return;
    }

    await syncConfiguredBridgeConnections();
    bridgeConnectionSyncTimerId = window.setTimeout(() => {
        void pollConfiguredBridgeConnections();
    }, 1500);
}

async function pollExternalBridge(): Promise<void> {
    clearDisabledBindings();
    if (!hasEnabledExternalBridgeDrones()) {
        state.timerId = null;
        return;
    }

    const cycleStartedAt = performance.now();
    try {
        const response = await fetch(`/api/external-python-bridge/events?afterId=${state.nextAfterId}`);
        const payload = await response.json().catch(() => null);
        if (!response.ok || !payload?.ok) {
            throw new Error(payload?.error || 'Не удалось получить события внешнего Python bridge.');
        }

        const events = Array.isArray(payload.events) ? payload.events as ExternalPythonBridgeEvent[] : [];
        for (const event of events) {
            // Ошибку одной команды нельзя ни глушить, ни давать ей уронить весь цикл:
            // без локального catch исключение из applyExternalEvent (например FSM-ошибка)
            // улетало во внешний "тихий" catch, курсор nextAfterId не сдвигался, и то же
            // самое событие применялось снова и снова, каждый раз падая молча. Теперь
            // сбойная команда логируется, курсор двигается, остальные события выполняются.
            try {
                applyExternalEvent(state, event, isBridgeAllowedForDrone);
            } catch (error) {
                const reason = error instanceof Error ? error.message : String(error);
                (window as unknown as { showSimulationNotice?: (payload: unknown) => void }).showSimulationNotice?.(
                    bridgeCommandRejectedNotice(String(event.method), reason)
                );
                log(
                    `Внешний Python bridge: команда ${event.method} отклонена симулятором — ${reason}`,
                    'error'
                );
            }
            state.nextAfterId = Math.max(state.nextAfterId, event.id);
        }
        await syncExternalBridgeStates(state.bindings.values(), isBridgeAllowedForDrone);
    } catch {
        // Поллинг должен быть тихим: bridge может временно отсутствовать.
    }

    // Целевой ПЕРИОД цикла (не пауза после него): вычитаем время, которое уже
    // потратил этот цикл. Кадры камеры сюда больше не входят — у них свой поток
    // (external-bridge-runtime.ts, ensureCameraUploader), так что опрос команд
    // остаётся на 100мс и при включённой камере.
    const targetCycleMs = state.bindings.size > 0 ? 100 : 250;
    const elapsedMs = performance.now() - cycleStartedAt;
    const pollDelayMs = Math.max(0, targetCycleMs - elapsedMs);
    // A worker-kept timeout: with the tab behind IDLE and the cv2 window a page
    // timer would fire about once a second, delaying every command by that much.
    state.timerId = backgroundTimeout(() => {
        void pollExternalBridge();
    }, pollDelayMs);
}

/** Is any drone accepting external commands? The animation loop keeps physics
 *  running in a background tab while this is true. */
export function isAnyExternalBridgeEnabled(): boolean {
    return hasEnabledExternalBridgeDrones();
}

export function isExternalBridgeEnabled(droneId: string): boolean {
    return isBridgeAllowedForDrone(droneId);
}

export async function setExternalBridgeEnabled(droneId: string, enabled: boolean): Promise<void> {
    const drone = drones[droneId];
    if (!drone) {
        return;
    }

    const connection = ensureDronePythonConnectionSettings(droneId);
    if (!enabled) {
        pendingEnables.delete(drone);
        connection.allowExternalBridge = false;
        clearBindingsForDrone(droneId);
        emitExternalBridgeStateChanged(droneId);

        if (hasEnabledExternalBridgeDrones()) {
            await syncConfiguredBridgeConnections();
        } else {
            state.bindings.clear();
            await syncConfiguredBridgeConnections();
            if (state.timerId !== null) {
                clearBackgroundTimeout(state.timerId);
                state.timerId = null;
            }
            if (bridgeConnectionSyncTimerId !== null) {
                window.clearTimeout(bridgeConnectionSyncTimerId);
                bridgeConnectionSyncTimerId = null;
            }
        }
        return;
    }

    const request = Symbol();
    pendingEnables.set(drone, request);
    const latest = await latestExternalEventId();
    if (pendingEnables.get(drone) !== request || drones[droneId] !== drone) return;
    if (!hasEnabledExternalBridgeDrones()) state.nextAfterId = latest;
    ensureExternalBridgeRuntimeInstalled();
    connection.allowExternalBridge = true;
    await syncConfiguredBridgeConnections();
    if (bridgeConnectionSyncTimerId === null) {
        void pollConfiguredBridgeConnections();
    }
    if (state.timerId === null) {
        void pollExternalBridge();
    }
    emitExternalBridgeStateChanged(droneId);
}

export async function clearExternalBridgeQueue(): Promise<void> {
    await fetch('/api/external-python-bridge/clear', {
        method: 'POST'
    }).catch(() => undefined);
    state.bindings.clear();
    state.nextAfterId = 0;
    if (hasEnabledExternalBridgeDrones()) {
        state.nextAfterId = await latestExternalEventId().catch(() => state.nextAfterId);
    }
    emitExternalBridgeQueueCleared();
}
