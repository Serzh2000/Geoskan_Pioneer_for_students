import { getAutopilotProfileComparison } from '../autopilot-params-model/state.js';
import { flightParameters } from './flight-parameters.js';
import { escapeHtml } from './helpers.js';

/** Отличия профиля симулятора от исходного файла — то, что уберёт «Вернуться к исходному профилю». */
export function comparisonTable() {
    const { templateName, rows } = getAutopilotProfileComparison();
    const body = rows.map(({ key, value, baseline, unit }) => {
        const label = flightParameters.get(key);
        const title = label ? `<strong>${escapeHtml(label)}</strong> <code>${escapeHtml(key)}</code>` : `<code>${escapeHtml(key)}</code>`;
        const format = (item: string | number) => escapeHtml(String(item)) + (unit ? ` ${escapeHtml(unit)}` : '');
        return `<tr><th scope="row">${title}</th><td>${baseline === undefined ? 'Нет в исходном' : format(baseline)}</td>
            <td>${typeof value === 'number'
                ? `<button type="button" data-action="edit-profile-param" data-key="${escapeHtml(key)}">Открыть в списке</button> · ${format(value)}`
                : format(value)}</td></tr>`;
    }).join('');
    return `<p>${escapeHtml(templateName)}</p>
        ${rows.length ? `<div class="autopilot-compare__scroll" tabindex="0" role="region" aria-label="Изменённые значения">
            <table class="autopilot-compare"><thead><tr><th scope="col">Параметр</th><th scope="col">Исходный файл</th><th scope="col">Профиль симулятора</th></tr></thead><tbody>${body}</tbody></table></div>`
            : '<p class="autopilot-compare__empty">Все значения совпадают с исходным файлом.</p>'}`;
}
