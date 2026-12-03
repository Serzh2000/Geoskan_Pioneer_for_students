import { log } from '../shared/logging/logger.js';
import { readAttitude } from '../sensors/attitude.js';
import { droneModelProfile, droneSdk } from '../core/drone-models.js';
import {
    canSetDroneAutopilotParameter, clearDroneAutopilotParameters,
    getDroneAutopilotParameter, setDroneAutopilotParameter
} from '../autopilot/params-runtime.js';
import { readOpticalFlow } from '../sensors/downward.js';
import { readDownwardRangefinder } from '../sensors/rangefinder.js';
import { readRanger } from '../sensors/ranger.js';
import { readBarometer } from '../sensors/barometer.js';
import { hasTeachingGnssFix, markAltitudeObservation, updateTeachingGnss } from '../sensors/teaching-navigation.js';
import { scriptRunToken } from '../core/script-runs.js';
import { readMotorRpm } from '../physics/motors.js';
import { cancelledRuns, getDroneOrDefault } from './runtime-shared.js';
import { drones } from '../core/state.js';
import { recordLearningEvent } from '../core/learning-journal.js';
import { simClock } from '../physics/sim-clock.js';
import { readActiveRcChannels } from '../autopilot/rc-input.js';
import { landingCompletionId } from '../autopilot/fsm.js';

/*
 * JS-сторона эмуляции ROS 2 (ros2/prelude-*.ts). Команды идут через те же функции моста, что у pioneer_sdk2
 * (pioneer_arm, pioneer2_go_to, ...): полёт, светодиоды, захват и датчики ведут себя так же.
 * Отличие: ros_pioneer_node живёт дольше программы ученика и работает от консоли, поэтому эти функции
 * не бросают PYTHON_CANCELLED после «Стоп» (флаг отмены на время вызова снимается).
 */

function finite(value: unknown, fallback: number): number {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
}

// Функции окна (window.pioneer_*) принимают значения из Python как есть.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Bridge = Record<string, (...args: any[]) => any>;

/** Состояние для Python: см. _PioneerNode и Clock в ros2/prelude-*.ts. null - дрона больше нет. */
export function ros2StateOf(id: string) {
    const d = drones[id];
    if (!d) return null;
    const profile = droneModelProfile(d.model);
    const target = d.pendingLocalPointTarget ?? d.target_pos;
    const distance = readDownwardRangefinder(d);
    const flow = readOpticalFlow(d);
    const ranger = readRanger(d);
    const attitude = readAttitude(d);
    const gnss = updateTeachingGnss(d);
    return {
        fsm: String(d.fsmState),
        status: String(d.status),
        landing_completion: landingCompletionId(d),
        time: simClock(),
        pos: [d.pos.x, d.pos.y, d.pos.z],
        altitude: readBarometer(d),
        gnss: gnss?.position ?? null,
        gnss_velocity: gnss?.velocity ?? null,
        vel: [d.vel.x, d.vel.y, d.vel.z],
        accel: [d.accel.x, d.accel.y, d.accel.z],
        gyro: [d.gyro.x, d.gyro.y, d.gyro.z],
        rpy: [attitude.roll, attitude.pitch, attitude.yaw],
        battery: d.batteryVoltage,
        battery_current: d.batteryCurrent,
        motors_rpm: readMotorRpm(d),
        low1: Boolean(d.batteryLowVoltage1Notified),
        low2: Boolean(d.batteryLowVoltage2Notified),
        dist: distance.meters,
        dist_status: distance.status,
        dist_max: distance.maximum,
        flow: [flow.flowX, flow.flowY],
        ranger: [ranger.right, ranger.left, ranger.front, ranger.back, ranger.below],
        ranger_hw: profile.ranger,
        rc8: finite(readActiveRcChannels(d)?.[7], 0),
        model: String(d.model),
        distance: Math.hypot(target.x - d.pos.x, target.y - d.pos.y, target.z - d.pos.z),
        led_count: profile.ledCount
    };
}

