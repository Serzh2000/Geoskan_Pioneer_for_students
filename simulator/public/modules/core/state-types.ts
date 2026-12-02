export interface Vector3 { x: number; y: number; z: number; }
export interface Orientation { roll: number; pitch: number; yaw: number; }
export interface LedColor { r: number; g: number; b: number; w: number; }
export type PythonExecutionTarget = 'browser' | 'local';
export type PioneerConnectionMethod = 'udpin' | 'udpout' | 'serial';
export interface PioneerConnectionSettings {
    executionTarget: PythonExecutionTarget;
    simulator: boolean;
    allowExternalBridge: boolean;
    name: string;
    ip: string;
    mavlinkPort: number;
    cameraPort: number;
    connectionMethod: PioneerConnectionMethod;
    device: string;
    baud: number;
    logger: boolean;
    logConnection: boolean;
    pythonExecutable: string;
}
export type DroneFsmState =
    | 'IDLE'
    | 'PREFLIGHT'
    | 'TAKEOFF_PROCESS'
    | 'FLYING_HOVER'
    | 'FLYING_MOVING'
    | 'LANDING_PROCESS';

export type CommandSource = 'direct' | 'timer' | 'python';

export type TickFlightCommand = 'preflight' | 'takeoff' | 'goToLocalPoint' | 'landing';

export interface TickCommandSignature {
    tickMs: number;
    commands: TickFlightCommand[];
}

export interface QueuedMceCommand {
    commandId: number;
    issuedAtMs: number;
    source: CommandSource;
}

export interface TimerTask {
    trigger_time: number;
    one_shot: boolean;
    running: boolean;
    callback_ref?: number;
    resume_thread?: any;
    kind?: 'callback' | 'sleep';
    period?: number;
    next_trigger?: number;
    sourceState?: DroneFsmState;
}

export type LuaDiagnosticLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LuaRuntimeLogEntry {
    timeMs: number;
    level: LuaDiagnosticLevel;
    scope: string;
    message: string;
    location?: string | null;
}

export interface LuaApiCallRecord {
    timeMs: number;
    api: string;
    location: string;
    argumentsText: string;
    fsmState: DroneFsmState;
    commandSource: CommandSource | 'system';
}

export interface LuaFsmTransitionRecord {
    timeMs: number;
    from: DroneFsmState;
    to: DroneFsmState;
    reason: string;
    source: CommandSource | 'system';
}

export interface LuaDiagnosticsState {
    currentPhase: string | null;
    recentLogs: LuaRuntimeLogEntry[];
    recentApiCalls: LuaApiCallRecord[];
    fsmTransitions: LuaFsmTransitionRecord[];
    lastErrorStack: string | null;
    lastFailureReason: string | null;
    lastFailureDetails: string[];
}

export type GamepadInputRef = `a${number}` | `b${number}`;

export interface AuxChannelRange {
    min: number;
    max: number;
    center?: number;
}

export type FlightMode = 'AUTO' | 'LOITER' | 'ALTHOLD' | 'STABILIZE' | 'HEADLESS' | 'OPTICAL_FLOW';

import type { DroneModelId, PythonSdkId } from './drone-models.js';

