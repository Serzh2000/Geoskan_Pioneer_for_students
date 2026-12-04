import { escapeHtml } from './helpers.js';
import { flashBlock } from './home-markup.js';
import { WIZARD_GROUPS, buildWizardProfile, type WizardSelection } from './station2-presets.js';
import type { FlashMessage } from './types.js';
import { describeParameterSupport } from '../../../autopilot/parameter-support.js';

/**
 * «Мастер настройки» как в Pioneer Station 2.0: по одному варианту на шаг (тип связи, навигация, скорость, газ). Шаг можно пропустить,
 * тогда его параметры не трогаются. Выбор показывается предпросмотром изменений, ничего не применяется сразу.
 */
export function renderAutopilotParamsWizard(params: { selection: WizardSelection; flashMessage: FlashMessage | null }) {
    const chosen = buildWizardProfile(params.selection);
    const groups = WIZARD_GROUPS.map((group) => `
        <fieldset class="autopilot-wizard__group">
            <legend class="autopilot-home__group">${escapeHtml(group.title)}</legend>
            <div class="autopilot-wizard__options">
                ${group.options.map((option) => {
                    const selected = params.selection[group.id] === option.id;
                    const keys = Object.keys(option.values);
                    const modeled = keys.filter((key) => describeParameterSupport(key).modeled).length;
                    return `<button type="button" id="ap-basis-${option.id}" class="autopilot-card autopilot-wizard__option${selected ? ' is-selected' : ''}" aria-pressed="${selected}" data-wizard-group="${group.id}" data-wizard-option="${option.id}">
                        <span class="autopilot-card__body">
                            <span class="autopilot-card__title">${escapeHtml(option.title)}${selected ? '<span class="autopilot-card__badge">выбрано</span>' : ''}</span>
                            <span class="autopilot-param__scope">В модели: ${modeled} · Только профиль: ${keys.length - modeled}</span>
                        </span>
                    </button>`;
                }).join('')}
            </div>
        </fieldset>`).join('');
    return `
        <div class="autopilot-home">
            <div class="autopilot-home__inner">
                ${flashBlock(params.flashMessage)}
                <h3 class="autopilot-home__heading" tabindex="-1" data-view-heading>Основа профиля симулятора</h3>
                <p class="autopilot-home__lead">Выберите варианты для нужных групп. Повторное нажатие отменяет выбор. Ручные значения имеют приоритет и сохраняются в черновике.</p>
                ${groups}
                <div class="autopilot-wizard__bar">
                    <span class="autopilot-wizard__summary">${chosen ? escapeHtml(chosen.title.replace('Мастер настройки: ', 'Выбрано: ')) : 'Текущий профиль'}</span>
                    <button type="button" class="autopilot-action-btn" data-action="wizard-editor">Вернуться к параметрам</button>
                </div>
            </div>
        </div>`;
}
