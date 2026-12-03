import type { DroneState } from '../core/state.js';
import {
    enterLandingProcess,
    enterPreflight,
    enterTakeoffProcess,
    withCommandSource
} from '../autopilot/fsm.js';
import { triggerLuaCallback } from '../lua/index.js';
import { shouldDispatchLuaEvent } from '../lua/mission-guard.js';
import { disarmAtCurrentPosition } from './events.js';

export type CommandQueueResult = 'continue';

export function processCommandQueue(simState: DroneState, id: string): CommandQueueResult {
    if (simState.command_queue.length === 0) return 'continue';

    const next = simState.command_queue.shift();
    if (!next) return 'continue';

    withCommandSource(simState, next.source, () => {
        if (next.commandId === 1 || next.commandId === 4) {
            if (enterPreflight(simState)) {
                if (shouldDispatchLuaEvent(simState, 11)) triggerLuaCallback(id, 11);
            }
        }

        if (next.commandId === 2) {
            enterTakeoffProcess(simState);
        }

        if (next.commandId === 3) {
            enterLandingProcess(simState);
        }

        if (next.commandId === 5) {
            disarmAtCurrentPosition(simState, id, 'DISARM в воздухе: двигатели отключены, начинается свободное падение.');
        }
    });

    return 'continue';
}
