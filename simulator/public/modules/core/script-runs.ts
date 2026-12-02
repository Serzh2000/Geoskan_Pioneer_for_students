import type { DroneState, ScriptLanguage } from './state-types.js';
import { capturePanelAutopilotProfile, releasePanelAutopilotProfile } from '../autopilot/params-runtime.js';
import { resetTeachingAltitudeObservation } from '../sensors/teaching-navigation.js';

const runs = new WeakMap<DroneState, Partial<Record<ScriptLanguage, symbol>>>();

export function scriptRunToken(drone: DroneState, language: ScriptLanguage) {
    return runs.get(drone)?.[language];
}

export function canRunLua(drone: DroneState) {
    return Boolean(drone.luaState && (scriptRunToken(drone, 'lua') || !scriptRunToken(drone, 'python')));
}

export function beginScriptRun(drone: DroneState, language: ScriptLanguage) {
    const token = Symbol(language);
    if (!scriptRunToken(drone, 'lua') && !scriptRunToken(drone, 'python')) {
        resetTeachingAltitudeObservation(drone);
        capturePanelAutopilotProfile(drone.id);
    }
    runs.set(drone, { ...runs.get(drone), [language]: token });
    drone.running = true;
    drone.status = 'РАБОТАЕТ';
    return token;
}

export function releasePanelProfileAtRest(drone: DroneState) {
    if (drone.fsmState === 'IDLE' && drone.command_queue.length === 0 && drone.status !== 'DISARMED_FALL'
        && !scriptRunToken(drone, 'lua') && !scriptRunToken(drone, 'python')) releasePanelAutopilotProfile(drone.id);
}

export function finishScriptRun(drone: DroneState, language: ScriptLanguage, status: string, token?: symbol) {
    const state = runs.get(drone);
    if (token && state?.[language] !== token) return;
    if (state) delete state[language];
    if (state?.[language === 'lua' ? 'python' : 'lua']) return;
    drone.running = false;
    if (drone.status !== 'CRASHED' && drone.status !== 'DISARMED_FALL') drone.status = status;
    releasePanelProfileAtRest(drone);
}
