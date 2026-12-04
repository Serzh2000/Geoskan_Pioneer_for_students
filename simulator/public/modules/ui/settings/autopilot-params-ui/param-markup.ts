import { describeParameterAdjustment, describeParameterSupport } from '../../../autopilot/parameter-support.js';
import type { AutopilotParameterDefinition, AutopilotSettingsState } from '../autopilot-params-model.js';
import { escapeHtml, formatNumber, isParameterChanged } from './helpers.js';
import type { DraftState } from './types.js';
import { flightParameters } from './flight-parameters.js';

export type ParamOption = { value: number; label: string };

/**
 * Варианты значения из текста вида «0 - выключить; 1 - включить.». Возвращает пусто, если хоть одна часть не похожа на «число - подпись»:
 * тогда это обычное пояснение, а не перечисление.
 */
export function parseOptions(details: string): ParamOption[] {
    const options: ParamOption[] = [];
    for (const part of details.split(/;|\n/).map((item) => item.trim()).filter(Boolean)) {
        const match = part.match(/^(-?\d+(?:\.\d+)?)\s*[-–—=:]\s*(.+?)\.?$/);
        if (!match) return [];
        options.push({ value: Number(match[1]), label: match[2].trim() });
    }
    return options.length >= 2 && options.length <= 8 ? options : [];
}

function limitsOf(definition: AutopilotParameterDefinition) {
    const limits: string[] = [];
    const rule = definition.validation;
    if (Array.isArray(rule.allowedValues)) limits.push(`Допустимо: ${rule.allowedValues.join(', ')}`);
    if (typeof rule.min === 'number') limits.push(`мин. ${rule.min}`);
    if (typeof rule.max === 'number') limits.push(`макс. ${rule.max}`);
    if (rule.unit) limits.push(`единицы: ${rule.unit}`);
    return limits;
}

export function renderParameterAdjustment(key: string, value: number): string {
    const adjustment = describeParameterAdjustment(key, value);
    return adjustment
        ? `В симуляторе будет <strong>${formatNumber(adjustment.effective)}</strong> · диапазон ${formatNumber(adjustment.min)}–${formatNumber(adjustment.max)}${adjustment.integer ? ', целые значения' : ''}. В профиле — ${formatNumber(value)}.`
        : '';
}

