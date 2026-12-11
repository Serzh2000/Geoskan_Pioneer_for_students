import { EDITOR_DRAWER_OPEN_EVENT, announceEditorDrawerOpen, setEditorDrawerState } from './editor-drawers.js';

/*
 * API reference drawer inside the code editor, next to the terminal and the
 * notification center. The reference itself is still rendered by
 * ui/api-docs into #api-docs - that container is simply moved in here from
 * the (rail-hidden) docs sidebar panel, so every existing renderApiDocs()
 * call keeps working unchanged.
 */
export function initEditorDocs(): void {
    const toggleBtn = document.getElementById('editor-docs-toggle-btn');
    const closeBtn = document.getElementById('editor-docs-close-btn');
    const panel = document.getElementById('editor-docs');
    const body = document.getElementById('editor-docs-body');
    const docs = document.getElementById('api-docs');
    if (!toggleBtn || !closeBtn || !panel || !body) return;

    if (docs && docs.parentElement !== body) body.appendChild(docs);

    const close = () => {
        if (!panel.hidden) panel.dispatchEvent(new CustomEvent('editor-docs:closed'));
        setEditorDrawerState(panel, toggleBtn, false, 'справочник API');
    };

    const open = () => {
        announceEditorDrawerOpen('docs');
        setEditorDrawerState(panel, toggleBtn, true, 'справочник API');
        panel.dispatchEvent(new CustomEvent('editor-docs:opened'));
        body.querySelector<HTMLInputElement>('#api-docs-search')?.focus({ preventScroll: true });
    };

    toggleBtn.addEventListener('click', () => (panel.hidden ? open() : close()));
    setEditorDrawerState(panel, toggleBtn, false, 'справочник API');
    closeBtn.addEventListener('click', close);

    document.addEventListener(EDITOR_DRAWER_OPEN_EVENT, (event) => {
        if ((event as CustomEvent<string>).detail !== 'docs') close();
    });
    const editor = document.getElementById('editor-panel');
    if (editor && typeof MutationObserver !== 'undefined') new MutationObserver(() => {
        if (!editor.classList.contains('active') && !panel.hidden) close();
    }).observe(editor, { attributes: true, attributeFilter: ['class'] });

    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && !event.defaultPrevented && !panel.hidden
            && (panel.contains(document.activeElement) || document.activeElement === toggleBtn)
            && document.getElementById('editor-panel')?.classList.contains('active')) {
            // Escape first dismisses a native category selector's popup.
            if (event.target instanceof HTMLSelectElement) return;
            event.preventDefault();
            close();
        }
    });
}
