import { getAutopilotRuntimeConfig } from '../autopilot/params-runtime.js';
import type { DroneState } from '../core/state.js';
import { measureSurfaceBelow } from './downward.js';

const CLASSIC_SENSOR_MAX_METERS = 4;

export function downwardRangefinderMaximum(drone: DroneState) {
    return drone.model === 'pioneer-basic' ? CLASSIC_SENSOR_MAX_METERS : null;
}

/** Reading of the single downward laser. Rangefinder validity is independent of the scene's geometry ray. */
export function readDownwardRangefinder(drone: DroneState) {
    const config = getAutopilotRuntimeConfig(drone.id);
    const maximum = downwardRangefinderMaximum(drone);
    if (maximum !== null && config.mission.navSystem === 0) return { status: 'inactive', meters: null, maximum } as const;

    const meters = measureSurfaceBelow(drone.pos).range;
    if (maximum !== null && meters > maximum) return { status: 'too-far', meters: null, maximum } as const;
    if (meters < config.sensors.altMinHeight) return { status: 'too-close', meters: 0, maximum } as const;
    return { status: 'valid', meters, maximum } as const;
}
