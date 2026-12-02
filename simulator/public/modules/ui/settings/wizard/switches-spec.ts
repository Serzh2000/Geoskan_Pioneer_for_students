import { currentDroneId, simSettings, type AuxChannelRange } from '../../../core/state.js';
import { rcModeForSlot, type RcModeSlot } from '../../../autopilot/rc-modes.js';

/** What the switches screen offers: the functions, and the ranges each one has (see switches-ui.ts). */

export interface RangeSpec {
    id: string;
    label: string;
    hint?: string;
    get(): AuxChannelRange;
    set(range: AuxChannelRange): void;
}

export interface FunctionSpec {
    id: 'arm' | 'mode' | 'magnet';
    title: string;
    about: string;
    /** The key of the input in `simSettings.gamepadMapping`. */
    mapKey: 'armSwitch' | 'modeSwitch' | 'magnetBtn';
    ranges: RangeSpec[];
    /** The label of the state badge for a range that is active, or when none is. */
    stateOn(range: RangeSpec | null): string;
}

export const FUNCTIONS: FunctionSpec[] = [
    {
        id: 'arm',
        title: 'Взвод',
        about: 'Включает моторы. Пока тумблер в этом положении, дрон взведён.',
        mapKey: 'armSwitch',
        ranges: [{ id: 'arm', label: 'Взведён', get: () => simSettings.gamepadAuxRanges.arm, set: (r) => { simSettings.gamepadAuxRanges.arm = r; } }],
        stateOn: (range) => (range ? 'Взведён' : 'Не взведён')
    },
    {
        id: 'mode',
        title: 'Режим полёта',
        about: 'Задайте диапазоны трёх положений CH5. Назначение режима задаёт профиль автопилота.',
        mapKey: 'modeSwitch',
        ranges: [
            { id: 'loiter', label: 'Положение 0', hint: 'CH5', get: () => simSettings.gamepadModeRanges.loiter, set: (r) => { simSettings.gamepadModeRanges.loiter = r; } },
            { id: 'althold', label: 'Положение 1', hint: 'CH5', get: () => simSettings.gamepadModeRanges.althold, set: (r) => { simSettings.gamepadModeRanges.althold = r; } },
            { id: 'stabilize', label: 'Положение 2', hint: 'CH5', get: () => simSettings.gamepadModeRanges.stabilize, set: (r) => { simSettings.gamepadModeRanges.stabilize = r; } }
        ],
        stateOn: (range) => {
            if (!range) return 'Ни один режим не выбран';
            const { name, mode } = rcModeForSlot(range.id as RcModeSlot, currentDroneId);
            return mode ? name : `${name} недоступен`;
        }
    },
    {
        id: 'magnet',
        title: 'Магнит',
        about: 'Захват груза: пока тумблер в этом положении, магнит включён.',
        mapKey: 'magnetBtn',
        ranges: [{ id: 'magnet', label: 'Включён', get: () => simSettings.gamepadAuxRanges.magnet, set: (r) => { simSettings.gamepadAuxRanges.magnet = r; } }],
        stateOn: (range) => (range ? 'Включён' : 'Выключен')
    }
];
