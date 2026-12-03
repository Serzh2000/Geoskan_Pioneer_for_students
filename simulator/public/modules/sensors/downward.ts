import * as THREE from 'three';
import { getAutopilotRuntimeConfig, type AutopilotRuntimeConfig } from '../autopilot/params-runtime.js';
import { envGroup } from '../environment/index.js';
import { worldPlanarToBody } from '../physics/frames.js';
import type { DroneState } from '../core/state.js';
import { simClock } from '../physics/sim-clock.js';
import { readRawBodyRates } from './imu.js';

/*
 * What the drone's downward-looking sensors see: the distance to whatever
 * surface is straight below (ground, a roof, the roof of a moving train)
 * and how fast that surface moves. Shared by the rangefinder (Sensors.range,
 * Sensors.tof, get_dist_sensor_data) and the optical-flow sensor.
 */

const raycaster = new THREE.Raycaster();
const DOWN = new THREE.Vector3(0, 0, -1);

export type SurfaceBelow = {
    /** Distance from the drone down to the surface, m. */
    range: number;
    /** World velocity of that surface (non-zero over a moving vehicle), m/s. */
    velocity: THREE.Vector3;
    /** True when it's a car / train roof rather than the ground or a building. */
    onVehicle: boolean;
    /** The mesh that was hit; null for the plain ground plane. */
    object: THREE.Object3D | null;
};

function vehicleUnitOf(node: THREE.Object3D | null): THREE.Object3D | null {
    while (node) {
        if (node.userData?.vehicleUnitIndex !== undefined) return node;
        node = node.parent;
    }
    return null;
}

export function measureSurfaceBelow(position: { x: number; y: number; z: number }, maxDistance = Infinity): SurfaceBelow {
    const ground: SurfaceBelow = { range: Math.max(0, position.z), velocity: new THREE.Vector3(), onVehicle: false, object: null };
    if (!envGroup || position.z <= 0) return ground;

    raycaster.set(new THREE.Vector3(position.x, position.y, position.z), DOWN);
    raycaster.far = Math.min(maxDistance, position.z + 0.05);
    for (const hit of raycaster.intersectObjects(envGroup.children, true)) {
        const mesh = hit.object as THREE.Mesh;
        if (!mesh.isMesh || !mesh.visible) continue;
        const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        if (material && 'opacity' in material && material.transparent && (material.opacity ?? 1) < 0.2) continue;
        const unit = vehicleUnitOf(mesh);
        return {
            range: Math.max(0, hit.distance),
            velocity: (unit?.userData.velocity as THREE.Vector3 | undefined)?.clone() ?? new THREE.Vector3(),
            onVehicle: !!unit,
            object: mesh
        };
    }
    return ground;
}

// ---------------------------------------------------------------- optical flow

export type OpticalFlowReading = {
    /** Angular flow rate along the drone's forward axis, rad/s. */
    flowX: number;
    /** Angular flow rate along the drone's right axis, rad/s. */
    flowY: number;
    /** 0..255, like the PMW3901: 0 means "don't trust this sample". */
    quality: number;
    /** Distance to the surface the flow was measured on, m. */
    range: number;
};

const MIN_RANGE = 0.08;          // PMW3901 needs ~8 cm focus distance
const FULL_QUALITY_RANGE = 3.0;
const MAX_RANGE = 6.0;
const NOISE_STD = 0.015;         // rad/s
const SCALE_NOISE = 0.03;        // ±3 % gain error
const CALIBRATED_SCALE = 0.048;  // classic profile's conversion to the simulator's angular units
const SAMPLE_PERIOD = 0.02;     // matches the SDK's 20 ms integration period
type SensorConfig = AutopilotRuntimeConfig['sensors'];
type FlowSample = {
    at: number; nextAt: number; reading: OpticalFlowReading; config: SensorConfig;
    // Resetting the drone replaces the IMU vectors and starts a fresh stream.
    epoch: DroneState['gyro'];
    x: number; y: number; z: number;
};
const flowSamples = new WeakMap<DroneState, FlowSample>();

