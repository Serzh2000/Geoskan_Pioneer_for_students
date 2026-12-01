import type { Group } from 'three';
import type { Plan } from './plan.js';
import { REVISION } from './plan.js';

let factory: (() => Group) | undefined;
let pending: Promise<void> | undefined;

export function prepareKudrovo(revision = REVISION) {
    if (revision !== REVISION) return Promise.reject(new Error('Версия карты Кудрова недоступна'));
    if (!pending)
        pending = Promise.all([
            import('./scene.js'),
            fetch(new URL('../../../assets/maps/kudrovo/kudrovo-plan.json', import.meta.url)).then(async (res) => {
                if (!res.ok) throw new Error('Не удалось загрузить карту Кудрова');
                const p: Plan = await res.json();
                if (p.version !== 1 || p.snapshot !== revision || !p.extent.length || !p.buildings.length)
                    throw new Error('Неверная версия плана Кудрова');
                return p;
            })
        ])
            .then(([module, plan]) => {
                factory = () => module.createKudrovo(plan);
            })
            .catch((e) => {
                pending = undefined;
                throw e;
            });
    return pending;
}
export function isKudrovoPrepared() {
    return factory !== undefined;
}
export function createPreparedKudrovo() {
    return factory?.();
}

/** Keep synchronous scene-manager operations atomic. Build only after data and module are ready. */
let selection: AbortController | undefined;
export function beginMapSelection(): AbortSignal {
    selection?.abort();
    selection = new AbortController();
    const status = document.getElementById('kudrovo-load-status');
    if (status) status.textContent = '';
    return selection.signal;
}
export async function selectKudrovo(button: HTMLButtonElement, apply: () => void) {
    const signal = beginMapSelection();
    const status = document.getElementById('kudrovo-load-status');
    const releaseButton = () => {
        button.disabled = false;
        button.removeAttribute('aria-busy');
    };
    signal.addEventListener('abort', releaseButton, { once: true });
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    if (status) status.textContent = 'Загружаем Кудрово…';
    try {
        await prepareKudrovo();
        if (signal.aborted) return;
        if (status) status.textContent = 'Строим карту Кудрова…';
        await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        if (signal.aborted) return;
        apply();
        if (status) status.textContent = '';
    } catch {
        if (status && !signal.aborted) status.textContent = 'Не удалось открыть Кудрово. Попробуйте ещё раз.';
    } finally {
        signal.removeEventListener('abort', releaseButton);
        if (!signal.aborted) releaseButton();
    }
}
