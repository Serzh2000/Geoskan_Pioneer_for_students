import * as fengari from 'fengari-web';
import { drones, getDroneFromLua } from '../core/state.js';
import { showDronePrintBubble } from '../drone/index.js';
import { log } from '../shared/logging/logger.js';
import { luaToStr } from './utils.js';
import {
    js_diag_describe_mce,
    js_diag_get_fsm_state,
    js_diag_log,
    js_diag_record_api_call
} from './diagnostics.js';
import { ap_push, ap_goToPoint, ap_goToLocalPoint, ap_updateYaw } from './autopilot.js';
import { sensors_pos, sensors_vel, sensors_accel, sensors_gyro, sensors_orientation, sensors_range, sensors_battery, sensors_tof, sensors_rc, sensors_opticalFlow, sensors_lpsYaw, sensors_altitude, sensors_gnssFix, sensors_gnssPosition } from './sensors.js';
import { mailbox_connect, mailbox_hasMessages, mailbox_myHullNumber, mailbox_receive, mailbox_send, mailbox_setHullNumber } from './mailbox.js';
import { vehicle_setSpeed, vehicle_start, vehicle_state, vehicle_stop } from './vehicles.js';
import { timer_callLater, timer_new, sys_time, sys_deltaTime, js_sleep } from './timers.js';
import { camera_requestMakeShot, camera_checkRequestShot, camera_requestRecordStart, camera_requestRecordStop, camera_checkRequestRecord, gpio_new, uart_new, spi_new } from './hardware.js';
import { ledbar_fromHSV, js_init_leds, js_ledbar_set } from './leds.js';
import { getLuaMissingGlobalConstantError } from './api-constants.js';
import { LUA_SETUP_SCRIPT } from './setup-script.js';
import { getAutopilotRuntimeConfig } from '../autopilot/params-runtime.js';

export function extractLuaSyntaxLine(errorMsg: string): number | null {
    const match = errorMsg.match(/:(\d+):/);
    return match ? Number(match[1]) : null;
}

const lua_print = function(L: any) {
    const drone = getDroneFromLua(L);
    const rawText = fengari.lua.lua_tostring(L, 1);
    const text = rawText ? fengari.to_jsstring(rawText) : '';
    showDronePrintBubble(drone.id, text);
    log(`[Lua print] ${text}`, 'info');
    return 0;
};

const js_validate_missing_global = function(L: any) {
    const lua = fengari.lua;
    const rawName = lua.lua_tostring(L, 1);
    const name = rawName ? fengari.to_jsstring(rawName) : '';
    const errorText = getLuaMissingGlobalConstantError(name);

    if (errorText) {
        lua.lua_pushnil(L);
        lua.lua_pushstring(L, fengari.to_luastring(errorText));
        return 2;
    }

    lua.lua_pushnil(L);
    return 1;
};