function gaussian() {
    let u = 0;
    let v = 0;
    while (u === 0) u = Math.random();
    while (v === 0) v = Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/*
 * Model of a downward optical-flow sensor such as the PMW3901 on Pioneer:
 * it sees the texture below slide by, so it measures the drone's motion
 * relative to that surface divided by the height - plus the drone's own
 * rotation (tilting makes the ground appear to move too). Over a moving
 * train the relative motion is drone minus train: hovering exactly above
 * the roof reads ~0.
 *
 *   flowX ≈ v_forward_rel / h + pitch_rate
 *   flowY ≈ v_right_rel   / h - roll_rate
 *
 * so the relative velocity is  v_rel ≈ (flow - rotation) * h.
 * Readings are noisy, and quality drops too close or too high.
 */
function sampleOpticalFlow(drone: DroneState, sensors: SensorConfig): OpticalFlowReading {
    const surface = measureSurfaceBelow(drone.pos);
    const h = surface.range;
    if (h < MIN_RANGE || h > Math.min(MAX_RANGE, sensors.flowMaxHeight)) return { flowX: 0, flowY: 0, quality: 0, range: h };

    const relative = worldPlanarToBody(
        drone.vel.x - surface.velocity.x,
        drone.vel.y - surface.velocity.y,
        drone.orientation.yaw
    );
    const gain = 1 + (Math.random() * 2 - 1) * SCALE_NOISE;
    const calibration = sensors.flowScale / CALIBRATED_SCALE;
    const rotation = readRawBodyRates(drone);
    const flowX = ((relative.forward / h) * gain + rotation.x + gaussian() * NOISE_STD) * calibration;
    const flowY = ((relative.right / h) * gain - rotation.y + gaussian() * NOISE_STD) * calibration;

    const quality = h <= FULL_QUALITY_RANGE
        ? 255
        : Math.round(255 - (h - FULL_QUALITY_RANGE) / (MAX_RANGE - FULL_QUALITY_RANGE) * 195);

    if (quality < sensors.minFlowQuality) return { flowX: 0, flowY: 0, quality: 0, range: h };
    return { flowX, flowY, quality, range: h };
}

function refreshFlow(drone: DroneState, config: SensorConfig, time: number, previous?: FlowSample): FlowSample {
    const reading = sampleOpticalFlow(drone, config);
    if (previous?.reading.quality && reading.quality) {
        const dt = time - previous.at;
        const alpha = -Math.expm1(-2 * Math.PI * config.flowBandwidth * dt);
        reading.flowX = previous.reading.flowX + alpha * (reading.flowX - previous.reading.flowX);
        reading.flowY = previous.reading.flowY + alpha * (reading.flowY - previous.reading.flowY);
    }
    const { x, y, z } = drone.pos;
    const nextTime = previous ? previous.nextAt + SAMPLE_PERIOD : time + SAMPLE_PERIOD;
    const next = { at: time, nextAt: Math.max(nextTime, time), reading, config, epoch: drone.gyro, x, y, z };
    flowSamples.set(drone, next);
    return next;
}

// Once an API has requested the sensor, physics advances one stream for all readers.
// The raycast stays dormant for drones that do not use the optical sensor.
export function updateOpticalFlow(drone: DroneState) {
    const previous = flowSamples.get(drone);
    if (!previous) return;
    if (previous.epoch !== drone.gyro) {
        flowSamples.delete(drone);
        return;
    }
    const time = simClock();
    if (time < previous.nextAt) return;
    const config = getAutopilotRuntimeConfig(drone.id).sensors;
    refreshFlow(drone, config, time, previous.config === config ? previous : undefined);
}

export function readOpticalFlow(drone: DroneState): OpticalFlowReading {
    const config = getAutopilotRuntimeConfig(drone.id).sensors;
    const previous = flowSamples.get(drone);
    const time = simClock();
    const { x, y, z } = drone.pos;
    // Scene editing can teleport a drone while the physics clock is paused.
    const poseChangedWhilePaused = previous?.at === time && (previous.x !== x || previous.y !== y || previous.z !== z);
    return previous?.config === config && previous.epoch === drone.gyro && !poseChangedWhilePaused
        ? previous.reading : refreshFlow(drone, config, time).reading;
}
