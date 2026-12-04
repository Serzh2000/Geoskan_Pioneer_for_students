import { clamp } from '../shared/math.js';

export const TEACHING_MAX_ALTITUDE_M = 120;
export const VOLTAGE_DIVIDER_RATIO = 6.6;

type ParameterRule = {
    key: string;
    initial: number;
    min: number;
    max: number;
    integer: boolean;
};

function parameter(key: string, initial: number, min: number, max: number, integer = false): ParameterRule {
    return { key, initial, min, max, integer };
}

// The UI and the per-drone SDK overrides go through the same normalization.
const schema = {
    manual: {
        attScale: parameter('Copter_man_attScale', 0.25, 0.05, 4),
        velScale: parameter('Copter_man_velScale', 0.5, 0.1, 5),
        vzScale: parameter('Copter_man_vzScale', 0.5, 0.1, 5),
        yawScale: parameter('Copter_man_yawScale', 3, 0, 10),
        throttleMode: parameter('Copter_throttleMode', 1, 0, 1, true),
        rcMode0: parameter('Copter_man_rcMode0', 3, 0, 7, true),
        rcMode1: parameter('Copter_man_rcMode1', 2, 0, 7, true),
        rcMode2: parameter('Copter_man_rcMode2', 1, 0, 7, true),
        virtualRcSource: parameter('SensorMux_rc', 0, 0, 255, true)
    },
    mission: {
        aMax: parameter('Copter_pos_aMax', 1, 0.1, 10),
        vMax: parameter('Copter_pos_vMax', 0.4, 0.05, 10),
        vUp: parameter('Copter_pos_vUp', 0.5, 0.05, 10),
        vDown: parameter('Copter_pos_vDown', 0.5, 0.05, 10),
        vTakeoff: parameter('Copter_pos_vTakeoff', 0.3, 0.05, 10),
        vLanding: parameter('Copter_pos_vLanding', 0.3, 0.05, 10),
        positionK: parameter('Copter_pos_k', 1, 0, 10),
        vDesc: parameter('Copter_pos_vDesc', 0.4, 0, 10),
        maxAttitude: parameter('Copter_pos_maxAttitude', 0.3, 0, Math.PI / 2),
        maxError: parameter('Copter_pos_maxError', 2, 0, 10000),
        positionFeedForward: parameter('Copter_pos_ff0', 1, 0, 5),
        velocityFeedForward: parameter('Copter_pos_ff1', 0, 0, 5),
        accelerationFeedForward: parameter('Copter_pos_ff2', 0, 0, 5),
        navMaxRoll: parameter('Flight_com_navMaxRoll', 40, 0, 90),
        navMaxPitch: parameter('Flight_com_navMaxPitch', 40, 0, 90),
        navMinPitch: parameter('Flight_com_navMinPitch', -40, -90, 0),
        maxAltitude: parameter('Flight_com_maxAltitude', TEACHING_MAX_ALTITUDE_M, 0, 10000),
        flightRadius: parameter('Flight_com_flyAreaSize', 100, 0, 100000),
        landingAlt: parameter('Flight_com_landingAlt', 0.3, 0, 20),
        takeoffAlt: parameter('Flight_com_takeoffAlt', 0.4, 0.1, 20),
        navSystem: parameter('Flight_com_navSystem', 2, 0, 2, true)
    },
    failsafe: {
        engineMaxTemperature: parameter('Flight_com_engineMaxT', 120, 0, 250),
        landingVol: parameter('Flight_com_landingVol', 6.8, 0, 12),
        rtlVoltage: parameter('Flight_com_rtlVoltage', -1, -1, 12),
        rtlCharge: parameter('Flight_com_rtlCharge', 0, 0, 100),
        autoFlightT: parameter('Flight_com_autoFlightT', 3600, 0, 86400),
        flyWithoutRc: parameter('Copter_flyWithoutRc', 1, 0, 1, true),
        immedLand: parameter('Flight_com_immedLand', 0, 0, 1, true),
        landAtHome: parameter('Flight_com_landAtHome', 0, 0, 1, true),
        homeAlt: parameter('Flight_com_homeAlt', 0.5, 0, 20),
        rtlAltMode: parameter('Flight_com_rtlAltMode', 0, 0, 1, true),
        descentThreshold: parameter('Flight_com_descThr', 5, 0, 1000),
        returnAlt: parameter('Flight_com_returnAlt', 0, 0, 50)
    },
    tuning: {
        xyRateKi: parameter('Copter_xyRate_ki', 20, 0, 1000),
        xyRateKp: parameter('Copter_xyRate_kp', 0.07, 0, 10),
        xyRateBandwidth: parameter('Copter_xyRate_wc', 20, 0, 200),
        xyRateLimitGain: parameter('Copter_xyRate_rateK', 0, 0, 100),
        xyRateLimit: parameter('Copter_xyRate_rateLim', 2, 0, 20),
        yawHeadingGain: parameter('Copter_zRate_p', 3, 0, 20),
        yawOutputGain: parameter('Copter_zRate_kp', 6, 0, 30),
        yawBandwidth: parameter('Copter_zRate_wc', 10, 0, 200)
    },
    altitude: {
        p: parameter('Copter_alt_p', 0.4, 0, 5),
        i: parameter('Copter_alt_i', 0.4, 0, 20),
        b: parameter('Copter_alt_b', 0.5, 0, 1),
        maxThrottleRate: parameter('Copter_alt_maxDelta', 10, 0, 100),
        takeoffRampSamples: parameter('Copter_throttleRampCnt', 0, 0, 2500, true)
    },
    landing: {
        offHeight: parameter('Copter_offHeight', 0.1, 0, 5),
        touchTimeoutMs: parameter('Copter_touchTimeout', 500, 0, 10000)
    },
    throttleLimit: {
        lowThrottle: parameter('Copter_thrLimit_thr0', 1, 0, 1),
        highThrottle: parameter('Copter_thrLimit_thr1', 1, 0, 1),
        lowVoltage: parameter('Copter_thrLimit_v0', 0, 0, 100),
        highVoltage: parameter('Copter_thrLimit_v1', 0, 0, 100)
    },
    motors: {
        minPwm: parameter('Copter_minPwm', 0.12, 0, 1),
        useStallGuard: parameter('Copter_useStallGuard', 1, 0, 1, true),
        motorCheckTime: parameter('Copter_motorCheckTime', 10, 0, 60),
        startRpmMax: parameter('Copter_startRpmMax', 3500, 0, 100000),
        startRpmMin: parameter('Copter_startRpmMin', 2000, 0, 100000),
        startRpmSigma: parameter('Copter_startRpmSigma', 100, 0, 100000),
        stallRpm: parameter('Copter_stallRpm', 20000, 0, 100000),
        maxTakeoffAng: parameter('Copter_maxTakeoffAng', 30, 0, 180)
    },
    sensors: {
        altMinHeight: parameter('Copter_alt_minHeight', 0, 0, 100),
        flowMaxHeight: parameter('Copter_optFlow_maxHeight', 8, 0, 1000),
        minFlowQuality: parameter('PMW3901_squalMinThreshold', 0, 0, 255, true),
        flowScale: parameter('Copter_optFlow_scale', 0.048, 0, 100),
        flowBandwidth: parameter('Copter_optFlow_bandwidth', 1.5, 0, 100),
        compassRate: parameter('Sensors_rates_compass', 100, 0, 1000),
        compassOffsetX: parameter('Offsets_mag1_xOffset', 0, -32, 32),
        compassOffsetY: parameter('Offsets_mag1_yOffset', 0, -32, 32),
        compassOffsetZ: parameter('Offsets_mag1_zOffset', 0, -32, 32),
        gpsRate: parameter('Sensors_rates_gps', 5, 0, 1000),
        basicGnssBoard: parameter('BoardPioneer_modules_gnss', 1, 0, 1, true)
    },
    barometer: {
        sampleRate: parameter('Sensors_rates_baro', 50, 0, 1000),
        calibrationDelayMs: parameter('Sensors_pressure_delay', 1000, 0, 60000, true),
        calibrationSamples: parameter('Sensors_pressure_samples', 64, 1, 4096, true),
        pressureFiltering: parameter('Sensors_pressure_filtering', 0, 0, 1, true),
        bandwidth: parameter('Copter_alt_wBaro', 0.2, 0, 100)
    },
    imu: {
        boardPitch: parameter('Offsets_board_pitchOffset', 0, -Math.PI, Math.PI),
        boardRoll: parameter('Offsets_board_rollOffset', 0, -Math.PI, Math.PI),
        classicAccelRange: parameter('ICM20689_accelRange', 3, 0, 3, true),
        classicAccelBandwidth: parameter('ICM20689_bandwidth', 3, 0, 8, true),
        classicGyroRange: parameter('ICM20689_gyroRange', 3, 0, 3, true),
        miniAccelRange: parameter('ICM40609_accelRange', 1, 0, 3, true),
        miniGyroRange: parameter('ICM40609_gyroRange', 0, 0, 7, true),
        classicSampleRate: parameter('ICM20689_sampleRate', 500, 0, 8000),
        accelRate: parameter('Sensors_rates_accel', 250, 0, 8000),
        gyroRate: parameter('Sensors_rates_gyro', 250, 0, 8000),
        accelOffsetX: parameter('Offsets_accel_xOffset', 0, -32, 32),
        accelOffsetY: parameter('Offsets_accel_yOffset', 0, -32, 32),
        accelOffsetZ: parameter('Offsets_accel_zOffset', 0, -32, 32),
        gyroOffsetX: parameter('Offsets_gyro_xOffset', 0, -35, 35),
        gyroOffsetY: parameter('Offsets_gyro_yOffset', 0, -35, 35),
        gyroOffsetZ: parameter('Offsets_gyro_zOffset', 0, -35, 35)
    },
    safety: {
        overturnThr: parameter('Copter_overturnThr', 0, -1, 1),
        shockAccel: parameter('Copter_shockAccel', 2, 0.1, 20)
    },
    power: {
        voltageRatio: parameter('Power_voltageRatio', VOLTAGE_DIVIDER_RATIO, 0.001, 100),
        voltageFilter: parameter('Power_voltageFilter', 1, 0.001, 1),
        currentRatio: parameter('Power_currentRatio', 1, 0.001, 100),
        currentFilter: parameter('Power_currentFilter', 1, 0.001, 1)
    },
    lua: {
        enabled: parameter('Modules_lua', 1, 0, 1, true),
        scriptDelayMs: parameter('Lua_scriptDelayMs', 0, 0, 4294967295, true),
        math: parameter('Lua_mathModule', 1, 0, 1, true),
        string: parameter('Lua_stringModule', 1, 0, 1, true),
        table: parameter('Lua_tableModule', 1, 0, 1, true),
        gpio: parameter('Lua_gpio', 1, 0, 1, true),
        uart: parameter('Lua_uart', 1, 0, 1, true),
        spi: parameter('Lua_spi', 1, 0, 1, true)
    }
};

export type AutopilotRuntimeConfig = {
    [Group in keyof typeof schema]: { [Field in keyof (typeof schema)[Group]]: number };
};

export const parameterRules = new Map<string, ParameterRule & { group: keyof typeof schema }>(
    (Object.keys(schema) as (keyof typeof schema)[]).flatMap(group =>
        Object.values(schema[group]).map(rule => [rule.key, { ...rule, group }] as const))
);

export function normalizeParameter(rule: ParameterRule, raw: number): number {
    const valid = Number.isFinite(raw) && (!rule.integer || Number.isInteger(raw));
    return valid ? clamp(raw, rule.min, rule.max) : rule.initial;
}

export function buildAutopilotProfile(input: Record<string, number>) {
    const values: Record<string, number> = Object.create(null);
    const groups: Record<string, Record<string, number>> = {};
    for (const [group, rules] of Object.entries(schema)) {
        const fields: Record<string, number> = {};
        for (const [field, rule] of Object.entries(rules)) {
            const value = normalizeParameter(rule, input[rule.key]);
            fields[field] = value;
            values[rule.key] = value;
        }
        groups[group] = fields;
    }
    return { config: groups as AutopilotRuntimeConfig, values };
}
