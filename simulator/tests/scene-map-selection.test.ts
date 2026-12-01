import { jest } from '@jest/globals';
// @ts-expect-error jsdom is used by the project's DOM tests without @types/jsdom.
import { JSDOM } from 'jsdom';
import { REVISION } from '../public/modules/environment/kudrovo/plan.js';
import type { BindingOptions } from '../public/modules/ui/scene-manager/bindings/shared.js';
import { beginMapSelection, selectKudrovo } from '../public/modules/environment/kudrovo/loader.js';
import { registerSceneIoBindings } from '../public/modules/ui/scene-manager/bindings/scene-io.js';

test('a later map choice cancels a pending scene file and clears the previous loading indicator', async () => {
    const dom = new JSDOM('<button></button><span id="kudrovo-load-status"></span><input id="scene-import-input" type="file">');
    const document = dom.window.document as Document;
    const globals = ['document', 'window', 'FileReader'] as const;
    const originals = new Map(globals.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    const raw = JSON.stringify({ format: 'pioneer-scene', version: 3, objects: [{ sceneType: 'map-kudrovo', mapVersion: REVISION }] });
    let finishRead!: () => Promise<void>;
    let finishFetch!: (response: Response) => void;
    jest.spyOn(dom.window.FileReader.prototype, 'readAsText').mockImplementation(function (this: FileReader) {
        finishRead = async () => { await this.onload?.call(this, { target: { result: raw } } as ProgressEvent<FileReader>); };
    });
    jest.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise(resolve => { finishFetch = resolve; }));
    try {
        for (const name of globals) {
            Object.defineProperty(globalThis, name, { configurable: true, value: name === 'window' ? dom.window : dom.window[name] });
        }
        const apply = jest.fn(), render = jest.fn(), add = jest.fn();
        const button = document.querySelector('button')!;
        const status = document.getElementById('kudrovo-load-status')!;
        const input = document.querySelector('input')!;
        const pending = selectKudrovo(button, apply);
        expect(button.disabled).toBe(true);
        expect(status.textContent).toContain('Загружаем');

        registerSceneIoBindings({ callbacks: { sceneManager: { list: () => [], add, clearSelection: jest.fn() } }, render } as unknown as BindingOptions);
        Object.defineProperty(input, 'files', { value: [new dom.window.File([raw], 'scene.json')] });
        input.dispatchEvent(new dom.window.Event('change'));
        const importing = finishRead();
        expect(button.disabled).toBe(false);
        expect(button.hasAttribute('aria-busy')).toBe(false);
        expect(status.textContent).toBe('');

        beginMapSelection();
        finishFetch(Response.json({ version: 1, snapshot: REVISION, extent: [{}], buildings: [{}] }));
        await Promise.all([pending, importing]);
        expect(apply).not.toHaveBeenCalled();
        expect(add).not.toHaveBeenCalled();
        expect(render).not.toHaveBeenCalled();
    } finally {
        jest.restoreAllMocks();
        dom.window.close();
        originals.forEach((previous, name) => {
            if (previous) Object.defineProperty(globalThis, name, previous);
            else Reflect.deleteProperty(globalThis, name);
        });
    }
});
