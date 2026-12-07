/**
 * Время от начала навигации до готовой страницы (ушёл экран загрузки). По нему видно, сколько ждут на медленных
 * машинах, а визит без этого события значит, что страница так и не открылась. Один раз на загрузку страницы.
 */
const MAX_READY_MS = 1_799_999;
let readyMs: number | null = null;
let sent = false;
let sender: ((ms: number) => boolean) | null = null;

/** Журнал визита принимает время загрузки; false — визита нет, и событие ждёт следующего. */
export function setAppReadySender(next: (ms: number) => boolean): void {
    sender = next;
}

function send(): void {
    if (readyMs !== null && !sent) sent = Boolean(sender?.(Math.min(readyMs, MAX_READY_MS)));
}

export function markAppReady(now = window.performance.now()): void {
    readyMs = Math.max(0, Math.round(now));
    send();
}

/** Начался визит: если страница уже готова, время её загрузки уходит первым событием. */
export function flushAppReady(): void {
    send();
}
