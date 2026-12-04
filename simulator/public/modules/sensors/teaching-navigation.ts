import { Vector3, type Object3D } from 'three';
import type { DroneState } from '../core/state-types.js';
import { getAutopilotRuntimeConfig } from '../autopilot/params-runtime.js';
import { activeSceneLandscape } from '../environment/index.js';
import { MAP_TYPE, START } from '../environment/kudrovo/plan.js';
import { simClock } from '../physics/sim-clock.js';

export type TeachingAltitudeSource = 'laser' | 'barometer' | 'gnss';
const installed = new WeakSet<DroneState>();
const observations = new WeakMap<DroneState, Set<TeachingAltitudeSource>>();
type GnssSample = {
    time: number;
    nextSampleAt: number;
    rate: number;
    landscape: Object3D;
    position: ReturnType<typeof projectTeachingPosition>;
    velocity: readonly [number, number, number];
};
const samples = new WeakMap<DroneState, GnssSample>();

const rad = Math.PI / 180;
const latitudeOrigin = 59.90564 * rad;
const longitudeOrigin = 30.51217 * rad;
const equatorialRadius = 6378137;
const flattening = 1 / 298.257223563;
const eccentricitySquared = flattening * (2 - flattening);
const sinLatitude = Math.sin(latitudeOrigin);
const cosLatitude = Math.cos(latitudeOrigin);
const normal = 1 - eccentricitySquared * sinLatitude ** 2;
const metersPerLatitudeRadian = equatorialRadius * (1 - eccentricitySquared) / normal ** 1.5;
const metersPerLongitudeRadian = equatorialRadius * cosLatitude / Math.sqrt(normal);

// The scene has a horizontal WGS84 origin and no surveyed height datum.
export const TEACHING_GNSS_ORIGIN_HEIGHT_METERS = 0;

export function isTeachingGnssConnected(drone: DroneState) {
    return installed.has(drone) && supportsTeachingGnss(drone);
}

export function enableTeachingGnss(drone: DroneState) {
    if (supportsTeachingGnss(drone)) installed.add(drone);
}

export function hasTeachingGnssFix(drone: DroneState) {
    return Boolean(isTeachingGnssConnected(drone) && getAutopilotRuntimeConfig(drone.id).sensors.gpsRate > 0 && teachingLandscape());
}

function supportsTeachingGnss(drone: DroneState) {
    return drone.model !== 'pioneer-basic' || getAutopilotRuntimeConfig(drone.id).sensors.basicGnssBoard === 1;
}

function teachingLandscape() {
    const landscape = activeSceneLandscape();
    return landscape?.visible === true
        && (landscape.userData.presetName === MAP_TYPE || landscape.userData.teachingGnssDatum === MAP_TYPE)
        ? landscape : null;
}

export function markAltitudeObservation(drone: DroneState, source: TeachingAltitudeSource) {
    let observed = observations.get(drone);
    if (!observed) observations.set(drone, observed = new Set());
    // Keep the most recent high-altitude source preferred, with laser as a fallback.
    observed.delete(source);
    observed.add(source);
}

export function teachingAltitudeSource(drone: DroneState): TeachingAltitudeSource | undefined {
    const observed = observations.get(drone);
    if (!observed) return undefined;
    let available: TeachingAltitudeSource | undefined;
    for (const source of observed) {
        if (source === 'laser') available ??= source;
        else if (source === 'barometer' ? getAutopilotRuntimeConfig(drone.id).barometer.sampleRate > 0 : hasTeachingGnssFix(drone)) available = source;
    }
    return available;
}

export function resetTeachingAltitudeObservation(drone: DroneState) {
    observations.delete(drone);
    samples.delete(drone);
}

function project(latitude: number, longitude: number) {
    const sin = Math.sin(latitude);
    const cos = Math.cos(latitude);
    const radius = equatorialRadius / Math.sqrt(1 - eccentricitySquared * sin ** 2);
    const deltaLongitude = longitude - longitudeOrigin;
    const east = radius * cos * Math.sin(deltaLongitude);
    const north = -sinLatitude * radius * cos * Math.cos(deltaLongitude)
        + cosLatitude * radius * (1 - eccentricitySquared) * sin
        + eccentricitySquared * equatorialRadius * sinLatitude * cosLatitude / Math.sqrt(normal);
    return { east, north };
}

