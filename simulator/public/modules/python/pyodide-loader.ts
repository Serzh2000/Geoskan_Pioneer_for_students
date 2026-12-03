import { log } from '../shared/logging/logger.js';
import { installPioneerSdkModule } from './pioneer-sdk-module.js';

let pyodideInstance: any = null;
let pyodideLoadPromise: Promise<any> | null = null;
let moduleAttempt = 0;

/** Рантайм Python уже загружен: первый запуск программы тянет Pyodide (десятки мегабайт) и занимает до минуты. */
export const isPyodideReady = (): boolean => pyodideInstance !== null;

export async function ensurePyodide(): Promise<any> {
    if (pyodideInstance) return pyodideInstance;
    if (pyodideLoadPromise) return pyodideLoadPromise;

    pyodideLoadPromise = (async () => {
        log('[Python] Загрузка рантайма (Pyodide)...', 'info');
        const indexURL = new URL('vendor/pyodide/', document.baseURI).href;
        const entry = new URL('pyodide.mjs', indexURL);
        if (moduleAttempt) entry.searchParams.set('retry', String(moduleAttempt));
        const { loadPyodide } = await import(/* @vite-ignore */ entry.href).catch(error => {
            moduleAttempt++;
            throw error;
        });
        const runtime = await loadPyodide({ indexURL });
        await installPioneerSdkModule(runtime);
        pyodideInstance = runtime;
        log('[Python] Рантайм готов.', 'success');
        return runtime;
    })().catch((cause) => {
        pyodideLoadPromise = null;
        throw new Error('Не удалось загрузить среду Python с сервера симулятора. Повторите попытку.', { cause });
    });

    return pyodideLoadPromise;
}
