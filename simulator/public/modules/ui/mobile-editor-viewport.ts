const MOBILE_EDITOR_QUERY = '(max-width: 980px)';
const TEXT_INPUT_SELECTOR = [
    'textarea',
    'input:not([type])',
    'input:is([type="text"], [type="search"], [type="email"], [type="tel"], [type="url"], [type="password"], [type="number"])',
    '.native-edit-context'
].join(', ');

type EditorViewportOptions = {
    onEditorResize?: () => void;
};

function isEditorInputFocused(editor: HTMLElement): boolean {
    const input = document.activeElement as HTMLElement | null;
    if (!input || input.matches(':disabled, [readonly], [inputmode="none"]')) return false;
    if (!input.matches(TEXT_INPUT_SELECTOR) && !input.isContentEditable) return false;
    if (editor.contains(input)) return true;

    // Blockly can place an inline field in its widget container under <body>.
    return input.classList.contains('blocklyHtmlInput')
        && Boolean(editor.querySelector('#blockly-editor-root:not(.editor-mode-root--hidden)'));
}

export function initMobileEditorViewport(options: EditorViewportOptions = {}): void {
    const editor = document.getElementById('editor-panel');
    const content = editor?.querySelector<HTMLElement>('.panel-content--editor');
    if (!editor || !content) return;
    const media = window.matchMedia(MOBILE_EDITOR_QUERY);
    const viewport = window.visualViewport;
    let pending = false;
    let appliedInset = 0;
    let appliedHeight = '';

    const applyKeyboardLayout = () => {
        pending = false;
        const keyboardCanOverlay = media.matches && editor.classList.contains('active')
            && isEditorInputFocused(editor) && viewport && Math.abs(viewport.scale - 1) < 0.01;
        const inset = keyboardCanOverlay
            ? Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop))
            : 0;
        const height = inset > 0 && viewport
            ? `${Math.max(220, Math.floor(viewport.height - Math.max(0, content.getBoundingClientRect().top - viewport.offsetTop) - 12))}px`
            : '';

        if (inset === appliedInset && height === appliedHeight) return;
        appliedInset = inset;
        appliedHeight = height;
        document.body.classList.toggle('mobile-editor-focused', inset > 0);
        document.documentElement.style.setProperty('--mobile-keyboard-inset', `${inset}px`);
        if (height) content.style.height = height;
        else content.style.removeProperty('height');

        // Dispatching a window resize here would wake this handler again on the next frame.
        options.onEditorResize?.();
    };

    const scheduleLayout = () => {
        if (pending) return;
        pending = true;
        window.requestAnimationFrame(applyKeyboardLayout);
    };

    document.addEventListener('focusin', scheduleLayout);
    document.addEventListener('focusout', scheduleLayout);
    window.addEventListener('resize', scheduleLayout);
    window.addEventListener('orientationchange', scheduleLayout);
    window.addEventListener('sidebar-panel-change', scheduleLayout);
    viewport?.addEventListener('resize', scheduleLayout);
    viewport?.addEventListener('scroll', scheduleLayout);
    if (typeof media.addEventListener === 'function') media.addEventListener('change', scheduleLayout);
    else media.addListener(scheduleLayout);
    scheduleLayout();
}
