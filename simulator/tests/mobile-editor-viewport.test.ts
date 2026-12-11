import { expect, jest, test } from '@jest/globals';
// @ts-expect-error jsdom is used by the project's DOM tests without @types/jsdom.
import { JSDOM } from 'jsdom';
import { initMobileEditorViewport } from '../public/modules/ui/mobile-editor-viewport.js';

test('only a real keyboard overlap adjusts the mobile editor, with one layout per change', () => {
    const dom = new JSDOM(`<!doctype html><body>
        <button id="outside">Сцена</button>
        <section id="editor-panel" class="active">
            <button>Запустить</button>
            <div class="panel-content--editor">
                <textarea></textarea>
                <div id="blockly-editor-root" class="editor-mode-root--hidden"></div>
            </div>
        </section>
        <div class="blocklyWidgetDiv"><input class="blocklyHtmlInput"></div>
    </body>`);
    const window = dom.window as Window & typeof globalThis;
    const document = window.document;
    const globals = ['window', 'document'] as const;
    const originals = globals.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
    try {
        Object.defineProperties(globalThis, {
            window: { configurable: true, value: window },
            document: { configurable: true, value: document }
        });
        window.matchMedia = () => ({ matches: true, addEventListener() {} }) as unknown as MediaQueryList;
        const viewport = Object.assign(new window.EventTarget(), { height: 844, offsetTop: 0, scale: 1 });
        Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
        Object.defineProperty(window, 'innerHeight', { configurable: true, value: 844 });
        const frames: FrameRequestCallback[] = [];
        window.requestAnimationFrame = callback => frames.push(callback);
        const frame = () => frames.splice(0).forEach(callback => callback(0));
        const resize = jest.fn();
        const windowResize = jest.fn();
        window.addEventListener('resize', windowResize);
        initMobileEditorViewport({ onEditorResize: resize });
        frame();

        document.querySelector('textarea')!.focus();
        frame();
        expect(resize).not.toHaveBeenCalled();
        expect(document.body.classList.contains('mobile-editor-focused')).toBe(false);

        viewport.height = 544;
        viewport.dispatchEvent(new window.Event('resize'));
        viewport.dispatchEvent(new window.Event('scroll'));
        frame();
        expect(document.body.classList.contains('mobile-editor-focused')).toBe(true);
        expect(document.documentElement.style.getPropertyValue('--mobile-keyboard-inset')).toBe('300px');
        expect(resize).toHaveBeenCalledTimes(1);
        expect(windowResize).not.toHaveBeenCalled();
        expect(frames).toHaveLength(0);

        viewport.dispatchEvent(new window.Event('resize'));
        frame();
        expect(resize).toHaveBeenCalledTimes(1);

        document.querySelector<HTMLButtonElement>('#editor-panel button')!.focus();
        frame();
        expect(document.body.classList.contains('mobile-editor-focused')).toBe(false);
        expect(resize).toHaveBeenCalledTimes(2);

        document.getElementById('blockly-editor-root')!.classList.remove('editor-mode-root--hidden');
        document.querySelector<HTMLInputElement>('.blocklyHtmlInput')!.focus();
        frame();
        expect(document.body.classList.contains('mobile-editor-focused')).toBe(true);

        viewport.scale = 2;
        viewport.dispatchEvent(new window.Event('resize'));
        frame();
        expect(document.body.classList.contains('mobile-editor-focused')).toBe(false);
        expect(windowResize).not.toHaveBeenCalled();
    } finally {
        dom.window.close();
        for (const [key, descriptor] of originals) {
            if (descriptor) Object.defineProperty(globalThis, key, descriptor);
            else Reflect.deleteProperty(globalThis, key);
        }
    }
});
