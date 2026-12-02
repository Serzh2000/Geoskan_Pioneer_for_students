import { Euler, Quaternion } from 'three';
import type { DroneState, Orientation } from '../core/state-types.js';
import { getAutopilotRuntimeConfig } from '../autopilot/params-runtime.js';

const axes = new Euler(0, 0, 0, 'ZYX');
const rotation = new Quaternion();
const mounting = new Quaternion();

/** Undo the configured board mounting rotation in the body frame when reporting attitude. */
export function readAttitude(drone: DroneState): Orientation {
    const { boardPitch, boardRoll } = getAutopilotRuntimeConfig(drone.id).imu;
    const { orientation } = drone;
    if (!boardPitch && !boardRoll) return orientation;
    rotation.setFromEuler(axes.set(orientation.pitch, orientation.roll, orientation.yaw));
    mounting.setFromEuler(axes.set(boardPitch, boardRoll, 0));
    axes.setFromQuaternion(rotation.multiply(mounting.invert()));
    return { roll: axes.y, pitch: axes.x, yaw: axes.z };
}
