import { TEACHING_MAX_ALTITUDE_M } from '../../../autopilot/parameter-schema.js';
import { legacyTeachingCeiling, MAX_ALTITUDE_PARAMETER } from '../autopilot-params-model/storage.js';
import type { AutopilotSettingsState } from '../autopilot-params-model.js';
import { escapeHtml, formatDateTime, pluralize } from './helpers.js';
import { getAutopilotProfileComparison } from '../autopilot-params-model/state.js';
import { flightParameters } from './flight-parameters.js';
import { AUTOPILOT_PRESETS } from './presets.js';
import type { FlashMessage, PickMode } from './types.js';

const ICONS: Record<string, string> = {
    read: '<rect x="3" y="3" width="18" height="12" rx="2"/><path d="M12 21v-6"/><path d="m8.5 18.5 3.5 3.5 3.5-3.5"/>',
    write: '<path d="M12 21V9"/><path d="m7 13 5-5 5 5"/><path d="M5 3h14"/>',
    sim: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
    file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5"/><path d="M12 17v-6"/><path d="m9.5 13.5 2.5-2.5 2.5 2.5"/>',
    set: '<path d="M4 6h10M18 6h2M4 12h2M10 12h10M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="8" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
    drone: '<circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8 8l8 8M16 8l-8 8"/>',
    refresh: '<path d="M21 12a9 9 0 0 1-15.5 6.2L3 16"/><path d="M3 12A9 9 0 0 1 18.5 5.8L21 8"/><path d="M21 3v5h-5"/><path d="M3 21v-5h5"/>',
    current: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2Z"/><path d="M17 21v-8H7v8"/><path d="M7 3v5h8"/>'
};

