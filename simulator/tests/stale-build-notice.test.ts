import { expect, test } from '@jest/globals';
// @ts-expect-error jsdom is supplied as a runtime dependency.
import { JSDOM } from 'jsdom';
import { installStaleBuildNotice } from '../public/modules/app/stale-build-notice.js';

test('при сбое загрузки чанка после выкладки появляется одна полоса с кнопкой, страница сама не перезагружается', () => {
    const dom = new JSDOM('<body></body>', { url: 'https://example.test/' });
    const saved = { window: globalThis.window, document: globalThis.document };
    Object.defineProperty(globalThis, 'window', { value: dom.window, configurable: true });
    Object.defineProperty(globalThis, 'document', { value: dom.window.document, configurable: true });
    try {
        installStaleBuildNotice();
        const event = new dom.window.Event('vite:preloadError', { cancelable: true });
        dom.window.dispatchEvent(event);
        dom.window.dispatchEvent(new dom.window.Event('vite:preloadError', { cancelable: true }));
        expect(event.defaultPrevented).toBe(true);
        expect(dom.window.document.querySelectorAll('#stale-build-notice')).toHaveLength(1);
        expect(dom.window.document.querySelector('#stale-build-notice button')?.textContent).toBe('Обновить');
    } finally {
        for (const [key, value] of Object.entries(saved)) {
            if (value === undefined) delete (globalThis as Record<string, unknown>)[key];
            else Object.defineProperty(globalThis, key, { value, configurable: true });
        }
    }
});
