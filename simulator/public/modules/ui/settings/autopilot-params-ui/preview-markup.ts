import { escapeHtml, formatNumber, pluralize } from './helpers.js';
import type { Preview } from './preview.js';
import { flashBlock } from './home-markup.js';
import type { FlashMessage, PickMode } from './types.js';
import { describeParameterAdjustment, describeParameterSupport } from '../../../autopilot/parameter-support.js';
import { flightParameters } from './flight-parameters.js';

export type PreviewSource = { kind: 'preset' | 'file' | 'wizard'; title: string; fileName: string; text: string };

/**
 * Предпросмотр набора или файла: что изменится относительно профиля, открытого сейчас. Дрон для просмотра не нужен.
 * Применение (в симулятор или на дрон) только по кнопке внизу.
 */
export function renderAutopilotParamsPreview(params: {
    source: PreviewSource;
    preview: Preview;
    mode: PickMode;
    flashMessage: FlashMessage | null;
    isDroneBusy: boolean;
}) {
    const { source, preview } = params;
    const { summary } = preview;
    const isWizard = source.kind === 'wizard';
    const toDrone = !isWizard && params.mode === 'to-drone';
    const kindLabel = isWizard ? 'Профиль симулятора' : source.kind === 'preset' ? 'Готовый набор' : 'Файл';
    const facts = isWizard ? `К сохранению: ${pluralize(summary.changed + summary.added, 'параметр', 'параметра', 'параметров')}` : [
        `${pluralize(summary.total, 'параметр', 'параметра', 'параметров')} в ${source.kind === 'preset' ? 'наборе' : 'файле'}`,
        `изменится ${summary.changed}`,
        summary.added ? `новых для этого профиля ${summary.added}` : '',
        `без изменений ${summary.unchanged}`,
        summary.skipped ? `строк без числового применения ${summary.skipped}` : ''
    ].filter(Boolean).join(' · ');
    const rows = preview.rows.map((row) => {
        const support = describeParameterSupport(row.key);
        const adjustment = describeParameterAdjustment(row.key, row.next);
        const applicability = toDrone
            ? (row.protectedParam ? '<span class="autopilot-preview__tag">не пишется на дрон</span>' : '')
            : `<div class="autopilot-param__scope">${escapeHtml(support.label)}</div>`;
        const name = flightParameters.get(row.key);
        return `
        <tr class="${toDrone && row.protectedParam ? 'is-protected' : ''}">
            <th scope="row">${name ? `<strong class="autopilot-preview__param-name">${escapeHtml(name)}</strong>` : ''}<code>${escapeHtml(row.key)}</code>${applicability}${row.current === null ? '<span class="autopilot-preview__tag autopilot-preview__tag--new">новый</span>' : ''}</th>
            <td class="autopilot-preview__values"><span class="autopilot-preview__from">${row.current === null ? '—' : escapeHtml(formatNumber(row.current))}</span><span aria-hidden="true">→</span><strong>${escapeHtml(formatNumber(row.next))}</strong>${row.unit ? `<small>${escapeHtml(row.unit)}</small>` : ''}</td>
            <td class="autopilot-preview__what">${escapeHtml(row.description)}${adjustment ? ` <div class="autopilot-preview__adjustment">В симуляторе будет <strong>${formatNumber(adjustment.effective)}</strong>. В профиле — ${formatNumber(row.next)}.</div>` : ''}</td>
        </tr>`;
    }).join('');
    const savesRaw = summary.total > 0 && preview.rawKeys.length > 0;
    const body = preview.rows.length
        ? `<div class="autopilot-preview__tablewrap"><table class="autopilot-preview__table"><thead><tr><th scope="col">Параметр</th><th scope="col">Было → станет</th><th scope="col">Что это</th></tr></thead><tbody>${rows}</tbody></table></div>`
        : `<div class="autopilot-empty-state">${!summary.total ? 'В файле нет допустимых числовых параметров.' : savesRaw
            ? 'Числовые параметры совпадают с профилем.' : 'Все допустимые значения совпадают с текущим профилем.'}</div>`;
    const warnings = preview.warnings.length ? `<details class="autopilot-preview__warnings">
        <summary>Проверка файла (${preview.warnings.length})</summary>
        <ul>${preview.warnings.map(warning => `<li>${escapeHtml(warning)}</li>`).join('')}</ul>
    </details>` : '';
    const primary = toDrone
        ? '<button type="button" class="autopilot-action-btn" data-action="preview-apply-drone"' + (params.isDroneBusy ? ' disabled' : '') + '>Записать на дрон…</button>'
        : `<button type="button" class="autopilot-action-btn" data-action="preview-apply-sim">${isWizard ? 'Подтвердить и сохранить профиль' : 'Применить в симуляторе'}</button>`;
    const secondary = toDrone
        ? '<button type="button" class="autopilot-action-btn autopilot-action-btn--ghost" data-action="preview-apply-sim">Только в симулятор</button>'
        : '';
    return `
        <div class="autopilot-preview">
            <div class="autopilot-preview__head">
                ${flashBlock(params.flashMessage)}
                <span class="autopilot-profile__label">${kindLabel}</span>
                <h3 class="autopilot-preview__title" tabindex="-1" data-view-heading>${escapeHtml(source.title)}</h3>
                <p class="autopilot-preview__facts">${escapeHtml(facts)}</p>
                ${savesRaw ? `<p class="autopilot-preview__hint">При импорте в симулятор сохранятся текстовые поля: ${preview.rawKeys.map(escapeHtml).join(', ')}.</p>` : ''}
                <p class="autopilot-preview__hint">${toDrone
                    ? 'В таблице показана разница с профилем симулятора. Кнопка «Записать на дрон» откроет отдельное подтверждение с разницей относительно подключённого борта.'
                    : 'Подтверждение сохранит настройки в профиле симулятора. Параметры модели подхватятся при следующем запуске программы.'}</p>
                ${warnings}
            </div>
            ${body}
            <div class="autopilot-preview__bar">
                <button type="button" class="autopilot-action-btn autopilot-action-btn--ghost" data-action="preview-cancel">${isWizard ? 'Назад к параметрам' : 'Назад к выбору'}</button>
                <span class="autopilot-preview__bar-spacer"></span>
                ${summary.total ? secondary : ''}
                ${summary.total && (preview.rows.length || toDrone || savesRaw) ? primary : ''}
            </div>
        </div>
    `;
}