export interface DroneState {
    id: string;
    name: string;
    /** Модель дрона (core/drone-models.ts): внешний вид, языки, Python-библиотека. */
    model: DroneModelId;
    /**
     * Python-библиотека дрона, выбранная вместе с языком. Не задана - библиотека модели по
     * умолчанию; у Базового можно выбрать pioneer_sdk2 (нужна Radxa Zero 3W). См. droneSdk().
     */
    pythonSdk?: PythonSdkId;
    running: boolean;
    luaHasEventCallback: boolean;
    /** True when the current script explicitly consumes Ev.ENGINES_STARTED. */
    luaHandlesEnginesStarted: boolean;
    /** True when the current script explicitly consumes Ev.POINT_REACHED. */
    luaHandlesPointReached: boolean;
    luaMissionCommandsAcceptedWithoutCallback: number;
    luaMissingCallbackNoticeShown: boolean;
    current_time: number;
    pos: Vector3;
    vel: Vector3;
    accel: Vector3;
    gyro: Vector3;
    orientation: Orientation;
    battery: number;
    batteryVoltage: number;
    batteryCurrent: number;
    batteryTerminalVoltage: number;
    escTemperature: number;
    batteryChargeMah: number;
    batteryChargeEstimateErrorMah: number;
    batteryLowVoltage1Notified: boolean;
    batteryLowVoltage2Notified: boolean;
    batteryDepletedNotified: boolean;
    missionRcOverrideNoticeShown: boolean;
    status: string;
    fsmState: DroneFsmState;
    flightMode: FlightMode;
    rcChannels: number[];
    previousRcArmActive: boolean | null;
    rcRearmBlocked: boolean;
    magnetGripper: {
        active: boolean;
        attachedObjectId: string | null;
    };
    target_alt: number;
    target_pos: Vector3;
    target_yaw: number;
    /**
     * Velocity setpoint from set_manual_speed (m/s, world frame), valid until
     * expiresAt (performance.now() ms). While fresh, the autopilot tracks this
     * velocity instead of target_pos - like the real Pioneer's speed setpoints.
     */
    manualVelocity?: {
        x: number;
        y: number;
        z: number;
        expiresAt: number;
        /** pioneer_sdk2: поворот, рад/с, всё время действия команды. */
        yawRate?: number;
    } | null;
    /** Высота опоры, с которой начался последний взлёт (physics/events.ts: опора - не препятствие). */
    liftoffZ?: number | null;
    pendingLocalPoint?: boolean;
    pendingLocalPointSource?: CommandSource | null;
    pendingLocalPointTarget?: Vector3 | null;
    /**
     * ap.goToLocalPoint(x, y, z, time): the flight to `to` takes `duration`
     * seconds of sim time. `from`/`startTime` are taken on the first autopilot
     * step of the flight (a goto queued during takeoff starts later).
     */
    timedGoTo?: { to: Vector3; duration: number; from: Vector3 | null; startTime: number | null } | null;
    verticalController?: {
        phase: DroneFsmState | 'LANDING_APPROACH' | 'TIMED_WAYPOINT' | 'VELOCITY_COMMAND';
        integralGain: number;
        integral: number;
    };
    pointReachedFlag?: boolean;
    traceSampleAccumulator: number;
    command_queue: QueuedMceCommand[];
    preflightDeadlineMs: number | null;
    currentCommandSource: CommandSource | null;
    lastAcceptedGoToTickMs: number | null;
    tickCommandSignature: TickCommandSignature | null;
    timers: TimerTask[];
    leds: LedColor[];
    script: string;
    uploadedLuaScript?: string;
    pendingLuaBoot?: { at: number };
    pythonScript: string;
    pythonConnection: PioneerConnectionSettings;
    printBubbleText: string;
    printBubbleUntil: number;
    luaState: any;
    luaDiagnostics: LuaDiagnosticsState;
}

export type ScriptLanguage = 'lua' | 'python';

export const DEFAULT_LUA_SCRIPT = [
    '-- Pioneer Lua Script',
    '',
    'ap.push(Ev.MCE_PREFLIGHT)',
    'Timer.callLater(0.5, function()',
    '    ap.push(Ev.MCE_TAKEOFF)',
    'end)'
].join('\n');

export const DEFAULT_PYTHON_SCRIPT = [
    '# Pioneer Python Script',
    'from pioneer_sdk import Pioneer',
    'import time',
    '',
    'pioneer = Pioneer()',
    '',
    'pioneer.arm()',
    'pioneer.takeoff()',
    '',
    'time.sleep(3)',
    '',
    'pioneer.go_to_local_point(x=1, y=1, z=1)',
    'while not pioneer.point_reached():',
    '    time.sleep(0.05)',
    '',
    'time.sleep(2)',
    '',
    'pioneer.land()',
    'pioneer.close_connection()'
].join('\n');

/** Шаблон программы для Пионера Мини 2: pioneer_sdk2, команды ждут события сами. */
export const DEFAULT_SDK2_PYTHON_SCRIPT = [
    '# Пионер Мини 2: программа выполняется на борту дрона',
    'from pioneer_sdk2 import Pioneer',
    'import time',
    '',
    'pioneer = Pioneer()',
    '',
    'pioneer.arm()        # ждёт запуска моторов',
    'pioneer.takeoff()    # ждёт окончания взлёта',
    '',
    '# Курс yaw - в градусах',
    'pioneer.go_to_local_point(x=1, y=1, z=1, yaw=0)',
    'while not pioneer.point_reached():',
    '    time.sleep(0.05)',
    '',
    'pioneer.land()       # ждёт посадки',
    'pioneer.close_connection()'
].join('\n');
