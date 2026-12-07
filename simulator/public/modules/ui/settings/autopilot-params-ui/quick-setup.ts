import { getAutopilotSettingsState } from '../autopilot-params-model.js';
import { inspectAutopilotProperties } from '../autopilot-params-model/state.js';
import type { PreviewSource } from './preview-markup.js';
import { WIZARD_GROUPS, buildWizardProfile, type WizardGroupId, type WizardSelection } from './station2-presets.js';

type QuickSetupHost = {
    render: () => void;
    /** Последний шаг пройден: показать, что изменится, перед применением. */
    review: (source: PreviewSource) => void;
    /** Закончить, не меняя профиль, и объяснить почему. */
    finish: (message: string) => void;
};

/**
 * Быстрая настройка: по одному варианту на шаг, шаг можно пропустить. Выбор живёт, пока пользователь ходит по шагам
 * и возвращается к ним из просмотра изменений; ничего не применяется до просмотра.
 */
export function createQuickSetup(host: QuickSetupHost) {
    let selection: WizardSelection = {};
    let step = 0;

    const atLastStep = () => step >= WIZARD_GROUPS.length - 1;
    const finish = () => {
        const built = buildWizardProfile(selection);
        const state = getAutopilotSettingsState();
        const changes = built
            ? [...inspectAutopilotProperties(built.text).accepted].filter(([key, value]) => state.values[key] !== value)
            : [];
        if (!changes.length) {
            host.finish(built ? 'Профиль симулятора уже соответствует выбору: менять нечего.' : 'Все шаги пропущены: профиль симулятора не менялся.');
            return;
        }
        // Настройка правит текущий профиль, а не заменяет его: имя профиля остаётся прежним.
        host.review({
            kind: 'wizard', title: 'Проверьте изменения', fileName: state.sourceFileName ?? 'Учебный профиль',
            text: changes.map(([key, value]) => `${key}=${value}`).join('\n')
        });
    };
    const leaveStep = () => {
        if (atLastStep()) finish();
        else {
            step += 1;
            host.render();
        }
    };

    return {
        selection: () => selection,
        step: () => step,
        reset: () => {
            selection = {};
            step = 0;
        },
        /** Перейти к пройденному шагу, не сбрасывая поздний выбор. */
        toStep: (target: number, redraw = true) => {
            if (target >= 0 && target < step) {
                step = target;
                if (redraw) host.render();
            }
        },
        pick: (group: string, option: string) => {
            if (!WIZARD_GROUPS.some((item) => item.id === group)) return;
            const id = group as WizardGroupId;
            selection = { ...selection, [id]: selection[id] === option ? undefined : option };
            host.render();
        },
        /** Дальше идут только с выбранным вариантом: шаг либо выбирают, либо пропускают. */
        next: () => {
            if (selection[WIZARD_GROUPS[step].id] !== undefined) leaveStep();
        },
        skip: () => {
            selection = { ...selection, [WIZARD_GROUPS[step].id]: undefined };
            leaveStep();
        },
        /** Возвращает true, если вернулся к предыдущему шагу. */
        back: () => {
            if (step === 0) return false;
            step -= 1;
            host.render();
            return true;
        }
    };
}

export type QuickSetup = ReturnType<typeof createQuickSetup>;
