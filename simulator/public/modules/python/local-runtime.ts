import { createScriptFailureError } from '../app/script-execution-notice.js';
import { failScriptRun } from '../core/script-failure.js';
import { finishScriptRun } from '../core/script-runs.js';
import { drones, ensureDronePythonConnectionSettings } from '../core/state.js';
import { log } from '../shared/logging/logger.js';

type RuntimeOutputEntry = {
    seq: number;
    stream: 'stdout' | 'stderr' | 'system';
    text: string;
};

type RuntimeStatusResponse = {
    ok: boolean;
    running: boolean;
    exitCode: number | null;
    signal: string | null;
    startedAt: string;
    finishedAt: string | null;
    output: RuntimeOutputEntry[];
};

type PollState = {
    nextSeq: number;
    timerId: number | null;
    manualStopRequested: boolean;
};

const pollStateByDrone: Record<string, PollState> = {};
const localRequests = new Map<string, Promise<unknown>>();

function queueRuntimeRequest<T>(droneId: string, request: () => Promise<T>): Promise<T> {
    const queued = (localRequests.get(droneId) ?? Promise.resolve()).then(request, request);
    localRequests.set(droneId, queued);
    const forget = () => { if (localRequests.get(droneId) === queued) localRequests.delete(droneId); };
    void queued.then(forget, forget);
    return queued;
}

function getPollState(droneId: string): PollState {
    if (!pollStateByDrone[droneId]) {
        pollStateByDrone[droneId] = {
            nextSeq: 0,
            timerId: null,
            manualStopRequested: false
        };
    }

    return pollStateByDrone[droneId];
}

function clearPollTimer(droneId: string): void {
    const state = pollStateByDrone[droneId];
    if (!state?.timerId) return;
    window.clearTimeout(state.timerId);
    state.timerId = null;
}

function normalizeRuntimeError(error: unknown, fallback = 'Не удалось выполнить Python-код через локальный backend.'): Error {
    if (error instanceof Error) return error;
    const message = typeof error === 'string' && error.trim() ? error : fallback;
    return createScriptFailureError('runtime', message);
}

function logRuntimeOutput(droneId: string, entries: RuntimeOutputEntry[]): void {
    if (!entries.length) return;

    entries.forEach((entry) => {
        const text = entry.text.trim();
        if (!text) return;

        const prefix = `[Python local][${droneId}] ${text}`;
        if (entry.stream === 'stderr') {
            log(prefix, 'error');
            return;
        }

        if (entry.stream === 'system') {
            log(prefix, 'info');
            return;
        }

        log(prefix, 'info');
    });
}

async function fetchRuntimeStatus(droneId: string, afterSeq: number): Promise<RuntimeStatusResponse> {
    const response = await fetch(`/api/python-runtime/status?droneId=${encodeURIComponent(droneId)}&afterSeq=${afterSeq}`);
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || 'Не удалось получить статус локального Python runtime.');
    }

    return payload as RuntimeStatusResponse;
}

async function pollRuntimeStatus(droneId: string, isCurrent: () => boolean): Promise<void> {
    if (!isCurrent()) return;
    const state = getPollState(droneId);

    try {
        const status = await fetchRuntimeStatus(droneId, state.nextSeq);
        if (!isCurrent()) return;
        logRuntimeOutput(droneId, status.output);

        const lastEntry = status.output.length > 0 ? status.output[status.output.length - 1] : null;
        const lastSeq = lastEntry?.seq;
        if (typeof lastSeq === 'number') {
            state.nextSeq = lastSeq;
        }

        const drone = drones[droneId];
        if (!status.running) {
            clearPollTimer(droneId);
            if (status.exitCode === 0 || state.manualStopRequested) {
                if (drone) finishScriptRun(drone, 'python', 'ЗАВЕРШЕН');
                if (!state.manualStopRequested) {
                    log(`[Python local] Выполнение для ${droneId} завершено`, 'success');
                }
                state.manualStopRequested = false;
                return;
            }

            const message = `Локальный Python runtime завершился с кодом ${status.exitCode ?? 'unknown'}.`;
            const failureError = createScriptFailureError('runtime', message);
            if (drone) {
                failScriptRun(drone, 'python', failureError);
            }
            return;
        }
    } catch (error) {
        if (!isCurrent()) return;
        clearPollTimer(droneId);
        const drone = drones[droneId];
        const failureError = normalizeRuntimeError(error);
        if (drone) {
            failScriptRun(drone, 'python', failureError);
        }
        return;
    }

    state.timerId = window.setTimeout(() => {
        void pollRuntimeStatus(droneId, isCurrent);
    }, 700);
}

export async function runLocalPythonScript(droneId: string, code: string, isCurrent: () => boolean): Promise<boolean> {
    const connection = ensureDronePythonConnectionSettings(droneId);
    const response = await queueRuntimeRequest(droneId, async () => {
        if (!isCurrent()) return null;
        return fetch('/api/python-runtime/run', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                droneId,
                code,
                config: connection
            })
        });
    });
    if (!response || !isCurrent()) return false;
    const payload = await response.json().catch(() => null);
    if (!isCurrent()) return false;

    if (!response.ok || !payload?.ok) {
        throw createScriptFailureError('runtime', payload?.error || 'Локальный backend не смог запустить Python-код.');
    }

    const state = getPollState(droneId);
    state.nextSeq = 0;
    state.manualStopRequested = false;
    clearPollTimer(droneId);
    void pollRuntimeStatus(droneId, isCurrent);
    return true;
}

export function stopLocalPythonScript(droneId: string): void {
    const state = getPollState(droneId);
    state.manualStopRequested = true;
    clearPollTimer(droneId);

    void queueRuntimeRequest(droneId, () => fetch('/api/python-runtime/stop', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({ droneId })
    })).catch((error) => {
        log(`[Python local] Не удалось остановить процесс ${droneId}: ${normalizeRuntimeError(error).message}`, 'error');
    });
}

export function disposeLocalPythonRunState(droneId: string): void {
    clearPollTimer(droneId);
    delete pollStateByDrone[droneId];
}
