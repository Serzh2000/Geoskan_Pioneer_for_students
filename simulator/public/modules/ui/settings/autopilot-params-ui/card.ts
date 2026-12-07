import type { AutopilotSettingsState } from '../autopilot-params-model.js';
import { escapeHtml } from './helpers.js';
import type { FlashMessage } from './types.js';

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

type Card = { action: string; title: string; text: string; icon: keyof typeof ICONS; size?: 'big'; disabled?: boolean; chips?: string[] };

export function card(item: Card) {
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

/** Сведения о профиле симулятора, которые нужны экранам обоих разделов. */
export type Common = {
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

export const progressBlock = (busy: boolean) => `<div id="autopilot-drone-progress" class="autopilot-home__progress" role="status"${busy ? '' : ' hidden'}>Подключаюсь к дрону…</div>`;
export const fileInput = (id: string) => `<input id="${id}" type="file" accept=".properties,text/plain" hidden>`;
