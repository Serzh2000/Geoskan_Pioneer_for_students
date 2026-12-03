import { drones, ensureDronePythonConnectionSettings } from '../core/state.js';
import { writeVirtualRcFrame } from '../autopilot/rc-input.js';
import { recordLearningEvent } from '../core/learning-journal.js';
import { scriptRunToken } from '../core/script-runs.js';
import { failScriptRun } from '../core/script-failure.js';
import { setDroneCameraView } from './pioneer-js-bridge-camera-render.js';
import { readOpticalFlow } from '../sensors/downward.js';
import { readDownwardRangefinder } from '../sensors/rangefinder.js';
import { markAltitudeObservation } from '../sensors/teaching-navigation.js';
import { vehicleGetState, vehicleSetSpeed, vehicleStart, vehicleStop } from '../vehicles/api.js';
import { beginEventCallbackPhase, isAutopilotFailsafeActive } from '../autopilot/fsm-runtime.js';
import { bodyPlanarToWorld } from '../physics/frames.js';
import {
    applyGoToLocalPointRequest,
    enterLandingProcess,
    enterPreflight,
    enterTakeoffProcess,
    isDroneMovingState,
    recordTickCommand,
    setDroneFsmState,
    withCommandSource
} from '../autopilot/fsm.js';
import { showDronePrintBubble } from '../drone/index.js';
import { log } from '../shared/logging/logger.js';
import { beginDisarmedFall, AIRBORNE_ALTITUDE_EPSILON } from '../physics/events.js';
import { triggerLuaCallback } from '../lua/index.js';
import { shouldDispatchLuaEvent } from '../lua/mission-guard.js';
import { runLuaScript, stopLuaScript } from '../lua/runtime.js';
import { rebootSimulatedBoard } from '../lua/board-boot.js';
import {
    cancelledRuns,
    getDroneOrDefault,
    lastManualSpeedUpdateMs,
    resolvePythonDroneId
} from './runtime-shared.js';
import {
    closeDroneCameraConnection,
    connectDroneCamera,
    disconnectDroneCamera,
    downloadDroneCameraPhoto,
    getDroneCameraCvFrame,
    getDroneCameraFrame,
    isDroneCameraConnected
} from './pioneer-js-bridge-camera.js';
import { installCvRuntimeAPI } from './pioneer-js-bridge-cv.js';
import { installSdk2RuntimeAPI } from './pioneer-sdk2-bridge.js';
import { installRknnRuntimeAPI } from './pioneer-rknn-bridge.js';
import { installRos2RuntimeAPI } from './pioneer-ros2-bridge.js';
import { installSwarmRuntimeAPI } from './pioneer-swarm-bridge.js';
import { droneModelProfile, supportsLanguage } from '../core/drone-models.js';

// Python scripts run synchronously between asyncio yields, same as a Lua chunk between
// coroutine resumes, so a malformed numeric argument must not become NaN and silently
// corrupt drone state/physics; fall back to a safe default instead.
function toFiniteNumber(value: unknown, fallback: number): number {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
}

