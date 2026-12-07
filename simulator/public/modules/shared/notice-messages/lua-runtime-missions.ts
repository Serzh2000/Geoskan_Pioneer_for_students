/*
 * Explanations for the mission errors raised by the simulator itself (Russian text, not Lua interpreter text):
 * an autopilot command out of turn and several mission commands started at once. Used by the runtime dictionary
 * in lua-runtime.ts. No DOM here: covered by tests/lua-errors-extra.test.ts.
 */
import { code, type ErrorExplanation } from './types.js';

/** Mission-level errors raised by the simulator itself (Russian text, not Lua interpreter text). */
export function explainFsm(state: string, command: string): Omit<ErrorExplanation, 'id' | 'line'> {
    const upperState = state.toUpperCase();
    const upperCommand = command.toUpperCase();
    const stateLabels: Record<string, string> = {
        IDLE: 'стоит на земле',
        PREFLIGHT: 'готовится к полёту',
        TAKEOFF_PROCESS: 'взлетает',
        FLYING_HOVER: 'висит в воздухе',
        FLYING_MOVING: 'летит к точке',
        LANDING_PROCESS: 'садится'
    };
    const commandLabels: Record<string, string> = {
        MCE_PREFLIGHT: code('Ev.MCE_PREFLIGHT'),
        MCE_TAKEOFF: code('Ev.MCE_TAKEOFF'),
        MCE_LANDING: code('Ev.MCE_LANDING'),
        GO_TO_LOCAL_POINT: code('ap.goToLocalPoint(...)')
    };
    const stateLabel = stateLabels[upperState] || `в состоянии ${code(upperState)}`;
    const commandLabel = commandLabels[upperCommand] || code(upperCommand);

    if (upperCommand === 'MCE_PREFLIGHT' && upperState === 'PREFLIGHT') {
        return {
            title: 'Подготовка уже запущена',
            message: `Команда ${commandLabel} отправлена второй раз, а дрон уже готовится к полёту. Оставьте её один раз и дождитесь ${code('Ev.ENGINES_STARTED')}.`,
            hint: 'После предполётной подготовки дождитесь события ENGINES_STARTED и только потом отправляйте Ev.MCE_TAKEOFF.',
            example: 'ap.push(Ev.MCE_PREFLIGHT)\n\nfunction callback(event)\n    if event == Ev.ENGINES_STARTED then\n        ap.push(Ev.MCE_TAKEOFF)\n    end\nend'
        };
    }
    if (upperCommand === 'MCE_TAKEOFF' && upperState === 'IDLE') {
        return {
            title: 'Взлёт раньше подготовки',
            message: `Дрон ещё не готов к взлёту: он ${stateLabel}. Сначала отправьте ${code('Ev.MCE_PREFLIGHT')}, а взлёт запускайте по ${code('Ev.ENGINES_STARTED')}.`,
            example: 'ap.push(Ev.MCE_PREFLIGHT)\n\nfunction callback(event)\n    if event == Ev.ENGINES_STARTED then\n        ap.push(Ev.MCE_TAKEOFF)\n    end\nend'
        };
    }
    if (upperCommand === 'GO_TO_LOCAL_POINT' && upperState === 'TAKEOFF_PROCESS') {
        return {
            title: 'Маршрут слишком рано',
            message: `Дрон ещё взлетает, а ${commandLabel} уже отправлен. Перенесите его в ${code('callback(event)')} и запускайте по ${code('Ev.TAKEOFF_COMPLETE')}.`,
            example: 'function callback(event)\n    if event == Ev.TAKEOFF_COMPLETE then\n        ap.goToLocalPoint(1, 0, 1)\n    end\nend'
        };
    }
    const recommendations: Record<string, string> = {
        MCE_PREFLIGHT: 'Отправляйте её один раз, пока дрон стоит на земле.',
        MCE_TAKEOFF: `Отправляйте её после ${code('Ev.MCE_PREFLIGHT')}, лучше по событию ${code('Ev.ENGINES_STARTED')}.`,
        MCE_LANDING: 'Садиться можно только в воздухе, не во время взлёта.',
        GO_TO_LOCAL_POINT: `Запускайте маршрут после взлёта, по событию ${code('Ev.TAKEOFF_COMPLETE')}.`
    };
    return {
        title: 'Команда сейчас не подходит',
        message: `Команда ${commandLabel} не подходит: дрон ${stateLabel}. ${recommendations[upperCommand] || 'Проверьте порядок этапов миссии.'}`,
        hint: 'Порядок этапов: предполётная подготовка, взлёт, полёт по маршруту, посадка.'
    };
}

export function explainSimultaneous(commandsRaw: string): Omit<ErrorExplanation, 'id' | 'line'> {

            const commands = Array.from(new Set(commandsRaw.split(',').map((value) => value.trim().toUpperCase()).filter(Boolean)));
            if (commands.length === 1 && commands[0] === 'PREFLIGHT') {
                return {
                    title: 'Подготовка запущена дважды',
                    message: `${code('Ev.MCE_PREFLIGHT')} отправлен два раза подряд. Оставьте один, а ${code('Ev.MCE_TAKEOFF')} запускайте по ${code('Ev.ENGINES_STARTED')}.`,
                    hint: `Подготовка запускается один раз. Дождитесь события ${code('Ev.ENGINES_STARTED')} и только потом отправляйте ${code('Ev.MCE_TAKEOFF')}.`,
                    example: 'ap.push(Ev.MCE_PREFLIGHT)\n\nfunction callback(event)\n    if event == Ev.ENGINES_STARTED then\n        ap.push(Ev.MCE_TAKEOFF)\n    end\nend'
                };
            }
            const labelMap: Record<string, string> = {
                PREFLIGHT: code('Ev.MCE_PREFLIGHT'),
                TAKEOFF: code('Ev.MCE_TAKEOFF'),
                LANDING: code('Ev.MCE_LANDING'),
                GOTOLOCALPOINT: code('ap.goToLocalPoint(...)')
            };
            const rendered = commands.map((command) => labelMap[command] || code(command)).join(', ');
            return {
                title: 'Команды наступают друг на друга',
                message: `Дрон получил сразу несколько команд миссии: ${rendered}. Разнесите их по этапам через ${code('Timer.callLater(...)')}, ${code('sleep(...)')} или ${code('callback(event)')}.`,
                hint: `Следующую команду отправляйте, когда пришло событие о завершении предыдущей: ${code('Ev.ENGINES_STARTED')}, ${code('Ev.TAKEOFF_COMPLETE')}, ${code('Ev.POINT_REACHED')}.`
            };
}