/** Карточка параметра: имя и смысл слева; справа значение (кнопки вариантов или число), «по умолчанию» и сброс, если изменено. */
export function renderParam(definition: AutopilotParameterDefinition, params: { drafts: Map<string, DraftState>; state: AutopilotSettingsState; absentSources?: ReadonlyMap<string, string> }) {
    const key = escapeHtml(definition.key);
    const draft = params.drafts.get(definition.key);
    const applied = params.state.values[definition.key] ?? definition.defaultValue;
    const support = describeParameterSupport(definition.key);
    const rcModeNote = /^Copter_man_rcMode[012]$/.test(definition.key)
        ? 'RATE и FAILSAFE сохраняются в профиле. Симулятор оставляет текущий режим при выборе этих назначений. OPTICAL_FLOW гасит дрейф при доступном оптическом сигнале.'
        : definition.key === 'SensorMux_rc' ? 'Значение 2 открывает программный вход RC через SDK2. Калибровка USB-пульта задаётся отдельно.' : '';
    const simulatorStatus = renderParameterAdjustment(definition.key, applied);
    const error = draft?.error || '';
    const changed = isParameterChanged(params.state.values[definition.key], definition.defaultValue);
    const absentSource = params.absentSources?.get(definition.key);
    const fromText = definition.source === 'template' ? [] : parseOptions(definition.details);
    // Нет подписей, но допустимо несколько значений (например 0 и 1): тоже кнопками, чтобы нельзя было ввести недопустимое.
    const allowed = definition.validation.allowedValues;
    const options: ParamOption[] = fromText.length
        ? fromText
        : Array.isArray(allowed) && allowed.length >= 2 && allowed.length <= 8 ? allowed.map((value) => ({ value, label: '' })) : [];
    const knownValue = options.some((option) => option.value === applied);
    const limits = limitsOf(definition);
    // Перечисление показывается кнопками справа, а не абзацем; общее пояснение по группе у параметров без описания не повторяем.
    const note = options.length || definition.source === 'template' ? '' : definition.details;

    const optionButtons = options.map((option) => `
        <button type="button" class="autopilot-opt${option.value === applied ? ' is-active' : ''}" role="radio" aria-checked="${option.value === applied}" data-set-param="${key}" data-set-value="${option.value}">
            <span class="autopilot-opt__value">${option.value}</span>${option.label ? `<span class="autopilot-opt__label">${escapeHtml(option.label)}</span>` : ''}
        </button>`).join('');
    const numberInput = `<div class="autopilot-param__number">
        <input id="autopilot-param-${key}" type="number" class="autopilot-param__input" data-parameter-key="${key}" value="${escapeHtml(draft?.value ?? String(applied))}" step="any" aria-label="Значение ${key}" aria-invalid="${error ? 'true' : 'false'}" aria-describedby="ap-error-${key}">
        ${definition.validation.unit ? `<span class="autopilot-param__unit">${escapeHtml(definition.validation.unit)}</span>` : ''}</div>`;
    const control = options.length
        ? `<div class="autopilot-param__options${fromText.length ? '' : ' autopilot-param__options--plain'}" role="radiogroup" aria-label="Значение ${key}">${optionButtons}</div>${knownValue ? '' : `<div class="autopilot-param__other">Сейчас другое значение: ${numberInput}</div>`}`
        : numberInput;

    const commonName = flightParameters.get(definition.key);
    const label = commonName ?? (definition.source === 'template' ? undefined : definition.description);
    return `
        <article class="autopilot-param ${error ? 'is-invalid' : ''} ${changed ? 'is-changed' : ''}">
            <div class="autopilot-param__main">
                <div class="autopilot-param__headline">
                    ${label ? `<strong class="autopilot-param__name">${escapeHtml(label)}</strong>` : `<code class="autopilot-param__key">${key}</code>`}
                    <span class="autopilot-param__badge autopilot-param__badge--changed"${changed ? '' : ' hidden'}>Изменён</span>
                </div>
                <span class="autopilot-param__scope">${support.modeled ? 'Действует в симуляторе · ' : ''}${escapeHtml(support.label)}</span>
                ${absentSource ? `<p class="autopilot-param__details">Нет в сохранённом профиле. ${escapeHtml(absentSource)}: ${escapeHtml(formatNumber(definition.defaultValue))}.</p>` : ''}
                <details class="autopilot-param__extra" data-param-details="${key}">
                    <summary>${label ? `<code class="autopilot-param__key">${key}</code>` : 'Сведения о параметре'}</summary>
                    <p class="autopilot-param__details">${escapeHtml(support.detail)}</p>
                    ${commonName ? `<p class="autopilot-param__details">${escapeHtml(definition.description)}</p>` : ''}
                    ${note ? `<p class="autopilot-param__details">${escapeHtml(note)}</p>` : ''}
                    ${rcModeNote ? `<p class="autopilot-param__details">${rcModeNote}</p>` : ''}
                    <div class="autopilot-param__meta-line"><span>По умолчанию <strong>${escapeHtml(formatNumber(definition.defaultValue))}</strong></span>
                    ${limits.map((item) => `<span>${escapeHtml(item)}</span>`).join('')}
                    ${definition.validation.recommended ? `<span class="autopilot-param__rec">${escapeHtml(definition.validation.recommended)}</span>` : ''}
                    </div>
                </details>
            </div>
            <div class="autopilot-param__control">
                ${options.length ? '' : `<label class="autopilot-param__input-label" for="autopilot-param-${key}">Значение</label>`}
                ${control}
                <div class="autopilot-param__status autopilot-param__adjustment"${simulatorStatus ? '' : ' hidden'}>${simulatorStatus}</div>
                <div class="autopilot-param__status autopilot-param__error is-error" id="ap-error-${key}"${error ? '' : ' hidden'}>${escapeHtml(error)}</div>
                <button type="button" class="autopilot-param__reset" data-set-param="${key}" data-set-value="${definition.defaultValue}"${changed ? '' : ' hidden'}>${absentSource ? 'Не добавлять' : `Вернуть ${escapeHtml(formatNumber(definition.defaultValue))}`}</button>
            </div>
        </article>`;
}