export function installRos2RuntimeAPI(w: Record<string, unknown> & Bridge) {
    // Вызов функции моста без проверки отмены программы.
    const direct = <T>(id: string, run: () => T): T => {
        const previous = cancelledRuns[id];
        cancelledRuns[id] = false;
        try {
            return run();
        } finally {
            cancelledRuns[id] = previous;
        }
    };

    w.ros2_state = (id: string) => ros2StateOf(id);
    w.ros2_observe_altitude = (id: string, source: string) => {
        const drone = drones[id];
        if (!drone || !scriptRunToken(drone, 'python') || cancelledRuns[id]) return;
        if (source === 'laser' || source === 'barometer' || (source === 'gnss' && hasTeachingGnssFix(drone))) {
            markAltitudeObservation(drone, source);
        }
    };
    w.ros2_record_param = (id: string, key: string, value: number | null, writing: boolean, accepted: boolean) => {
        const drone = drones[id];
        if (drone) recordLearningEvent(id, { kind: writing ? 'param-write' : 'param-read', time: drone.current_time,
            text: key, paramSource: 'ros2', value: value ?? undefined, accepted });
    };
    w.ros2_get_param = (id: string, key: string) => drones[id] ? getDroneAutopilotParameter(id, key) ?? null : null;
    w.ros2_validate_param = (key: string, value: number) => canSetDroneAutopilotParameter(key, value);
    w.ros2_set_param = (id: string, key: string, value: number) => Boolean(drones[id]) && setDroneAutopilotParameter(id, key, value);
    w.ros2_reset_params = (id: string) => clearDroneAutopilotParameters(id);
    // Часы симуляции, а не drone.current_time: у дрона без программы (консоль ros2 работает без неё) current_time стоит.
    w.ros2_time = (id: string) => (drones[id] ? simClock() : null);
    w.ros2_enabled = (id: string) => droneSdk(getDroneOrDefault(id)) === 'pioneer_sdk2';
    w.ros2_log = (level: string, text: string) => {
        log(`[ROS 2] ${String(text ?? '')}`, level === 'ERROR' || level === 'FATAL' ? 'error' : level === 'WARN' ? 'warn' : 'info');
        return null;
    };
    // reached снимается при чтении: точку засчитывает один читатель - ros_pioneer_node.
    w.ros2_reached = (id: string) => {
        const d = drones[id];
        if (!d) return false;
        const reached = Boolean(d.pointReachedFlag);
        d.pointReachedFlag = false;
        return reached;
    };
    w.ros2_arm = (id: string) => direct(id, () => w.pioneer_arm(id));
    w.ros2_disarm = (id: string) => direct(id, () => w.pioneer_disarm(id));
    w.ros2_takeoff = (id: string) => direct(id, () => w.pioneer_takeoff(id));
    w.ros2_land = (id: string) => direct(id, () => w.pioneer_land(id));
    w.ros2_rtl = (id: string) => direct(id, () => w.pioneer2_rtl(id));
    w.ros2_go_to = (id: string, x: number, y: number, z: number, yawRad: number | null, time: number) =>
        direct(id, () => w.pioneer2_go_to(id, x, y, z, yawRad, time));
    w.ros2_go_global = (id: string, latitude: number, longitude: number, altitude: number, yawRad: number, relative: boolean) =>
        direct(id, () => w.pioneer2_go_global(id, latitude, longitude, altitude, yawRad, relative));
    w.ros2_speed = (id: string, vx: number, vy: number, vz: number, yawRate: number, interval: number, bodyFixed: boolean) =>
        direct(id, () => w.pioneer2_set_manual_speed(id, vx, vy, vz, yawRate, interval, bodyFixed));
    w.ros2_led = (id: string, ledId: number, r: number, g: number, b: number) => direct(id, () => w.pioneer_led_control(id, ledId, r, g, b));
    w.ros2_grab = (id: string, closed: boolean) => direct(id, () => w.pioneer2_grab(id, closed));
    w.ros2_cargo = (id: string, grab: boolean) => direct(id, () => w.pioneer2_cargo(id, grab));
    w.ros2_rc = (id: string, ...channels: number[]) => direct(id, () => w.pioneer_send_rc_channels(id, ...channels));
}