function registerLuaBridgeFunctions(luaState: any) {
    const lua = fengari.lua;

    lua.lua_register(luaState, 'js_ap_push', ap_push);
    lua.lua_register(luaState, 'js_ap_goToPoint', ap_goToPoint);
    lua.lua_register(luaState, 'js_ap_goToLocalPoint', ap_goToLocalPoint);
    lua.lua_register(luaState, 'js_ap_updateYaw', ap_updateYaw);
    lua.lua_register(luaState, 'js_sensors_pos', sensors_pos);
    lua.lua_register(luaState, 'js_sensors_vel', sensors_vel);
    lua.lua_register(luaState, 'js_sensors_accel', sensors_accel);
    lua.lua_register(luaState, 'js_sensors_gyro', sensors_gyro);
    lua.lua_register(luaState, 'js_sensors_orientation', sensors_orientation);
    lua.lua_register(luaState, 'js_sensors_range', sensors_range);
    lua.lua_register(luaState, 'js_sensors_battery', sensors_battery);
    lua.lua_register(luaState, 'js_sensors_tof', sensors_tof);
    lua.lua_register(luaState, 'js_sensors_rc', sensors_rc);
    lua.lua_register(luaState, 'js_sensors_opticalFlow', sensors_opticalFlow);
    lua.lua_register(luaState, 'js_sensors_lpsYaw', sensors_lpsYaw);
    lua.lua_register(luaState, 'js_sensors_altitude', sensors_altitude);
    lua.lua_register(luaState, 'js_sensors_gnssFix', sensors_gnssFix);
    lua.lua_register(luaState, 'js_sensors_gnssPosition', sensors_gnssPosition);
    lua.lua_register(luaState, 'js_vehicle_start', vehicle_start);
    lua.lua_register(luaState, 'js_vehicle_stop', vehicle_stop);
    lua.lua_register(luaState, 'js_vehicle_setSpeed', vehicle_setSpeed);
    lua.lua_register(luaState, 'js_vehicle_state', vehicle_state);
    lua.lua_register(luaState, 'js_mailbox_connect', mailbox_connect);
    lua.lua_register(luaState, 'js_mailbox_hasMessages', mailbox_hasMessages);
    lua.lua_register(luaState, 'js_mailbox_myHullNumber', mailbox_myHullNumber);
    lua.lua_register(luaState, 'js_mailbox_receive', mailbox_receive);
    lua.lua_register(luaState, 'js_mailbox_send', mailbox_send);
    lua.lua_register(luaState, 'js_mailbox_setHullNumber', mailbox_setHullNumber);
    lua.lua_register(luaState, 'js_timer_callLater', timer_callLater);
    lua.lua_register(luaState, 'js_timer_new', timer_new);
    lua.lua_register(luaState, 'js_camera_requestMakeShot', camera_requestMakeShot);
    lua.lua_register(luaState, 'js_camera_checkRequestShot', camera_checkRequestShot);
    lua.lua_register(luaState, 'js_camera_requestRecordStart', camera_requestRecordStart);
    lua.lua_register(luaState, 'js_camera_requestRecordStop', camera_requestRecordStop);
    lua.lua_register(luaState, 'js_camera_checkRequestRecord', camera_checkRequestRecord);
    lua.lua_register(luaState, 'js_gpio_new', gpio_new);
    lua.lua_register(luaState, 'js_uart_new', uart_new);
    lua.lua_register(luaState, 'js_spi_new', spi_new);
    lua.lua_register(luaState, 'js_sys_time', sys_time);
    lua.lua_register(luaState, 'js_sys_deltaTime', sys_deltaTime);
    lua.lua_register(luaState, 'js_ledbar_fromHSV', ledbar_fromHSV);
    lua.lua_register(luaState, 'js_init_leds', js_init_leds);
    lua.lua_register(luaState, 'js_ledbar_set', js_ledbar_set);
    lua.lua_register(luaState, 'js_sleep', js_sleep);
    lua.lua_register(luaState, 'js_print', lua_print);
    lua.lua_register(luaState, 'js_diag_log', js_diag_log);
    lua.lua_register(luaState, 'js_diag_record_api_call', js_diag_record_api_call);
    lua.lua_register(luaState, 'js_diag_get_fsm_state', js_diag_get_fsm_state);
    lua.lua_register(luaState, 'js_diag_describe_mce', js_diag_describe_mce);
    lua.lua_register(luaState, 'js_validate_missing_global', js_validate_missing_global);
}

export function setupLuaBridgeForDrone(id: string) {
    const lua = fengari.lua;
    const lauxlib = fengari.lauxlib;
    const lualib = fengari.lualib;

    const luaState = lauxlib.luaL_newstate();
    lualib.luaL_openlibs(luaState);

    registerLuaBridgeFunctions(luaState);

    lua.lua_pushstring(luaState, fengari.to_luastring(id));
    lua.lua_setglobal(luaState, fengari.to_luastring('__DRONE_ID__'));

    const modules = getAutopilotRuntimeConfig(id).lua;
    const globals = { math: modules.math, table: modules.table, string: modules.string, Gpio: modules.gpio, Uart: modules.uart, Spi: modules.spi };
    const profileScript = Object.entries(globals).filter(([, enabled]) => !enabled).map(([name]) =>
        `rawset(_G, "${name}", nil); package.loaded["${name}"] = nil`
    );
    if (!modules.string) profileScript.push('getmetatable("").__index = nil');
    const res = lauxlib.luaL_dostring(luaState, fengari.to_luastring([LUA_SETUP_SCRIPT, ...profileScript].join('\n')));
    if (res !== 0) {
        const errVal = lua.lua_tostring(luaState, -1);
        console.error(`[Lua Bridge] Failed to setup environment for ${id}:`, luaToStr(errVal, luaState));
        log(`Lua Setup Error (${id}): ${luaToStr(errVal, luaState)}`, 'error');
    }

    if (drones[id]) {
        drones[id].luaState = luaState;
    }

    return luaState;
}
