import { esc, ICON, inboxButton } from './cabinet-kit.js';

type Section = { id: string; label: string; icon: string };
type Frame = {
    staff?: boolean;
    title: string;
    identity: string[];
    sections: Section[];
    active: string;
    body: string;
    scope?: string;
    busy?: boolean;
    inert?: boolean;
};

const tools = [
    { action: 'classes-open', label: 'Классы', icon: ICON.users },
    { action: 'report-open', label: 'Отчёт CSV', icon: ICON.download }
];

/** Keep native selection and keyboard behaviour while allowing the visible value to wrap. */
export function cabinetPicker(select: string, value: string): string {
    return `<span class="cab-picked-field">${select}<span aria-hidden="true" data-cab-picked>${esc(value)}</span></span>`;
}

export function renderCabinetFrame(frame: Frame): string {
    const prefix = frame.staff ? 'cabt' : 'cab';
    const contentId = frame.staff ? 'cabt-content' : 'cab-main';
    const disabled = frame.busy ? ' disabled' : '';
    const sections = frame.sections.map(({ id, label, icon }) => {
        const active = frame.active === id;
        const action = frame.staff ? `data-act="tab" data-view="${id}"` : `data-cab-tab="${id}"`;
        return `<button type="button" role="tab" class="cab-frame-link ${frame.staff ? 'cabt-tab' : 'cab-nav__btn'}${active ? ' is-active' : ''}" id="${prefix}-nav-${id}" aria-selected="${active}" aria-controls="${contentId}" tabindex="${active ? 0 : -1}" data-cab-target="${id}" ${action}${disabled}>${icon}<span>${esc(label)}</span></button>`;
    });
    const options = frame.sections.map(({ id, label }) =>
        `<option value="${id}"${frame.active === id ? ' selected' : ''}>${esc(label)}</option>`).join('');
    const toolOptions = frame.staff ? `<optgroup label="Инструменты">${tools.map(tool =>
        `<option value="@${tool.action}">${tool.label}</option>`).join('')}</optgroup>` : '';
    const picker = cabinetPicker(`<select class="cab-input" aria-label="Раздел кабинета" data-cab-section${disabled}>${options}${toolOptions}</select>`,
        frame.sections.find(section => section.id === frame.active)?.label ?? '');
    return `<div class="cab-frame" role="dialog" aria-modal="true" aria-labelledby="${prefix}-title"${frame.inert ? ' inert aria-hidden="true"' : ''}>
        <header class="cab-frame-head">
            <div class="cab-frame-title"><img src="/favicon.svg" alt="" width="38" height="38"><div>
                <h2 id="${prefix}-title">${frame.title}</h2>
                <p>${frame.identity.filter(Boolean).map(esc).join(' · ')}</p>
            </div></div>
            <div class="cab-frame-actions">${inboxButton()}<button type="button" class="cab-btn cab-btn--ghost cab-btn--icon" ${frame.staff ? 'data-act="close"' : 'data-cab-close'} aria-label="Закрыть кабинет" title="Закрыть кабинет">${ICON.close}</button></div>
        </header>
        <aside class="cab-frame-side">
            ${frame.scope ?? ''}
            <nav class="cab-frame-links" role="tablist" aria-label="Разделы кабинета" aria-orientation="vertical">${sections.join('')}</nav>
            <label class="cab-frame-picker"><span>Раздел</span>${picker}</label>
            ${frame.staff ? `<div class="cab-frame-tools">${tools.map(tool =>
                `<button type="button" class="cab-frame-link" data-act="${tool.action}"${disabled}>${tool.icon}<span>${tool.label}</span></button>`).join('')}</div>` : ''}
        </aside>
        <main class="cab-frame-main ${frame.staff ? 'cabt-content' : 'cab-main'}" id="${contentId}" tabindex="0" role="tabpanel" aria-labelledby="${prefix}-nav-${frame.active}" data-cab-current="${frame.active}">${frame.body}</main>
    </div>`;
}

export function focusCabinetNavigation(root: HTMLElement): void {
    const small = window.matchMedia?.('(max-width: 800px)').matches;
    root.querySelector<HTMLElement>(small ? '[data-cab-section]' : '[data-cab-target][aria-selected="true"]')?.focus({ preventScroll: true });
}

/** Bind to the overlay so replacing its contents preserves both navigation modes. */
export function bindCabinetNavigation(root: HTMLElement): void {
    root.addEventListener('change', event => {
        const picker = event.target as HTMLSelectElement;
        if (!picker.hasAttribute('data-cab-section')) return;
        const value = picker.value;
        if (value.startsWith('@')) {
            picker.value = root.querySelector<HTMLElement>('[data-cab-current]')!.dataset.cabCurrent!;
            root.querySelector<HTMLButtonElement>(`.cab-frame-tools [data-act="${value.slice(1)}"]`)?.click();
        } else {
            root.querySelector<HTMLButtonElement>(`[data-cab-target="${value}"]`)?.click();
        }
    });
    root.addEventListener('keydown', event => {
        const tab = event.target as HTMLElement;
        if (!tab.hasAttribute('data-cab-target') || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        const tabs = [...root.querySelectorAll<HTMLButtonElement>('[data-cab-target]:not(:disabled)')];
        if (!tabs.length) return;
        const index = tabs.indexOf(tab as HTMLButtonElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
            : (index + (event.key === 'ArrowDown' ? 1 : -1) + tabs.length) % tabs.length;
        event.preventDefault();
        tabs[next].focus();
        tabs[next].click();
    });
}