export function readTeachingGnssPosition(drone: DroneState) {
    return updateTeachingGnss(drone)?.position ?? null;
}

export function readTeachingGnssVelocity(drone: DroneState) {
    return updateTeachingGnss(drone)?.velocity ?? null;
}

export function updateTeachingGnss(drone: DroneState) {
    if (!isTeachingGnssConnected(drone)) {
        samples.delete(drone);
        return null;
    }
    const landscape = teachingLandscape();
    const rate = getAutopilotRuntimeConfig(drone.id).sensors.gpsRate;
    if (!landscape || rate <= 0) {
        samples.delete(drone);
        return null;
    }
    const time = simClock();
    const last = samples.get(drone);
    const scheduled = last && last.rate === rate && last.landscape === landscape && time >= last.time ? last : undefined;
    const clockTolerance = 1e-9;
    if (scheduled && (time === scheduled.time || time + clockTolerance < scheduled.nextSampleAt)) return scheduled;
    const period = 1 / rate;
    const deadline = scheduled?.nextSampleAt ?? time;
    // Keep the phase of the requested rate, dropping missed samples when physics is slower.
    const elapsedPeriods = Math.floor((time + clockTolerance - deadline) / period);
    const { x, y, z } = drone.pos;
    const local = landscape.worldToLocal(new Vector3(x, y, z));
    const displacement = landscape.worldToLocal(new Vector3(x + drone.vel.x, y + drone.vel.y, z + drone.vel.z)).sub(local);
    const sample: GnssSample = {
        time,
        nextSampleAt: deadline + (elapsedPeriods + 1) * period,
        rate,
        landscape,
        position: projectTeachingPosition(local),
        velocity: [displacement.x, displacement.y, displacement.z]
    };
    samples.set(drone, sample);
    return sample;
}

function projectTeachingPosition(local: Vector3) {
    const east = local.x + START[0];
    const north = local.y + START[1];
    let latitude = latitudeOrigin;
    let longitude = longitudeOrigin;
    // At city scale the origin's tangent metric converges to the exact map projection.
    for (let iteration = 0; iteration < 4; iteration += 1) {
        const projected = project(latitude, longitude);
        latitude += (north - projected.north) / metersPerLatitudeRadian;
        longitude += (east - projected.east) / metersPerLongitudeRadian;
    }
    return [latitude / rad, longitude / rad, local.z + TEACHING_GNSS_ORIGIN_HEIGHT_METERS] as const;
}

export function requestTeachingGnssTarget(drone: DroneState, latitude: number, longitude: number, altitude: number,
    altitudeReference: 'datum' | 'position' | 'takeoff' = 'datum') {
    const config = getAutopilotRuntimeConfig(drone.id);
    if (!supportsTeachingGnss(drone) || config.mission.navSystem !== 0 || config.sensors.gpsRate <= 0
        || ![latitude, longitude, altitude].every(Number.isFinite)) return null;
    const landscape = teachingLandscape();
    if (!landscape) return null;
    const { x, y, z } = drone.pos;
    if (altitudeReference === 'position') {
        const [currentLatitude, currentLongitude, currentAltitude] = projectTeachingPosition(landscape.worldToLocal(new Vector3(x, y, z)));
        latitude += currentLatitude;
        longitude += currentLongitude;
        altitude += currentAltitude;
    }
    // The local tangent projection is meaningful around the georeferenced map.
    if (Math.abs(latitude - latitudeOrigin / rad) > 0.1 || Math.abs(longitude - longitudeOrigin / rad) > 0.1) return null;
    const { east, north } = project(latitude * rad, longitude * rad);
    const target = landscape.localToWorld(new Vector3(east - START[0], north - START[1], altitude - TEACHING_GNSS_ORIGIN_HEIGHT_METERS));
    if (altitudeReference === 'takeoff') target.z = (drone.liftoffZ ?? 0) + altitude;
    return { x: target.x, y: target.y, z: target.z };
}
