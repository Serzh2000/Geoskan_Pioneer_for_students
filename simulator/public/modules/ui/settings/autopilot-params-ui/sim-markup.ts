import { TEACHING_MAX_ALTITUDE_M } from '../../../autopilot/parameter-schema.js';
import type { AutopilotSettingsState } from '../autopilot-params-model.js';
import { getAutopilotProfileComparison } from '../autopilot-params-model/state.js';
import { legacyTeachingCeiling, MAX_ALTITUDE_PARAMETER } from '../autopilot-params-model/storage.js';
import { card, fileInput, flashBlock, type Common } from './card.js';
import { comparisonTable } from './comparison.js';
import { escapeHtml, formatDateTime, pluralize } from './helpers.js';
import { AUTOPILOT_PRESETS } from './presets.js';

/** Готовые профили, снятые с настоящего борта. */
export const presetCards = (disabled: boolean) => AUTOPILOT_PRESETS.map((preset) => card({
    action: `preset:${preset.id}`, icon: 'set', title: preset.title, text: preset.summary, chips: preset.highlights, disabled
})).join('');

export const profileName = (state: AutopilotSettingsState) => state.sourceFileName || 'Учебный профиль';

/** Раздел «Симулятор»: что можно сделать с профилем, на котором летит виртуальный дрон. */
export function renderSimHome(params: Common) {
    const { rows } = getAutopilotProfileComparison();
    const sourceLinks = params.sourceWritable
        ? `<button type="button" class="autopilot-link" data-action="save-source"${params.isSavingSource || !params.isSourceDirty ? ' disabled' : ''}>Сохранить в исходный файл</button>
            <button type="button" class="autopilot-link" data-action="reload-source"${params.isLoadingSource ? ' disabled' : ''}>Перечитать исходный файл</button>`
        : '';
    return `<div class="autopilot-home">
        <div class="autopilot-home__inner">
            ${flashBlock(params.flash)}
            <h3 class="autopilot-home__heading" tabindex="-1" data-view-heading>Настройки симулятора</h3>
            <p class="autopilot-home__lead">Профиль симулятора задаёт, как летит виртуальный дрон. Новые значения действуют со следующего запуска программы.</p>
            <p class="autopilot-home__status">Сейчас: <strong>${escapeHtml(profileName(params.state))}</strong> · ${pluralize(params.summary.total, 'параметр', 'параметра', 'параметров')} · изменено ${params.changedCount} · обновлён ${escapeHtml(formatDateTime(params.state.updatedAt))}</p>
            ${legacyTeachingCeiling(params.state) === 'ambiguous' ? `
                <div class="autopilot-flash autopilot-flash--info">
                    <span class="autopilot-flash__text">В профиле сохранён потолок 50 м от точки старта.</span>
                    <button type="button" class="autopilot-action-btn autopilot-action-btn--ghost" data-set-param="${MAX_ALTITUDE_PARAMETER}" data-set-value="${TEACHING_MAX_ALTITUDE_M}">Применить учебный потолок ${TEACHING_MAX_ALTITUDE_M} м</button>
                </div>` : ''}
            <div class="autopilot-home__primary">
                ${card({ action: 'open-wizard', size: 'big', icon: 'set', title: 'Быстрая настройка', text: 'Четыре шага, как в Pioneer Station: связь, навигация, скорость, газ.' })}
                ${card({ action: 'open-editor', size: 'big', icon: 'sim', title: 'Все параметры', text: `${pluralize(params.summary.total, 'параметр', 'параметра', 'параметров')} с поиском по имени и группой — для Базового Пионера и Мини 2.` })}
            </div>
            <h4 class="autopilot-home__group">Готовые профили</h4>
            <div class="autopilot-home__grid">${presetCards(false)}</div>
            <h4 class="autopilot-home__group">Файл профиля</h4>
            <div class="autopilot-home__grid">
                ${card({ action: 'trigger-import', icon: 'file', title: 'Открыть файл .properties', text: 'Профиль настоящего дрона или сохранённая копия. Сначала покажем, что изменится.' })}
                ${card({ action: 'export', icon: 'file', title: 'Скачать профиль', text: 'Сохранить настройки симулятора в файл .properties.' })}
            </div>
            <div class="autopilot-home__links">
                ${sourceLinks}
                <button type="button" class="autopilot-link autopilot-link--danger" data-action="reset">Вернуться к исходному профилю</button>
                <span class="autopilot-home__offset">Отличий от исходного: ${rows.length}</span>
            </div>
            <details class="autopilot-home__note"${rows.length ? '' : ' hidden'}>
                <summary>Отличия от исходного профиля</summary>
                ${comparisonTable()}
            </details>
            ${fileInput(params.fileInputId)}
        </div>
    </div>`;
}
