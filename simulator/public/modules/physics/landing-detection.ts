import type { AutopilotRuntimeConfig } from '../autopilot/params-runtime.js';
import type { DroneState } from '../core/state.js';
import { readDownwardRangefinder } from '../sensors/rangefinder.js';

const CONTACT_SEARCH_SPEED_MULTIPLIER = 1.25;
const contactSearch = new WeakMap<DroneState, { target: DroneState['target_pos']; belowThresholdS: number }>();

export function updateLandingContactSearch(drone: DroneState, config: AutopilotRuntimeConfig['landing'], dt: number): number {
    const reading = config.offHeight > 0 ? readDownwardRangefinder(drone) : null;
    if (reading?.status !== 'valid' || reading.meters > config.offHeight) {
        contactSearch.delete(drone);
        return 1;
    }

    let search = contactSearch.get(drone);
    if (search?.target !== drone.target_pos) {
        search = { target: drone.target_pos, belowThresholdS: 0 };
        contactSearch.set(drone, search);
    }
    search.belowThresholdS += dt;
    // The simulator increases the descent command and still waits for physical contact.
    return search.belowThresholdS >= config.touchTimeoutMs / 1000 ? CONTACT_SEARCH_SPEED_MULTIPLIER : 1;
}
