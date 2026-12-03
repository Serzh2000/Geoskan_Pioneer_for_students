import type { Group } from 'three';
import type { Plan } from './plan.js';

let factory: (() => Group) | undefined;
let pending: Promise<void> | undefined;
let publishedSnapshot: string | undefined;

export function isKudrovoSnapshot(value: unknown): value is string {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value)) return false;
    const time = Date.parse(value);
    return Number.isFinite(time) && new Date(time).toISOString() === value.replace('Z', '.000Z');
}

export function prepareKudrovo(revision?: string) {
    if (!pending)
        pending = Promise.all([
            import('./scene.js'),
            fetch(new URL('../../../assets/maps/kudrovo/kudrovo-plan.json', import.meta.url)).then(async (res) => {
                if (!res.ok) throw new Error('Не удалось загрузить карту Кудрова');
                const p: Plan = await res.json();
                if (p?.version !== 1 || !isKudrovoSnapshot(p.snapshot) || !p.extent?.length || !p.buildings?.length)
                    throw new Error('Неверная версия плана Кудрова');
                return p;
            })
        ])
            .then(([module, plan]) => {
                factory = () => module.createKudrovo(plan);
                publishedSnapshot = plan.snapshot;
            })
            .catch((e) => {
                pending = undefined;
                throw e;
            });
    return pending.then(() => {
        if (!isKudrovoPrepared(revision)) throw new Error('Версия карты Кудрова недоступна');
    });
}
export function isKudrovoPrepared(revision?: string) {
    // Scene coordinates are relative to the fixed START. Older snapshots can
    // use the current plan in place, keeping object and drone coordinates.
    return publishedSnapshot !== undefined &&
        (revision === undefined || (isKudrovoSnapshot(revision) && revision <= publishedSnapshot));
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
