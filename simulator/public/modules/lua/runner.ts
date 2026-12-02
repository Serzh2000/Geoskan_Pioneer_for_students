import * as fengari from 'fengari-web';
import { log } from '../shared/logging/logger.js';
import { luaToStr } from './utils.js';
import { drones } from '../core/state.js';
import { failScriptRun } from '../core/script-failure.js';
import { canRunLua } from '../core/script-runs.js';
import { createLuaRuntimeFailureError, rememberLuaErrorStack, setLuaExecutionPhase } from './diagnostics.js';

export function runCoroutine(L: any, T: any, nresults: any, id: string, phase: string = 'main chunk') {
    const drone = drones[id];
    if (!drone || !drone.running || !canRunLua(drone)) return;

    const lua = fengari.lua;
    let status;
    try {
        setLuaExecutionPhase(drone, phase);
        status = lua.lua_resume(T, L, nresults);
    } catch (e) {
        console.error(`[runCoroutine] lua_resume threw an error for drone ${id}:`, e);
        throw e;
    }
    
    if (status === lua.LUA_YIELD) {
        return;
    } else if (status !== lua.LUA_OK) {
        const errVal = lua.lua_tostring(T, -1);
        const errorMsg = luaToStr(errVal, T);
        rememberLuaErrorStack(drone, errorMsg);
        log(`Runtime Error (${id}): ${errorMsg}`, 'info');
        if (drone) {
            failScriptRun(drone, 'lua', createLuaRuntimeFailureError(drone, phase, errorMsg));
        }
    }
}