const svg = (name: keyof typeof ICONS, size: number) =>
    `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;

type Card = { action: string; title: string; text: string; icon: keyof typeof ICONS; size?: 'big' | 'primary'; disabled?: boolean; chips?: string[] };

function card(item: Card) {
    const size = item.size ? ` autopilot-card--${item.size}` : '';
    return `
        <button type="button" class="autopilot-card${size}" data-action="${item.action}"${item.disabled ? ' disabled' : ''}>
            <span class="autopilot-card__icon" aria-hidden="true">${svg(item.icon, item.size === 'big' ? 32 : 26)}</span>
            <span class="autopilot-card__body">
                <span class="autopilot-card__title">${escapeHtml(item.title)}</span>
                <span class="autopilot-card__text">${escapeHtml(item.text)}</span>
                ${item.chips ? `<span class="autopilot-card__chips">${item.chips.map((chip) => `<span>${escapeHtml(chip)}</span>`).join('')}</span>` : ''}
            </span>
        </button>`;
}

type Common = {
    changedCount: number;
    fileInputId: string;
    flash: FlashMessage | null;
    isDroneBusy: boolean;
    isLoadingSource: boolean;
    isSavingSource: boolean;
    isSourceDirty: boolean;
    sourceWritable: boolean;
    state: AutopilotSettingsState;
    summary: { total: number; documented: number; constrained: number };
};

export const flashBlock = (flash: FlashMessage | null) => (flash
    ? `<div class="autopilot-flash autopilot-flash--${flash.kind}" role="status"><span class="autopilot-flash__text">${escapeHtml(flash.text)}</span><button type="button" class="autopilot-flash__close" data-action="dismiss-flash" aria-label="Закрыть сообщение">&times;</button></div>`
    : '');
const progressBlock = (busy: boolean) => `<div id="autopilot-drone-progress" class="autopilot-home__progress" role="status"${busy ? '' : ' hidden'}>Подключаюсь к дрону…</div>`;
const fileInput = (id: string) => `<input id="${id}" type="file" accept=".properties,text/plain" hidden>`;

function comparisonTable() {
    const { templateName, rows } = getAutopilotProfileComparison();
    const body = rows.map(({ key, value, baseline, unit }) => {
        const label = flightParameters.get(key);
        const title = label ? `<strong>${escapeHtml(label)}</strong><code>${escapeHtml(key)}</code>` : `<code>${escapeHtml(key)}</code>`;
        const cell = typeof value === 'number'
            ? `<button type="button" data-action="edit-profile-param" data-key="${escapeHtml(key)}" title="Открыть параметр в редакторе">${title}</button>`
            : title;
        const format = (v: string | number) => escapeHtml(String(v)) + (unit ? ` ${escapeHtml(unit)}` : '');
        return `<tr><th scope="row">${cell}</th><td>${baseline === undefined ? 'Нет в шаблоне' : format(baseline)}</td><td>${format(value)}</td></tr>`;
    }).join('');
    return `<section class="autopilot-exchange__comparison" aria-labelledby="ap-comparison-title">
        <h4 id="ap-comparison-title">Отличия от шаблона <span>${rows.length}</span></h4>
        <p>${escapeHtml(templateName)}</p>
        ${rows.length ? `<div class="autopilot-exchange__scroll" tabindex="0" role="region" aria-label="Изменённые значения">
            <table><thead><tr><th scope="col">Параметр</th><th scope="col">Шаблон</th><th scope="col">Профиль</th></tr></thead><tbody>${body}</tbody></table></div>`
            : '<p class="autopilot-exchange__empty">Все значения совпадают с шаблоном.</p>'}
        <button type="button" class="autopilot-link autopilot-link--danger" data-action="reset">Сбросить к шаблону</button>
    </section>`;
}

export function renderAutopilotParamsHome(params: Common) {
    return `<div class="autopilot-home autopilot-exchange">
        ${flashBlock(params.flash)}
        <header class="autopilot-exchange__header">
            <h3 tabindex="-1" data-view-heading>${escapeHtml(params.state.sourceFileName || 'Текущий профиль')}</h3>
            <p>${pluralize(params.summary.total, 'параметр', 'параметра', 'параметров')} · Обновлён ${escapeHtml(formatDateTime(params.state.updatedAt))}</p>
        </header>
        ${legacyTeachingCeiling(params.state) === 'ambiguous' ? `
            <div class="autopilot-flash autopilot-flash--info">
                <span class="autopilot-flash__text">В профиле сохранён потолок 50 м от точки старта.</span>
                <button type="button" class="autopilot-action-btn autopilot-action-btn--ghost" data-set-param="${MAX_ALTITUDE_PARAMETER}" data-set-value="${TEACHING_MAX_ALTITUDE_M}">Применить учебный потолок ${TEACHING_MAX_ALTITUDE_M} м</button>
            </div>` : ''}
        <div class="autopilot-exchange__layout">
            <div class="autopilot-exchange__actions">
                <section aria-label="Файл профиля"><h4>Файл профиля</h4><div class="autopilot-profile-actions">
                    ${card({ action: 'pick:to-sim', icon: 'sim', title: 'Загрузить в симулятор', text: 'Файл .properties, готовый профиль или мастер настройки.' })}
                    ${card({ action: 'export', icon: 'file', title: 'Скачать профиль', text: 'Сохранить текущие значения в файл .properties.' })}
                </div>${params.sourceWritable ? `<button type="button" class="autopilot-link" data-action="save-source"${params.isSavingSource || !params.isSourceDirty ? ' disabled' : ''}>Сохранить в исходный файл</button>` : ''}</section>
                <section aria-label="Плата по USB"><h4>Плата по USB</h4><div class="autopilot-profile-actions">
                    ${card({ action: 'drone-read', icon: 'read', title: 'Прочитать с дрона', text: 'Открыть параметры подключённого Пионера.', disabled: params.isDroneBusy })}
                    ${card({ action: 'pick:to-drone', icon: 'write', title: 'Записать на дрон', text: 'Выбрать профиль и проверить изменения перед записью.', disabled: params.isDroneBusy })}
                </div>${progressBlock(params.isDroneBusy)}</section>
            </div>
            ${comparisonTable()}
        </div>
        ${fileInput(params.fileInputId)}
    </div>`;
}

const presetCards = (disabled: boolean) => AUTOPILOT_PRESETS.map((preset) => card({
    action: `preset:${preset.id}`, icon: 'set', title: preset.title, text: preset.summary, chips: preset.highlights, disabled
})).join('');

/** Второй шаг: откуда взять настройки (для записи на дрон или для симулятора). */
export function renderAutopilotParamsPick(params: Common & { mode: PickMode }) {
    const toDrone = params.mode === 'to-drone';
    const heading = toDrone ? 'Что записать на дрон?' : 'Какие настройки применить в симуляторе?';
    const lead = toDrone
        ? 'Выберите источник. Сначала покажем, что в нём и что изменится (дрон для этого не нужен), и только потом можно записать на дрон. Калибровки и номер борта по умолчанию не пишутся.'
        : 'Выберите источник. Сначала покажем, что в нём и что изменится, и только потом применим в симуляторе. Вернуть исходные можно кнопкой «Сбросить к шаблону».';
    const current = toDrone
        ? card({ action: 'drone-write', size: 'primary', icon: 'current', title: 'Профиль, открытый в окне', text: `${params.state.sourceFileName || 'профиль не загружен'}: ${params.summary.total} параметров, изменено ${params.changedCount}. Если загрузили файл или набор, запишите его отсюда.`, disabled: params.isDroneBusy })
        : '';
    const sourceCards = toDrone
        ? ''
        : `${card({ action: 'drone-read', icon: 'drone', title: 'Профиль с дрона', text: 'Подключиться к настоящему дрону и взять его параметры.', disabled: params.isDroneBusy })}
           ${card({ action: 'reload-source', icon: 'refresh', title: 'Загрузить исходный профиль', text: 'Заменить текущие настройки симулятора значениями из исходного файла.', disabled: params.isLoadingSource })}`;
    return `
        <div class="autopilot-home">
            <div class="autopilot-home__inner">
                ${flashBlock(params.flash)}
                <h3 class="autopilot-home__heading" tabindex="-1" data-view-heading>${heading}</h3>
                <p class="autopilot-home__lead">${lead}</p>
                ${current}
                ${toDrone ? '' : card({ action: 'open-wizard', size: 'primary', icon: 'set', title: 'Мастер настройки', text: 'Выбрать основу для симулятора и проверить изменения перед сохранением.' })}
                <h4 class="autopilot-home__group">Готовые профили</h4>
                <div class="autopilot-home__grid">${presetCards(params.isDroneBusy)}</div>
                <h4 class="autopilot-home__group">Другие источники</h4>
                <div class="autopilot-home__grid">
                    ${card({ action: 'trigger-import', icon: 'file', title: 'Файл с компьютера', text: 'Выберите файл .properties, например профиль настоящего дрона. Сначала покажем, что в нём.' })}
                    ${sourceCards}
                </div>
                ${progressBlock(params.isDroneBusy)}
                ${fileInput(params.fileInputId)}
            </div>
        </div>
    `;
}