export function installJsRuntimeAPI() {
    const w = window as any;
    installCvRuntimeAPI(w);
    installSdk2RuntimeAPI(w);
    installRknnRuntimeAPI(w);
    installRos2RuntimeAPI(w);
    installSwarmRuntimeAPI(w);

    w.py_is_cancelled = (id: string) => Boolean(cancelledRuns[id]);
    w.pioneer_input = (promptText: string) => {
        if (typeof window.prompt === 'function') {
            return window.prompt(String(promptText ?? '')) ?? '';
        }
        return '';
    };
    w.pioneer_resolve_drone_id = (
        requestedName: string,
        requestedIp: string,
        requestedPort?: number | string,
        requestedConnectionMethod?: string
    ) => {
        return resolvePythonDroneId(
            String(w.SIM_DRONE_ID || ''),
            requestedName,
            requestedIp,
            requestedPort,
            requestedConnectionMethod
        );
    };
    w.pioneer_get_default_camera_port = (id: string) => {
        const droneId = String(id || w.SIM_DRONE_ID || '');
        const connection = ensureDronePythonConnectionSettings(droneId);
        return Number(connection.cameraPort || 18001);
    };
    w.pioneer_print = (id: string, text: string) => {
        const message = String(text ?? '');
        showDronePrintBubble(id, message);
        log(`[Python print] ${message}`, 'info');
        return null;
    };
    // Каждый вызов pioneer_sdk — отдельная команда: у настоящего SDK arm() и
    // takeoff() ждут подтверждения от дрона, и две команды подряд физически
    // не могут прийти «в одном тике». Без этого официальный manual_speed.py
    // (arm(); takeoff() подряд) падал бы в симуляторе на проверке
    // одновременных команд. Так же поступает внешний мост (external-bridge-runtime.ts).
    const pythonCommand = <T>(d: ReturnType<typeof getDroneOrDefault>, run: () => T): T => {
        beginEventCallbackPhase(d);
        return withCommandSource(d, 'python', run);
    };

    w.pioneer_arm = (id: string) => {
        if (w.py_is_cancelled(id)) throw new Error('PYTHON_CANCELLED');
        const d = getDroneOrDefault(id);
        return pythonCommand(d, () => {
            recordTickCommand(d, 'preflight');
            const ok = enterPreflight(d);
            if (ok) {
                if (shouldDispatchLuaEvent(d, 11)) triggerLuaCallback(id, 11);
            }
            return ok;
        });
    };

    w.pioneer_disarm = (id: string) => {
        if (w.py_is_cancelled(id)) throw new Error('PYTHON_CANCELLED');
        const d = getDroneOrDefault(id);
        if (d.pos.z > AIRBORNE_ALTITUDE_EPSILON) {
            beginDisarmedFall(d, id, 'pioneer.disarm() в воздухе');
        } else {
            setDroneFsmState(d, 'IDLE');
            d.pendingLocalPoint = false;
            d.pendingLocalPointSource = null;
            d.pendingLocalPointTarget = null;
            d.pointReachedFlag = false;
            d.vel = { x: 0, y: 0, z: 0 };
            d.target_pos = { ...d.pos, z: 0 };
            d.target_alt = 0;
        }
        return true;
    };

    w.pioneer_takeoff = (id: string) => {
        if (w.py_is_cancelled(id)) throw new Error('PYTHON_CANCELLED');
        const d = getDroneOrDefault(id);
        return pythonCommand(d, () => {
            recordTickCommand(d, 'takeoff');
            return enterTakeoffProcess(d);
        });
    };

    w.pioneer_land = (id: string) => {
        if (w.py_is_cancelled(id)) throw new Error('PYTHON_CANCELLED');
        const d = getDroneOrDefault(id);
        return pythonCommand(d, () => {
            recordTickCommand(d, 'landing');
            return enterLandingProcess(d);
        });
    };

    w.pioneer_go_to_local_point = (id: string, x: unknown, y: unknown, z: unknown, yaw: unknown) => {
        if (w.py_is_cancelled(id)) throw new Error('PYTHON_CANCELLED');
        const d = getDroneOrDefault(id);
        // Координаты сцены, как у get_local_position_lps() и Ctrl+ЛКМ.
        const tx = x == null ? d.pos.x : toFiniteNumber(x, 0);
        const ty = y == null ? d.pos.y : toFiniteNumber(y, 0);
        const tz = z == null ? d.pos.z : toFiniteNumber(z, 0);
        const yawm = yaw == null ? d.target_yaw : toFiniteNumber(yaw, d.target_yaw);

        return pythonCommand(d, () => applyGoToLocalPointRequest(d, { x: tx, y: ty, z: tz }, { yaw: yawm }));
    };

    // go_to_local_point_body_fixed: смещение от текущего положения в осях
    // дрона. pioneer_sdk переводит (x, y, z) в BODY_FRD как y — вперёд, x —
    // вправо, z — вверх (aruco_flight.py: vy > 0 — к маркеру), а курс —
    // поворот от текущего. Раньше здесь летели в абсолютную точку.
    w.pioneer_go_to_local_point_body_fixed = (id: string, x: unknown, y: unknown, z: unknown, yaw: unknown) => {
        if (w.py_is_cancelled(id)) throw new Error('PYTHON_CANCELLED');
        const d = getDroneOrDefault(id);
        const shift = bodyPlanarToWorld(toFiniteNumber(x, 0), toFiniteNumber(y, 0), d.orientation.yaw);
        const target = { x: d.pos.x + shift.x, y: d.pos.y + shift.y, z: d.pos.z + toFiniteNumber(z, 0) };
        const targetYaw = d.target_yaw + toFiniteNumber(yaw, 0);
        return pythonCommand(d, () => applyGoToLocalPointRequest(d, target, { yaw: targetYaw }));
    };

    w.pioneer_point_reached = (id: string) => {
        if (w.py_is_cancelled(id)) throw new Error('PYTHON_CANCELLED');
        const d = getDroneOrDefault(id);
        const val = Boolean(d.pointReachedFlag);
        d.pointReachedFlag = false;
        return val;
    };

    const MANUAL_SPEED_TIMEOUT_MS = 500;
    w.pioneer_set_manual_speed = (id: string, vx: unknown, vy: unknown, vz: unknown, yaw_rate: unknown) => {
        if (w.py_is_cancelled(id)) throw new Error('PYTHON_CANCELLED');
        const d = getDroneOrDefault(id);
        if (d.fsmState === 'IDLE' || d.fsmState === 'PREFLIGHT' || d.fsmState === 'LANDING_PROCESS' || isAutopilotFailsafeActive(d)) {
            return false;
        }
        const now = performance.now();
        const last = lastManualSpeedUpdateMs[id];
        const dt = last ? Math.min(0.1, (now - last) / 1000) : 0.05;
        lastManualSpeedUpdateMs[id] = now;

        const vxn = toFiniteNumber(vx, 0);
        const vyn = toFiniteNumber(vy, 0);
        const vzn = toFiniteNumber(vz, 0);
        const yrn = toFiniteNumber(yaw_rate, 0);

        setDroneFsmState(d, isDroneMovingState(d) ? 'FLYING_MOVING' : 'FLYING_HOVER');
        d.pendingLocalPoint = false;
        d.pendingLocalPointSource = null;
        d.pendingLocalPointTarget = null;
        // A velocity command, not a nudge of the target point: the autopilot
        // tracks this speed until commands stop arriving for 0.5 s, then holds
        // position (physics/flight-update.ts). Previously target_pos moved by
        // v*dt, which capped real speed at a fraction of what was asked.
        d.manualVelocity = { x: vxn, y: vyn, z: vzn, expiresAt: now + MANUAL_SPEED_TIMEOUT_MS };
        recordLearningEvent(id, { kind: 'velocity', time: d.current_time, velocity: { x: vxn, y: vyn, z: vzn }, pos: { ...d.pos }, yaw: d.orientation.yaw });
        d.target_pos = { ...d.pos };
        d.target_yaw = d.target_yaw + yrn * dt;
        d.pointReachedFlag = false;
        return true;
    };

    // Скорость в осях дрона (vx — вправо, vy — вперёд, как у
    // go_to_local_point_body_fixed) переводится в мировые оси. Раньше она
    // шла в мир без поворота.
    w.pioneer_set_manual_speed_body_fixed = (id: string, vx: unknown, vy: unknown, vz: unknown, yaw_rate: unknown) => {
        if (w.py_is_cancelled(id)) throw new Error('PYTHON_CANCELLED');
        const d = getDroneOrDefault(id);
        const world = bodyPlanarToWorld(toFiniteNumber(vx, 0), toFiniteNumber(vy, 0), d.orientation.yaw);
        return w.pioneer_set_manual_speed(id, world.x, world.y, vz, yaw_rate);
    };

    w.pioneer_get_local_position_lps = (id: string) => {
        if (w.py_is_cancelled(id)) throw new Error('PYTHON_CANCELLED');
        const d = getDroneOrDefault(id);
        recordLearningEvent(id, { kind: 'position', time: d.current_time, pos: { ...d.pos }, yaw: d.orientation.yaw });
        return [d.pos.x, d.pos.y, d.pos.z];
    };

    w.pioneer_get_dist_sensor_data = (id: string) => {
        if (w.py_is_cancelled(id)) throw new Error('PYTHON_CANCELLED');
        const d = getDroneOrDefault(id);
        const { meters } = readDownwardRangefinder(d);
        markAltitudeObservation(d, 'laser');
        recordLearningEvent(id, { kind: 'range', time: d.current_time, value: meters ?? 0, pos: { ...d.pos } });
        return meters;
    };

    w.pioneer_get_optical_range = (id: string) => {
        if (w.py_is_cancelled(id)) throw new Error('PYTHON_CANCELLED');
        const reading = readOpticalFlow(getDroneOrDefault(id));
        return reading.quality > 0 ? reading.range : null;
    };

    w.pioneer_get_optical_flow = (id: string) => {
        if (w.py_is_cancelled(id)) throw new Error('PYTHON_CANCELLED');
        const reading = readOpticalFlow(getDroneOrDefault(id));
        return [reading.flowX, reading.flowY, reading.quality];
    };

    // Simulator-only scenario API: cars and trains on the scene, by name.
    // Errors come back as [false, message] so Python can raise its own exception.
    const vehicleCall = <T>(run: () => T) => {
        try {
            return [true, run()];
        } catch (error) {
            return [false, error instanceof Error ? error.message : String(error)];
        }
    };
    w.pioneer_vehicle_start = (name: string) => vehicleCall(() => vehicleStart(name));
    w.pioneer_vehicle_stop = (name: string) => vehicleCall(() => vehicleStop(name));
    w.pioneer_vehicle_set_speed = (name: string, speed: number) => vehicleCall(() => vehicleSetSpeed(name, speed));
    w.pioneer_vehicle_state = (name: string) => vehicleCall(() => {
        const s = vehicleGetState(name);
        return [s.name, s.kind, s.x, s.y, s.z, s.heading, s.speed, s.moving, s.markerId];
    });

    // Курс в радианах, как VISION_POSITION_ESTIMATE.yaw у pioneer_sdk.get_yaw().
    w.pioneer_get_yaw = (id: string) => {
        if (w.py_is_cancelled(id)) throw new Error('PYTHON_CANCELLED');
        return getDroneOrDefault(id).orientation.yaw;
    };

    // pioneer_sdk.cargo_set(): реле захвата — тот же магнит, что Lua включает
    // через Gpio (lua/hardware/io.ts).
    w.pioneer_cargo_set = (id: string, grab: unknown) => {
        if (w.py_is_cancelled(id)) throw new Error('PYTHON_CANCELLED');
        getDroneOrDefault(id).magnetGripper.active = Boolean(grab);
        return true;
    };

    w.pioneer_get_battery_status = (id: string) => {
        if (w.py_is_cancelled(id)) throw new Error('PYTHON_CANCELLED');
        const d = getDroneOrDefault(id);
        return d.batteryVoltage;
    };

    w.pioneer_get_autopilot_state = (id: string) => {
        if (w.py_is_cancelled(id)) throw new Error('PYTHON_CANCELLED');
        const d = getDroneOrDefault(id);
        switch (d.fsmState) {
            case 'PREFLIGHT': return 'ARMED';
            case 'TAKEOFF_PROCESS': return 'TAKEOFF';
            case 'FLYING_HOVER':
            case 'FLYING_MOVING': return 'MISSION';
            case 'LANDING_PROCESS': return 'LANDING';
            case 'IDLE': return 'DISARMED';
            default: return d.status === 'CRASHED' ? 'ROOT' : d.status;
        }
    };

    w.pioneer_led_control = (id: string, led_id: unknown, r: unknown, g: unknown, b: unknown) => {
        if (w.py_is_cancelled(id)) throw new Error('PYTHON_CANCELLED');
        const d = getDroneOrDefault(id);
        const ledId = toFiniteNumber(led_id, -1);
        const rn = toFiniteNumber(r, 0);
        const gn = toFiniteNumber(g, 0);
        const bn = toFiniteNumber(b, 0);
        if (ledId === 255) {
            for (let i = 0; i < d.leds.length; i += 1) {
                d.leds[i] = { r: rn, g: gn, b: bn, w: 0 };
                recordLearningEvent(d.id, { kind: 'led', time: d.current_time, ledId: i, color: d.leds[i] });
            }
            return true;
        }
        if (Number.isInteger(ledId) && ledId >= 0 && ledId < Math.min(droneModelProfile(d.model).ledCount, d.leds.length)) {
            d.leds[ledId] = { r: rn, g: gn, b: bn, w: 0 };
            recordLearningEvent(d.id, { kind: 'led', time: d.current_time, ledId, color: d.leds[ledId] });
            return true;
        }
        return false;
    };

    w.pioneer_send_rc_channels = (
        id: string,
        channel_1: unknown,
        channel_2: unknown,
        channel_3: unknown,
        channel_4: unknown,
        channel_5: unknown,
        channel_6: unknown,
        channel_7: unknown,
        channel_8: unknown
    ) => {
        if (w.py_is_cancelled(id)) throw new Error('PYTHON_CANCELLED');
        const d = drones[id];
        if (!d) return false;
        const nextValues = [channel_1, channel_2, channel_3, channel_4, channel_5, channel_6, channel_7, channel_8];
        writeVirtualRcFrame(d, nextValues);
        return true;
    };

    w.pioneer_lua_script_control = (id: string, command: unknown) => {
        if (w.py_is_cancelled(id)) throw new Error('PYTHON_CANCELLED');
        const droneId = String(id || w.SIM_DRONE_ID || '');
        const drone = drones[droneId];
        if (!drone || !supportsLanguage(drone.model, 'lua')) return false;
        const action = String(command ?? '').trim().toLowerCase();
        if (action === 'start') {
            if (!drone.uploadedLuaScript?.trim()) return false;
            try {
                runLuaScript(drone.id, drone.uploadedLuaScript);
                return Boolean(scriptRunToken(drone, 'lua'));
            } catch (error) {
                failScriptRun(drone, 'lua', error);
                return false;
            }
        }
        if (action === 'stop') {
            stopLuaScript(drone.id);
            return true;
        }
        return false;
    };

    // pioneer_sdk.lua_script_upload(): скрипт записывается в память дрона; запускает его lua_script_control('Start').
    w.pioneer_lua_script_upload = (id: string, source: unknown) => {
        if (w.py_is_cancelled(id)) throw new Error('PYTHON_CANCELLED');
        const drone = drones[id];
        if (!drone || !supportsLanguage(drone.model, 'lua')) return false;
        drone.uploadedLuaScript = String(source ?? '');
        return true;
    };

    w.pioneer_reboot_board = (id: string) => {
        if (w.py_is_cancelled(id)) throw new Error('PYTHON_CANCELLED');
        const drone = drones[id];
        return !!drone && rebootSimulatedBoard(drone);
    };

    w.pioneer_close_connection = (id: string) => {
        if (w.py_is_cancelled(id)) throw new Error('PYTHON_CANCELLED');
        return closeDroneCameraConnection(id);
    };

    w.pioneer_camera_connect = (id: string) => {
        if (w.py_is_cancelled(id)) throw new Error('PYTHON_CANCELLED');
        return connectDroneCamera(id);
    };
    w.pioneer_camera_set_view = (id: string, view: string) => setDroneCameraView(id, view);

    w.pioneer_camera_disconnect = (id: string) => {
        if (w.py_is_cancelled(id)) throw new Error('PYTHON_CANCELLED');
        return disconnectDroneCamera(id);
    };

    w.pioneer_camera_connected = (id: string) => {
        if (w.py_is_cancelled(id)) throw new Error('PYTHON_CANCELLED');
        return isDroneCameraConnected(id);
    };

    w.pioneer_camera_get_frame = (id: string) => {
        if (w.py_is_cancelled(id)) throw new Error('PYTHON_CANCELLED');
        return getDroneCameraFrame(id);
    };

    w.pioneer_camera_get_cv_frame = (id: string) => {
        if (w.py_is_cancelled(id)) throw new Error('PYTHON_CANCELLED');
        return getDroneCameraCvFrame(id);
    };

    // Скачивание снимка (блок «Сделать снимок», Python-таргет). Отдельная
    // функция моста, а не метод класса Camera в prelude: у настоящего
    // pioneer_sdk такого метода нет, и выдумывать его — значит учить ученика
    // несуществующему API.
    w.pioneer_camera_save_photo = (id: string) => {
        if (w.py_is_cancelled(id)) throw new Error('PYTHON_CANCELLED');
        return downloadDroneCameraPhoto(id);
    };
}
