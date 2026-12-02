import { getAutopilotRuntimeConfig } from './params-runtime.js';
import type { FlightMode } from '../core/state-types.js';
import { matchesAuxRange, simSettings } from '../core/state.js';

// Saved transmitter assignments still define the three switch positions.
export const RC_MODE_SLOTS = ['loiter', 'althold', 'stabilize'] as const;
export type RcModeSlot = typeof RC_MODE_SLOTS[number];

const BOARD_MODE_NAMES = ['RATE', 'STABILIZE', 'ALTHOLD', 'LOITER', 'HEADLESS', 'OPTICAL_FLOW', 'MISSION', 'FAILSAFE'];
const MODELED_MODES: readonly (FlightMode | null)[] = [null, 'STABILIZE', 'ALTHOLD', 'LOITER', 'HEADLESS', 'OPTICAL_FLOW', 'AUTO', null];

export function rcModeForSlot(slot: RcModeSlot, droneId?: string) {
    const config = getAutopilotRuntimeConfig(droneId).manual;
    const code = [config.rcMode0, config.rcMode1, config.rcMode2][RC_MODE_SLOTS.indexOf(slot)];
    return { name: BOARD_MODE_NAMES[code], mode: MODELED_MODES[code] };
}

export function rcSlotForChannel(pwm: number, virtual = false) {
    if (virtual) return RC_MODE_SLOTS[pwm <= 1250 ? 0 : pwm <= 1750 ? 1 : 2];
    return RC_MODE_SLOTS.find((slot) => matchesAuxRange(pwm, simSettings.gamepadModeRanges[slot]));
}
