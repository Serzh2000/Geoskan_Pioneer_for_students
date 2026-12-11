/* The reference and message history use the editor's reading pane. */
export type EditorDrawerId = 'docs' | 'notifications';

export const EDITOR_DRAWER_OPEN_EVENT = 'editor-drawer:open';

export function announceEditorDrawerOpen(id: EditorDrawerId): void {
    document.dispatchEvent(new CustomEvent<EditorDrawerId>(EDITOR_DRAWER_OPEN_EVENT, { detail: id }));
}

/** Shared disclosure state and focus restoration for editor utility panels. */
export function setEditorDrawerState(panel: HTMLElement, button: HTMLElement, open: boolean, label: string): void {
    const restoreFocus = !open && panel.contains(document.activeElement);
    panel.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    button.setAttribute('aria-controls', panel.id);
    button.setAttribute('aria-label', `${open ? 'Закрыть' : 'Открыть'} ${label}`);
    button.title = `${open ? 'Закрыть' : 'Открыть'} ${label}`;
    if (restoreFocus) button.focus({ preventScroll: true });
}
