import {
    getAutopilotParameterDefinitions,
    getAutopilotSettingsState,
    updateAutopilotParameter,
    validateAutopilotDraftValue
} from '../autopilot-params-model.js';
import { findCatalogDefinition, resolveParameterCatalog, type ParameterCatalog } from './catalog.js';
import { isParameterChanged } from './helpers.js';
import { renderParameterAdjustment } from './param-markup.js';
import type { DraftState, FilterMode } from './types.js';

type Host = {
    body: HTMLElement;
    /** Значения в полях, которые нельзя сохранить, с причиной. */
    drafts: Map<string, DraftState>;
    getCatalog: () => ParameterCatalog;
    getFilter: () => FilterMode;
    render: () => void;
    /** Значение записано в профиль симулятора. */
    onApplied: () => void;
};

/**
 * Правка параметра в списке. Верное значение сохраняется в профиль сразу, как только из поля выходят (или нажимают Enter),
 * и карточка обновляется на месте: перерисовка списка сбила бы курсор. Значение с ошибкой остаётся в поле с пояснением,
 * профиль не меняется.
 */
export function createParameterEditor(host: Host) {
    /** Верное значение, которое напечатали, но из поля ещё не вышли. */
    let pending: { key: string; value: string } | null = null;

    /** Карточка на месте: счётчики фильтров, отметка «изменён», кнопка возврата и подсказка о значении в модели. */
    const refresh = (input: HTMLInputElement, key: string, error: string | null) => {
        const state = getAutopilotSettingsState().values;
        const definitions = resolveParameterCatalog(host.getCatalog(), getAutopilotParameterDefinitions()).definitions;
        const definition = definitions.find((item) => item.key === key);
        const setCount = (selector: string, count: number) => {
            const element = host.body.querySelector(selector);
            if (element) element.textContent = String(count);
        };
        setCount('#ap-filter-changed span', definitions.filter(({ key: name, defaultValue }) => isParameterChanged(state[name], defaultValue)).length);
        setCount('#ap-filter-invalid span', host.drafts.size);
        const invalidChip = host.body.querySelector<HTMLElement>('#ap-filter-invalid');
        if (invalidChip) invalidChip.hidden = !host.drafts.size && host.getFilter() !== 'invalid';
        input.setAttribute('aria-invalid', String(Boolean(error)));
        const card = input.closest('.autopilot-param');
        const message = card?.querySelector<HTMLElement>('.autopilot-param__error');
        if (message) {
            message.hidden = !error;
            message.textContent = error ?? '';
        }
        if (!card || !definition) return;
        const changed = isParameterChanged(state[key], definition.defaultValue);
        const reset = card.querySelector<HTMLButtonElement>('.autopilot-param__reset');
        const badge = card.querySelector<HTMLElement>('.autopilot-param__badge--changed');
        card.classList.toggle('is-invalid', Boolean(error));
        card.classList.toggle('is-changed', changed);
        if (reset) reset.hidden = !changed;
        if (badge) badge.hidden = !changed;
        const adjustment = card.querySelector<HTMLElement>('.autopilot-param__adjustment');
        if (adjustment) {
            // Пока печатают, подсказка показывает, что модель сделает с новым значением.
            const text = error ? '' : renderParameterAdjustment(key, Number(input.value));
            adjustment.innerHTML = text;
            adjustment.hidden = !text;
        }
    };

    /** commit: значение пора сохранить (поле покинули или нажали кнопку варианта); иначе только проверка и подсказка. */
    const edit = (key: string, value: string, input?: HTMLInputElement, commit = false) => {
        const state = getAutopilotSettingsState().values;
        const definition = findCatalogDefinition(key, host.getCatalog());
        let error = validateAutopilotDraftValue(key, value, definition);
        pending = null;
        if (error) {
            host.drafts.set(key, { value, error });
        } else {
            host.drafts.delete(key);
            if (state[key] !== Number(value)) {
                if (commit) {
                    const result = updateAutopilotParameter(key, value, undefined, definition);
                    if (result.ok) host.onApplied();
                    else {
                        error = result.error ?? '';
                        host.drafts.set(key, { value, error });
                    }
                } else if (input) {
                    pending = { key, value };
                }
            }
        }
        if (!input) {
            host.render();
            return;
        }
        refresh(input, key, error);
        // Списки «изменённые» и «с ошибками» зависят от состава. Перерисовка ждёт клика, из-за которого поле покинули.
        if (commit && (host.getFilter() !== 'all' || !Object.hasOwn(state, key))) window.setTimeout(host.render, 0);
    };

    /** Сохранить верное значение, которое напечатали, но из поля ещё не вышли: окно закрывается или экран меняется. */
    const flush = () => {
        if (pending) edit(pending.key, pending.value, undefined, true);
    };

    return { edit, flush };
}
