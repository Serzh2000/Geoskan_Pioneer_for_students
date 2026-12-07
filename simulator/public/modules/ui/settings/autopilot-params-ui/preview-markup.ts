import { describeParameterAdjustment, describeParameterSupport } from '../../../autopilot/parameter-support.js';
import { flightParameters } from './flight-parameters.js';
import { escapeHtml, formatNumber, pluralize } from './helpers.js';
import type { Preview } from './preview.js';
import { flashBlock } from './card.js';
import type { FlashMessage, PreviewAim } from './types.js';

/**
 * Настройки, которые просматривают перед применением: готовый набор, файл с компьютера, результат быстрой настройки
 * или параметры, прочитанные с настоящего дрона.
 */
export type PreviewSource = {
    kind: 'preset' | 'file' | 'wizard' | 'drone';
    /** Название на экране. */
    title: string;
    /** Имя профиля симулятора после применения; для набора и файла это имя файла. */
    fileName: string;
    /** Имя скачиваемого файла, если оно не совпадает с именем профиля. */
    downloadName?: string;
    text: string;
};

const KIND_LABEL: Record<PreviewSource['kind'], string> = { preset: 'Готовый профиль', file: 'Файл', wizard: 'Быстрая настройка', drone: 'Профиль с борта' };

/**
 * Что изменится относительно профиля симулятора. Дрон для просмотра не нужен.
 * Кнопки внизу зависят от цели: применить в симулятор, записать на дрон или скачать профиль с борта.
 */
export function renderAutopilotParamsPreview(params: {
    source: PreviewSource;
    preview: Preview;
    mode: PreviewAim;
    flashMessage: FlashMessage | null;
    isDroneBusy: boolean;
}) {
    const { source, preview } = params;
    const { summary } = preview;
    const fromDrone = source.kind === 'drone';
    // На дрон пишут набор или файл. Быстрая настройка и профиль с борта сначала применяются в симулятор.
    const toDrone = !fromDrone && source.kind !== 'wizard' && params.mode === 'to-drone';
    const compared = toDrone || fromDrone;
    const where = source.kind === 'preset' ? 'в наборе' : fromDrone ? 'на борту' : 'в файле';
    const facts = source.kind === 'wizard'
        ? `Изменится: ${pluralize(summary.changed + summary.added, 'параметр', 'параметра', 'параметров')}`
        : [
            `${pluralize(summary.total, 'параметр', 'параметра', 'параметров')} ${where}`,
            `${compared ? 'отличается от профиля симулятора' : 'изменится'} ${summary.changed}`,
            summary.added ? `новых для профиля симулятора ${summary.added}` : '',
            `совпадает ${summary.unchanged}`,
            summary.skipped ? `строк без числового значения ${summary.skipped}` : ''
        ].filter(Boolean).join(' · ');
    const rows = preview.rows.map((row) => {
        const support = describeParameterSupport(row.key);
        const adjustment = describeParameterAdjustment(row.key, row.next);
        // Для записи на дрон важно, что калибровка не пишется; для симулятора — что параметр действительно действует в модели.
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
    const valuesTitle = fromDrone ? 'В симуляторе → на борту' : toDrone ? 'В симуляторе → запишется' : 'Было → станет';
    const body = preview.rows.length
        ? `<div class="autopilot-preview__tablewrap"><table class="autopilot-preview__table"><thead><tr><th scope="col">Параметр</th><th scope="col">${valuesTitle}</th><th scope="col">Что это</th></tr></thead><tbody>${rows}</tbody></table></div>`
        : `<div class="autopilot-empty-state">${!summary.total ? 'В файле нет допустимых числовых параметров.' : savesRaw
            ? 'Числовые параметры совпадают с профилем.' : 'Все допустимые значения совпадают с текущим профилем.'}</div>`;
    const warnings = preview.warnings.length ? `<details class="autopilot-preview__warnings">
        <summary>Проверка файла (${preview.warnings.length})</summary>
        <ul>${preview.warnings.map(warning => `<li>${escapeHtml(warning)}</li>`).join('')}</ul>
    </details>` : '';
    const primary = toDrone
        ? `<button type="button" class="autopilot-action-btn" data-action="preview-apply-drone"${params.isDroneBusy ? ' disabled' : ''}>Записать на дрон…</button>`
        : fromDrone
            ? '<button type="button" class="autopilot-action-btn" data-action="preview-download">Скачать профиль дрона</button>'
            : '<button type="button" class="autopilot-action-btn" data-action="preview-apply-sim">Применить в симуляторе</button>';
    // Профиль с борта отличается от симулятора: можно выровнять симулятор по дрону или дрон по симулятору.
    const secondary = fromDrone && preview.rows.length
        ? '<button type="button" class="autopilot-action-btn autopilot-action-btn--ghost" data-action="preview-apply-sim">Сделать таким же профиль симулятора</button>'
        : '';
    const reverse = fromDrone
        ? '<button type="button" class="autopilot-link" data-action="drone-write">Записать профиль симулятора на этот дрон</button>'
        : '';
    const hint = toDrone
        ? 'В таблице — разница с профилем симулятора. После подключения к дрону покажем разницу с настройками борта и попросим подтвердить запись.'
        : fromDrone
            ? 'В таблице — чем борт отличается от профиля симулятора. Профиль симулятора останется прежним, пока вы не примените этот.'
            : 'После применения новые значения вступят в силу при следующем запуске программы.';
    return `
        <div class="autopilot-preview">
            <div class="autopilot-preview__head">
                ${flashBlock(params.flashMessage)}
                <span class="autopilot-profile__label">${KIND_LABEL[source.kind]}</span>
                <h3 class="autopilot-preview__title" tabindex="-1" data-view-heading>${escapeHtml(source.title)}</h3>
                <p class="autopilot-preview__facts">${escapeHtml(facts)}</p>
                ${savesRaw ? `<p class="autopilot-preview__hint">При импорте в симулятор сохранятся текстовые поля: ${preview.rawKeys.map(escapeHtml).join(', ')}.</p>` : ''}
                <p class="autopilot-preview__hint">${hint}</p>
                ${warnings}
            </div>
            ${body}
            <div class="autopilot-preview__bar">
                ${reverse}
                <button type="button" class="autopilot-action-btn autopilot-action-btn--ghost" data-action="preview-cancel">Назад</button>
                <span class="autopilot-preview__bar-spacer"></span>
                ${secondary}
                ${summary.total && (fromDrone || preview.rows.length || toDrone || savesRaw) ? primary : ''}
            </div>
        </div>
    `;
}
