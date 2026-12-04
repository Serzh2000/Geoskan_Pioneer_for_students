/** Single-use transfer between two public pages opened consecutively in this tab. */
type Cursor = { sid: string; seq: number; activeMs: number; entryPath: string; sourceHost: string };
const key = 'pioneer.guestNavigation';
const lifetime = 60_000;
const course = /^\/uroki\/(lua|python|blockly|python-sdk2|bricks)(?:\/[a-z0-9][a-z0-9_-]{0,63})?\/?$/;
const simulator = /^\/(?:index\.html|simulator\/?|demo=(?:admin|teacher|student))?$/;

function publicPage(path: string): boolean {
    return path === '/' || path === '/uroki/' || course.test(path);
}

export function clearGuestNavigation() {
    try { window.sessionStorage.removeItem(key); } catch { /* storage unavailable */ }
}

export function readGuestNavigation(): Cursor | undefined {
    try {
        const raw = window.sessionStorage.getItem(key);
        if (!raw) return;
        clearGuestNavigation();
        const transfer = JSON.parse(raw);
        if (!Number.isFinite(transfer.until) || transfer.until < Date.now() || transfer.until > Date.now() + lifetime
            || transfer.to !== window.location.pathname || typeof transfer.sid !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(transfer.sid)
            || !Number.isSafeInteger(transfer.seq) || transfer.seq < 1 || !Number.isFinite(transfer.activeMs) || transfer.activeMs < 0
            || typeof transfer.sourceHost !== 'string' || transfer.sourceHost.length > 253 || /[/?#@\\\s]/.test(transfer.sourceHost)
            || (!publicPage(transfer.entryPath) && !simulator.test(transfer.entryPath))) return;
        if (transfer.reload === true) {
            const navigation = window.performance.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming | undefined;
            if (navigation?.type !== 'reload' || transfer.from !== transfer.to
                || (!publicPage(transfer.to) && !simulator.test(transfer.to))) return;
        } else {
            const ref = new URL(document.referrer);
            if (ref.origin !== window.location.origin || ref.pathname !== transfer.from
                || !publicPage(transfer.from) || !publicPage(transfer.to)) return;
        }
        return transfer;
    } catch { return; }
}

export function guestDestination(click: MouseEvent): string | null {
    const anchor = (click.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!anchor || click.defaultPrevented || click.button || click.metaKey || click.ctrlKey || click.shiftKey || click.altKey
        || (anchor.target && anchor.target !== '_self') || anchor.hasAttribute('download')) return null;
    const url = new URL(anchor.href);
    return url.origin === window.location.origin && url.pathname !== window.location.pathname
        && publicPage(window.location.pathname) && publicPage(url.pathname) ? url.pathname : null;
}

export function transferGuestNavigation(destination: string | null, visit: Cursor, remainingMs: number) {
    if (remainingMs <= 0) return;
    const { sid, seq, activeMs, entryPath, sourceHost } = visit;
    const from = window.location.pathname;
    if (!destination && !publicPage(from) && !simulator.test(from)) return;
    try { window.sessionStorage.setItem(key, JSON.stringify({ from, to: destination || from, reload: !destination,
        until: Date.now() + Math.min(lifetime, remainingMs),
        sid, seq, activeMs, entryPath, sourceHost })); } catch { /* The next document can start a fresh visit. */ }
}
