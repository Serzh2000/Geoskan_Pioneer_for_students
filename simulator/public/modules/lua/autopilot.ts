import * as fengari from 'fengari-web';
import { getDroneFromLua } from '../core/state.js';
import { log } from '../shared/logging/logger.js';
import { pushCommand } from '../autopilot/mce-events.js';
import { applyGoToLocalPointRequest, getCommandSource, queueMceCommand } from '../autopilot/fsm.js';
import { emitMissingCallbackMission } from '../core/mission-notices.js';
import { describeCommandId, pushLuaRuntimeLog } from './diagnostics.js';
import { allowLuaMissionCommand } from './mission-guard.js';
import { recordLearningEvent } from '../core/learning-journal.js';
import { requestTeachingGnssTarget } from '../sensors/teaching-navigation.js';

function ensureLuaMissionCommandAllowed(simState: ReturnType<typeof getDroneFromLua>, apiName: string) {
    if (allowLuaMissionCommand(simState)) return true;

    const warning = `В сценарии нет function callback(event), поэтому после первой команды миссии вызов ${apiName} проигнорирован. Автопилот не сможет доставить подтверждающие события обратно в Lua.`;
    pushLuaRuntimeLog(simState, 'warn', apiName, warning, null);
    log(`[Lua AP] ${warning}`, 'warn');

    if (!simState.luaMissingCallbackNoticeShown) {
        simState.luaMissingCallbackNoticeShown = true;
        emitMissingCallbackMission(apiName);
    }

    return false;
}

export const ap_push = function(L: unknown) {
    if (fengari.lua.lua_gettop(L) < 1) return 0;
    const event = fengari.lua.lua_tointeger(L, 1);
    const simState = getDroneFromLua(L);
    if (!ensureLuaMissionCommandAllowed(simState, `ap.push(${describeCommandId(event)})`)) return 0;
    pushLuaRuntimeLog(
        simState,
        'debug',
        'ap.push/js',
        `Подготовка команды ${describeCommandId(event)}; FSM=${simState.fsmState}; source=${getCommandSource(simState)}`,
        null
    );
    queueMceCommand(simState, event, getCommandSource(simState));
    pushCommand(event);
    log(`[Lua AP] ap.push(${event}) - Команда добавлена в очередь; FSM=${simState.fsmState}`, 'info');
    return 0;
};

export const ap_goToPoint = function(L: unknown) {
    if (fengari.lua.lua_gettop(L) < 3) {
        fengari.lua.lua_pushboolean(L, false);
        return 1;
    }
    const lat = fengari.lua.lua_tonumber(L, 1);
    const lon = fengari.lua.lua_tonumber(L, 2);
    const alt = fengari.lua.lua_tonumber(L, 3);
    const simState = getDroneFromLua(L);
    const target = ensureLuaMissionCommandAllowed(simState, 'ap.goToPoint(...)')
        ? requestTeachingGnssTarget(simState, lat / 1e7, lon / 1e7, alt, 'takeoff') : null;
    const accepted = target !== null && applyGoToLocalPointRequest(simState, target, { teachingGnss: true });
    if (accepted && target) {
        recordLearningEvent(simState.id, { kind: 'gps-waypoint', time: simState.current_time, target });
        log(`[Lua AP] ap.goToPoint(${lat}, ${lon}, ${alt}) - Полет GPS запущен; FSM=${simState.fsmState}`, 'info');
    }
    fengari.lua.lua_pushboolean(L, accepted);
    return 1;
};

export const ap_goToLocalPoint = function(L: unknown) {
    if (fengari.lua.lua_gettop(L) < 3) return 0;
    const x = fengari.lua.lua_tonumber(L, 1);
    const y = fengari.lua.lua_tonumber(L, 2);
    const z = fengari.lua.lua_tonumber(L, 3);
    const rawTime = (fengari.lua.lua_gettop(L) >= 4) ? fengari.lua.lua_tonumber(L, 4) : 0;
    const time = Number.isFinite(rawTime) && rawTime > 0 ? rawTime : 0;
    
    const simState = getDroneFromLua(L);
    if (!ensureLuaMissionCommandAllowed(simState, 'ap.goToLocalPoint(...)')) return 0;
    // Координаты — в системе позиционирования, то есть сцены: те же, что
    // отдаёт Sensors.lpsPosition() и показывает Ctrl+ЛКМ. Как на настоящем
    // Пионере, где точка задаётся в системе навигации, а не от места старта.
    // Раньше точка отсчитывалась от места старта дрона, а позиция — нет, и
    // «прочитать позицию и лететь на метр дальше» улетало мимо.
    const target = { x, y, z };
    const accepted = applyGoToLocalPointRequest(simState, target, { duration: time });
    if (accepted && getCommandSource(simState) !== 'timer') {
        log(`[Lua AP] ap.goToLocalPoint(${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)})${time > 0 ? ' за ' + time + 'с' : ''}; FSM=${simState.fsmState}`, 'info');
    }
    return 0;
};

export const ap_updateYaw = function(L: unknown) {
    if (fengari.lua.lua_gettop(L) < 1) return 0;
    const yaw = fengari.lua.lua_tonumber(L, 1);
    const simState = getDroneFromLua(L);
    simState.target_yaw = yaw;
    if (getCommandSource(simState) !== 'timer') {
        log(`[Lua AP] ap.updateYaw(${yaw.toFixed(2)} рад)`, 'info');
    }
    return 0;
};
