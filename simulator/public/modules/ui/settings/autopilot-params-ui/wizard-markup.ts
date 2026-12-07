import { describeParameterSupport } from '../../../autopilot/parameter-support.js';
import { flashBlock } from './card.js';
import { escapeHtml, pluralize } from './helpers.js';
import { WIZARD_GROUPS, buildWizardProfile, type WizardGroupId, type WizardSelection } from './station2-presets.js';
import type { FlashMessage } from './types.js';

/** Одной фразой: о чём шаг и на что он влияет. */
const STEP_HINTS: Record<WizardGroupId, string> = {
    link: 'От этого зависит, как дрон получает команды: по радио или по Wi-Fi.',
    nav: 'По каким датчикам автопилот определяет положение дрона.',
    speed: 'Скорость реакции дрона на стики пульта в ручном режиме.',
    throttle: 'Возвращается ли ручка газа в центр, если её отпустить.'
};

/**
 * Один шаг быстрой настройки, как в Pioneer Station: вопрос и варианты с пояснением. Шаг можно пропустить — тогда его
 * параметры останутся как есть. Ничего не применяется до просмотра изменений в конце.
 */
export function renderWizardStep(params: { step: number; selection: WizardSelection; flashMessage: FlashMessage | null }) {
    const group = WIZARD_GROUPS[params.step];
    const last = params.step === WIZARD_GROUPS.length - 1;
    const chosen = buildWizardProfile(params.selection);
    const selected = params.selection[group.id] !== undefined;
    const trail = WIZARD_GROUPS.map((item, index) => {
        const label = `${index + 1}. ${escapeHtml(item.title)}`;
        if (index < params.step) return `<li class="is-done"><button type="button" data-wizard-step="${index}">${label}</button></li>`;
        return `<li${index === params.step ? ' class="is-current"' : ''}><span${index === params.step ? ' aria-current="step"' : ''}>${label}</span></li>`;
    }).join('');
    const options = group.options.map((option) => {
        const active = params.selection[group.id] === option.id;
        const keys = Object.keys(option.values);
        const modeled = keys.filter((key) => describeParameterSupport(key).modeled).length;
        return `<button type="button" id="ap-basis-${option.id}" class="autopilot-card autopilot-wizard__option${active ? ' is-selected' : ''}" aria-pressed="${active}" data-wizard-group="${group.id}" data-wizard-option="${option.id}">
            <span class="autopilot-card__body">
                <span class="autopilot-card__title">${escapeHtml(option.title)}${active ? '<span class="autopilot-card__badge">выбрано</span>' : ''}</span>
                <span class="autopilot-card__text">${escapeHtml(option.text)}</span>
                <span class="autopilot-param__scope">Меняет ${pluralize(keys.length, 'параметр', 'параметра', 'параметров')}: ${modeled} из них действует в симуляторе${modeled < keys.length ? `, ${keys.length - modeled} — только в профиле` : ''}.</span>
            </span>
        </button>`;
    }).join('');
    return `
        <div class="autopilot-home autopilot-wizard">
            <div class="autopilot-home__inner">
                ${flashBlock(params.flashMessage)}
                <p class="autopilot-wizard__step">Шаг ${params.step + 1} из ${WIZARD_GROUPS.length}</p>
                <ol class="autopilot-wizard__trail" aria-label="Шаги настройки">${trail}</ol>
                <h3 class="autopilot-home__heading" tabindex="-1" data-view-heading>${escapeHtml(group.title)}</h3>
                <p class="autopilot-home__lead">${STEP_HINTS[group.id]} Выберите вариант или пропустите шаг: тогда эти параметры останутся как есть.</p>
                <div class="autopilot-wizard__options">${options}</div>
                <div class="autopilot-wizard__bar">
                    ${params.step ? '<button type="button" class="autopilot-action-btn autopilot-action-btn--ghost" data-action="wizard-prev">Назад</button>' : ''}
                    <span class="autopilot-wizard__summary">${chosen ? `Выбрано: ${escapeHtml(chosen.title.replace('Мастер настройки: ', ''))}` : 'Пока ничего не выбрано.'}</span>
                    <button type="button" class="autopilot-action-btn autopilot-action-btn--ghost" data-action="wizard-skip">Пропустить</button>
                    <button type="button" class="autopilot-action-btn" data-action="wizard-next"${selected ? '' : ' disabled'}>${last ? 'Показать изменения' : 'Далее'}</button>
                </div>
            </div>
        </div>`;
}
