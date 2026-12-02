import { getAutopilotRuntimeConfig } from '../autopilot/params-runtime.js';
import type { DroneState } from '../core/state.js';
import { measureSurfaceBelow } from './downward.js';

const CLASSIC_SENSOR_MAX_METERS = 4;

/** Reading of the single downward laser. Rangefinder validity is independent of the scene's geometry ray. */
export function readDownwardRangefinder(drone: DroneState) {
    const config = getAutopilotRuntimeConfig(drone.id);
    const classic = drone.model === 'pioneer-basic';
    const maximum = classic ? CLASSIC_SENSOR_MAX_METERS : null;
    if (classic && config.mission.navSystem === 0) return { status: 'inactive', meters: null, maximum } as const;

    const meters = measureSurfaceBelow(drone.pos).range;
    if (maximum !== null && meters > maximum) return { status: 'too-far', meters: null, maximum } as const;
    if (meters < config.sensors.altMinHeight) return { status: 'too-close', meters: 0, maximum } as const;
    return { status: 'valid', meters, maximum } as const;
}
