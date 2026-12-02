import {
    DEFAULT_LUA_SCRIPT,
    DEFAULT_PYTHON_SCRIPT
} from './state-types.js';
import { DEFAULT_DRONE_MODEL, type DroneModelId } from './drone-models.js';
import type {
    DroneState,
    LuaDiagnosticsState,
    PioneerConnectionSettings
} from './state-types.js';

const BATTERY_CAPACITY_MAH = 1800;
const BATTERY_FULL_VOLTAGE = 8.4;

export function createDefaultPioneerConnectionSettings(): PioneerConnectionSettings {
    return {
        executionTarget: 'browser',
        simulator: false,
        allowExternalBridge: false,
        name: 'pioneer',
        ip: '192.168.4.1',
        mavlinkPort: 8001,
        cameraPort: 18001,
        connectionMethod: 'udpout',
        device: '/dev/serial0',
        baud: 115200,
        logger: true,
        logConnection: true,
        pythonExecutable: 'python'
    };
}

export function createEmptyLuaDiagnosticsState(): LuaDiagnosticsState {
    return {
        currentPhase: null,
        recentLogs: [],
        recentApiCalls: [],
        fsmTransitions: [],
        lastErrorStack: null,
        lastFailureReason: null,
        lastFailureDetails: []
    };
}

export function createDroneRecord(
    id: string,
    name: string,
    x: number = 0,
    y: number = 0,
    z: number = 0,
    model: DroneModelId = DEFAULT_DRONE_MODEL
): DroneState {
    return {
        id,
        name,
        model,
        running: false,
        luaHasEventCallback: false,
        luaHandlesEnginesStarted: false,
        luaHandlesPointReached: false,
        luaMissionCommandsAcceptedWithoutCallback: 0,
        luaMissingCallbackNoticeShown: false,
        current_time: 0,
        pos: { x, y, z },
        vel: { x: 0, y: 0, z: 0 },
        accel: { x: 0, y: 0, z: 9.81 },
        gyro: { x: 0, y: 0, z: 0 },
        orientation: { roll: 0, pitch: 0, yaw: 0 },
        battery: 100,
        batteryVoltage: BATTERY_FULL_VOLTAGE,
        batteryCurrent: 0,
        batteryTerminalVoltage: BATTERY_FULL_VOLTAGE,
        escTemperature: 25,
        batteryChargeMah: BATTERY_CAPACITY_MAH,
        batteryChargeEstimateErrorMah: 0,
        batteryLowVoltage1Notified: false,
        batteryLowVoltage2Notified: false,
        batteryDepletedNotified: false,
        missionRcOverrideNoticeShown: false,
        status: 'IDLE',
        fsmState: 'IDLE',
        flightMode: 'AUTO',
        rcChannels: [1500, 1500, 1000, 1500, 1000, 1000, 1000, 1000],
        previousRcArmActive: null,
        rcRearmBlocked: false,
        magnetGripper: {
            active: false,
            attachedObjectId: null
        },
        target_alt: z,
        target_pos: { x, y, z },
        target_yaw: 0,
        pendingLocalPoint: false,
        pendingLocalPointSource: null,
        pendingLocalPointTarget: null,
        timedGoTo: null,
        pointReachedFlag: false,
        traceSampleAccumulator: 0,
        command_queue: [],
        preflightDeadlineMs: null,
        currentCommandSource: null,
        lastAcceptedGoToTickMs: null,
        tickCommandSignature: null,
        timers: [],
        leds: Array.from({ length: 29 }, () => ({ r: 0, g: 0, b: 0, w: 0 })),
        script: DEFAULT_LUA_SCRIPT,
        pythonScript: DEFAULT_PYTHON_SCRIPT,
        pythonConnection: createDefaultPioneerConnectionSettings(),
        printBubbleText: '',
        printBubbleUntil: 0,
        luaState: null,
        luaDiagnostics: createEmptyLuaDiagnosticsState()
    };
}

export function resetDroneRuntimeState(drone: DroneState) {
    drone.running = false;
    drone.pendingLuaBoot = undefined;
    drone.luaHasEventCallback = false;
    drone.luaHandlesEnginesStarted = false;
    drone.luaHandlesPointReached = false;
    drone.luaMissionCommandsAcceptedWithoutCallback = 0;
    drone.luaMissingCallbackNoticeShown = false;
    drone.current_time = 0;
    drone.vel = { x: 0, y: 0, z: 0 };
    drone.accel = { x: 0, y: 0, z: 9.81 };
    drone.gyro = { x: 0, y: 0, z: 0 };
    drone.battery = 100;
    drone.batteryVoltage = BATTERY_FULL_VOLTAGE;
    drone.batteryCurrent = 0;
    drone.batteryTerminalVoltage = BATTERY_FULL_VOLTAGE;
    drone.escTemperature = 25;
    drone.batteryChargeMah = BATTERY_CAPACITY_MAH;
    drone.batteryChargeEstimateErrorMah = 0;
    drone.batteryLowVoltage1Notified = false;
    drone.batteryLowVoltage2Notified = false;
    drone.batteryDepletedNotified = false;
    drone.missionRcOverrideNoticeShown = false;
    drone.status = 'IDLE';
    drone.fsmState = 'IDLE';
    drone.command_queue = [];
    drone.preflightDeadlineMs = null;
    drone.currentCommandSource = null;
    drone.lastAcceptedGoToTickMs = null;
    drone.tickCommandSignature = null;
    drone.timers = [];
    drone.leds = Array.from({ length: 29 }, () => ({ r: 0, g: 0, b: 0, w: 0 }));
    drone.rcChannels = [1500, 1500, 1000, 1500, 1000, 1000, 1000, 1000];
    drone.previousRcArmActive = null;
    drone.rcRearmBlocked = false;
    drone.magnetGripper.active = false;
    drone.magnetGripper.attachedObjectId = null;
    drone.pendingLocalPoint = false;
    drone.pendingLocalPointSource = null;
    drone.pendingLocalPointTarget = null;
    drone.timedGoTo = null;
    drone.verticalController = undefined;
    drone.liftoffZ = null;
    drone.pointReachedFlag = false;
    drone.traceSampleAccumulator = 0;
    drone.printBubbleText = '';
    drone.printBubbleUntil = 0;
    drone.luaDiagnostics = createEmptyLuaDiagnosticsState();
}
