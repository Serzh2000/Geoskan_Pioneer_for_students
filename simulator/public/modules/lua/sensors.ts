import * as fengari from 'fengari-web';
import { readAttitude } from '../sensors/attitude.js';
import { getDroneFromLua } from '../core/state.js';
import { readActiveRcChannels } from '../autopilot/rc-input.js';
import { readOpticalFlow } from '../sensors/downward.js';
import { readDownwardRangefinder } from '../sensors/rangefinder.js';
import { readBarometer } from '../sensors/barometer.js';
import { recordLearningEvent } from '../core/learning-journal.js';
import { hasTeachingGnssFix, markAltitudeObservation, readTeachingGnssPosition } from '../sensors/teaching-navigation.js';

export const sensors_pos = function(L: unknown) {
    const simState = getDroneFromLua(L);
    recordLearningEvent(simState.id, { kind: 'position', time: simState.current_time, pos: { ...simState.pos }, yaw: simState.orientation.yaw });
    fengari.lua.lua_pushnumber(L, simState.pos.x);
    fengari.lua.lua_pushnumber(L, simState.pos.y);
    fengari.lua.lua_pushnumber(L, simState.pos.z);
    return 3;
};

export const sensors_vel = function(L: unknown) {
    const simState = getDroneFromLua(L);
    fengari.lua.lua_pushnumber(L, simState.vel.x);
    fengari.lua.lua_pushnumber(L, simState.vel.y);
    fengari.lua.lua_pushnumber(L, simState.vel.z);
    return 3;
};

export const sensors_accel = function(L: unknown) {
    const simState = getDroneFromLua(L);
    fengari.lua.lua_pushnumber(L, simState.accel.x);
    fengari.lua.lua_pushnumber(L, simState.accel.y);
    fengari.lua.lua_pushnumber(L, simState.accel.z);
    return 3;
};

export const sensors_gyro = function(L: unknown) {
    const simState = getDroneFromLua(L);
    fengari.lua.lua_pushnumber(L, simState.gyro.x);
    fengari.lua.lua_pushnumber(L, simState.gyro.y);
    fengari.lua.lua_pushnumber(L, simState.gyro.z);
    return 3;
};

export const sensors_orientation = function(L: unknown) {
    const attitude = readAttitude(getDroneFromLua(L));
    fengari.lua.lua_pushnumber(L, attitude.roll);
    fengari.lua.lua_pushnumber(L, attitude.pitch);
    fengari.lua.lua_pushnumber(L, attitude.yaw);
    return 3;
};

// Sensors.lpsYaw() из официального API: курс в системе позиционирования. В
// симуляторе это тот же курс, что задаёт ap.updateYaw, — в радианах.
export const sensors_lpsYaw = function(L: unknown) {
    fengari.lua.lua_pushnumber(L, getDroneFromLua(L).orientation.yaw);
    return 1;
};

// The simulated barometer uses the scene's vertical datum and measures in meters.
export const sensors_altitude = function(L: unknown) {
    const drone = getDroneFromLua(L);
    markAltitudeObservation(drone, 'barometer');
    fengari.lua.lua_pushnumber(L, readBarometer(drone));
    return 1;
};

export const sensors_gnssFix = function(L: unknown) {
    fengari.lua.lua_pushboolean(L, hasTeachingGnssFix(getDroneFromLua(L)));
    return 1;
};

/** Teaching extension: WGS 84 angles in degrees and the map altitude in meters. */
export const sensors_gnssPosition = function(L: unknown) {
    const drone = getDroneFromLua(L);
    const position = readTeachingGnssPosition(drone);
    if (!position) {
        fengari.lua.lua_pushnil(L);
        return 1;
    }
    markAltitudeObservation(drone, 'gnss');
    recordLearningEvent(drone.id, { kind: 'gps-position', time: drone.current_time, gps: position, pos: { ...drone.pos } });
    for (const coordinate of position) fengari.lua.lua_pushnumber(L, coordinate);
    return 3;
};

export const sensors_range = function(L: unknown) {
    const drone = getDroneFromLua(L);
    const reading = readDownwardRangefinder(drone);
    markAltitudeObservation(drone, 'laser');
    const value = reading.meters ?? 0;
    recordLearningEvent(drone.id, { kind: 'range', time: drone.current_time, value, pos: { ...drone.pos } });
    fengari.lua.lua_pushnumber(L, value);
    return 1;
};

export const sensors_battery = function(L: unknown) {
    const simState = getDroneFromLua(L);
    fengari.lua.lua_pushnumber(L, simState.batteryVoltage);
    return 1;
};

export const sensors_tof = function(L: unknown) {
    const drone = getDroneFromLua(L);
    const reading = readDownwardRangefinder(drone);
    markAltitudeObservation(drone, 'laser');
    fengari.lua.lua_pushnumber(L, (reading.meters ?? 0) * 1000);
    return 1;
};

/** flowX, flowY (rad/s, body frame), quality 0..255 - see sensors/downward.ts. */
export const sensors_opticalFlow = function(L: unknown) {
    const reading = readOpticalFlow(getDroneFromLua(L));
    fengari.lua.lua_pushnumber(L, reading.flowX);
    fengari.lua.lua_pushnumber(L, reading.flowY);
    fengari.lua.lua_pushinteger(L, reading.quality);
    return 3;
};

function normalizeRcPwmToUnit(channel: number, neutral = 1500) {
    return Math.max(-1, Math.min(1, (channel - neutral) / 500));
}

export const sensors_rc = function(L: unknown) {
    const simState = getDroneFromLua(L);
    const channels = readActiveRcChannels(simState);
    if (!channels) {
        for (let i = 0; i < 8; i += 1) {
            fengari.lua.lua_pushnumber(L, 0);
        }
        return 8;
    }

    const getChannel = (idx: number, fallback: number) => {
        const value = channels[idx];
        return typeof value === 'number' ? value : fallback;
    };

    // CH1..CH4 sticks use 1500 as neutral, CH5..CH8 switches are centered around 1500 as well.
    const ch1 = normalizeRcPwmToUnit(getChannel(0, 1500), 1500);
    const ch2 = normalizeRcPwmToUnit(getChannel(1, 1500), 1500);
    const ch3 = normalizeRcPwmToUnit(getChannel(2, 1500), 1500);
    const ch4 = normalizeRcPwmToUnit(getChannel(3, 1500), 1500);
    const ch5 = normalizeRcPwmToUnit(getChannel(4, 1000), 1500);
    const ch6 = normalizeRcPwmToUnit(getChannel(5, 1000), 1500);
    const ch7 = normalizeRcPwmToUnit(getChannel(6, 1000), 1500);
    const ch8 = normalizeRcPwmToUnit(getChannel(7, getChannel(6, 1000)), 1500);

    fengari.lua.lua_pushnumber(L, ch1);
    fengari.lua.lua_pushnumber(L, ch2);
    fengari.lua.lua_pushnumber(L, ch3);
    fengari.lua.lua_pushnumber(L, ch4);
    fengari.lua.lua_pushnumber(L, ch5);
    fengari.lua.lua_pushnumber(L, ch6);
    fengari.lua.lua_pushnumber(L, ch7);
    fengari.lua.lua_pushnumber(L, ch8);
    return 8;
};
