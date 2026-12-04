import { clearGuestNavigation, guestDestination, readGuestNavigation, transferGuestNavigation } from './guest-navigation.js';

/** Pending events stay in memory. A same-tab navigation may transfer the visit cursor once. */
type Fields = { track?: string; questId?: string; detail?: string };
type GuestEvent = Fields & { seq: number; name: string; at: number };
type Visit = {
    sid: string; entryPath: string; sourceHost: string; events: GuestEvent[]; seq: number;
    activeMs: number; activeSince: number | null; lastActivity: number; suspended: boolean; focused: boolean;
    requests: number; debounce: number; timer: number; abort: AbortController;
};
let visit: Visit | null = null;
const activityWindowMs = 60_000;
const visitIdleMs = 30 * 60_000;
const tracks = ['blocks', 'lua', 'python', 'sdk2', 'bricks'];
const panels = ['editor-panel', 'telemetry-panel', 'drones-panel', 'drone-link-panel', 'manager-panel', 'gamepad-panel', 'settings-panel', 'account-panel'];
const questEvents = ['quest_open', 'hint_open', 'solution_open', 'predict', 'quest_check', 'quest_done', 'quest_leave'];
const controls: Record<string, string> = {
    'open-example-wizard': 'examples', 'open-autopilot-params-btn': 'autopilot'
};

export function accessSource(): { sourceHost?: string } {
    return visit?.sourceHost && !browserDeclinesMetrics() ? { sourceHost: visit.sourceHost } : {};
}

export function browserDeclinesMetrics(): boolean {
    if (typeof window === 'undefined') return false;
    const nav = window.navigator as Navigator & { globalPrivacyControl?: boolean };
    return nav?.doNotTrack === '1' || nav?.globalPrivacyControl === true;
}

function updateClock(v: Visit, now = window.performance.now()) {
    const ends = v.lastActivity + activityWindowMs;
    if (v.activeSince !== null) v.activeMs += Math.max(0, Math.min(now, ends) - v.activeSince);
    v.activeSince = !v.suspended && !document.hidden && v.focused && now < ends ? now : null;
}

function add(v: Visit, name: string, fields: Fields = {}) {
    if (v.events.length < 128) v.events.push({ seq: ++v.seq, name, at: Date.now(), ...fields });
}

async function flush(v: Visit, leaving = false) {
    if (visit !== v || !v.events.length || (v.requests && !leaving)) return;
    if (browserDeclinesMetrics()) { setGuestDiagnosticsActive(false); return; }
    updateClock(v);
    const events = v.events.slice(0, 30);
    v.requests++;
    try {
        const response = await fetch('/api/guest-sessions', {
            method: 'POST', credentials: 'same-origin', referrerPolicy: 'no-referrer', keepalive: true,
            headers: { 'Content-Type': 'application/json' }, signal: v.abort.signal,
            body: JSON.stringify({ sid: v.sid, entryPath: v.entryPath, sourceHost: v.sourceHost,
                activeSeconds: Math.floor(v.activeMs / 1000), events })
        });
        if (visit !== v) return;
        if (response.ok) v.events = v.events.filter(e => e.seq > events[events.length - 1].seq);
        else if (response.status === 401 || response.status === 403) setGuestDiagnosticsActive(false);
    } catch { /* Keep this batch for the next heartbeat. */ }
    finally { v.requests--; }
}

function enqueue(name: string, fields: Fields = {}) {
    const v = visit;
    if (!v || v.suspended || browserDeclinesMetrics()) return;
    add(v, name, fields);
    if (!v.debounce) v.debounce = window.setTimeout(() => { v.debounce = 0; void flush(v); }, 3000);
}

export function recordGuestMetric(name: string, fields: Fields = {}): void {
    if (!visit) return;
    const { track, questId, detail } = fields;
    const safe: Fields = {};
    if (questEvents.includes(name)) {
        if (track && tracks.includes(track)) safe.track = track;
        if (questId && /^[a-z0-9_-]{1,64}$/i.test(questId)) safe.questId = questId;
        if (name === 'predict' && (detail === 'right' || detail === 'wrong')) safe.detail = detail;
        if (name === 'hint_open' && detail && /^l\d{1,2}$/.test(detail)) safe.detail = detail;
        if (name === 'quest_check' && detail && /^(pass|fail|partial)\.(ref|starter|own|none)(\.shown)?$/.test(detail)) safe.detail = detail;
    } else if (name === 'mode_enter' && (detail === 'free' || detail === 'learning')) safe.detail = detail;
    else if (name === 'track_switch' && detail && tracks.includes(detail)) safe.detail = detail;
    else if (name !== 'map_open' && name !== 'cabinet_open') return;
    enqueue(name, safe);
}

export function recordGuestError(detail: 'runtime' | 'script' | 'resource' | 'network' | 'unknown'): void {
    enqueue('error', { detail });
}

function visitId(crypto: Crypto) {
    if (crypto.randomUUID) return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

export function setGuestDiagnosticsActive(guest: boolean, page?: Fields & { entryPath: string }): void {
    if (typeof window === 'undefined' || !window.document) return;
    if (!guest || browserDeclinesMetrics()) {
        clearGuestNavigation();
        if (visit) {
            visit.abort.abort();
            window.clearTimeout(visit.debounce);
            window.clearInterval(visit.timer);
            visit = null;
        }
        return;
    }
    if (visit) return;
    const crypto = window.crypto;
    if (!crypto?.getRandomValues) return;
    // randomUUID is limited to secure contexts; local-network deployments can still use getRandomValues.
    const continuation = readGuestNavigation();
    const sid = continuation?.sid ?? visitId(crypto);
    let sourceHost = '';
    try {
        const ref = new URL(document.referrer);
        if (['http:', 'https:'].includes(ref.protocol) && ref.origin !== window.location.origin) sourceHost = ref.hostname;
    } catch { /* direct visit */ }
    const path = window.location.pathname;
    // Arbitrary paths can contain personal slugs or invite tokens.
    const entryPath = continuation?.entryPath ?? page?.entryPath ?? (/^\/(?:index\.html|simulator\/?|demo=(?:admin|teacher|student))?$/.test(path) ? path : '/');
    const v: Visit = { sid, entryPath, sourceHost: continuation?.sourceHost ?? sourceHost, events: [], seq: continuation?.seq ?? 0,
        activeMs: continuation?.activeMs ?? 0, activeSince: null, lastActivity: window.performance.now(),
        suspended: false, focused: document.hasFocus(),
        requests: 0, debounce: 0, timer: 0, abort: new window.AbortController() };
    visit = v;
    const options = { signal: v.abort.signal };
    const activity = () => {
        if (v.suspended || document.hidden || !v.focused || browserDeclinesMetrics()) return;
        const now = window.performance.now();
        updateClock(v, now);
        if (now - v.lastActivity >= visitIdleMs) {
            setGuestDiagnosticsActive(false);
            setGuestDiagnosticsActive(true, page);
            return;
        }
        v.lastActivity = now;
        v.activeSince = now;
    };
    const checkpoint = (leaving = false) => {
        if (v.suspended) return;
        add(v, 'heartbeat');
        void flush(v, leaving);
    };
    updateClock(v);
    if (!continuation) add(v, 'session_start');
    if (page || continuation) add(v, 'page_open', { detail: page?.detail ?? 'simulator', track: page?.track, questId: page?.questId });
    void flush(v);
    v.timer = window.setInterval(() => { if (v.activeSince !== null) checkpoint(); }, 30_000);
    window.addEventListener('focus', () => { v.focused = true; activity(); }, options);
    window.addEventListener('blur', () => { v.focused = false; updateClock(v); checkpoint(true); }, options);
    document.addEventListener('visibilitychange', () => {
        v.focused = document.hasFocus();
        if (document.hidden) { updateClock(v); checkpoint(true); }
        else activity();
    }, options);
    // Input is only an activity signal. The handlers never read event data.
    for (const name of ['pointermove', 'pointerdown', 'scroll', 'keydown', 'touchmove']) {
        document.addEventListener(name, activity, { ...options, passive: true, capture: true });
    }
    let destination: string | null = null;
    document.addEventListener('click', event => { destination = guestDestination(event); }, options);
    window.addEventListener('pagehide', () => {
        v.suspended = true;
        updateClock(v);
        add(v, 'heartbeat');
        void flush(v, true);
        if (!browserDeclinesMetrics()) transferGuestNavigation(destination, v, visitIdleMs - (window.performance.now() - v.lastActivity));
    }, options);
    window.addEventListener('pageshow', event => {
        if (event.persisted && destination) {
            // This document's sequence has already been passed to another page.
            setGuestDiagnosticsActive(false);
            setGuestDiagnosticsActive(true, page);
            return;
        }
        v.suspended = false; v.focused = document.hasFocus(); activity();
    }, options);
    window.addEventListener('error', e => {
        if (e.target !== window && e.target !== document) recordGuestError('resource');
        else if (!/^ResizeObserver loop/.test(e.message || '')) recordGuestError('runtime');
    }, { ...options, capture: true });
    window.addEventListener('unhandledrejection', () => recordGuestError('runtime'), options);
    window.addEventListener('offline', () => recordGuestError('network'), options);
    window.addEventListener('sidebar-panel-change', e => {
        const panel = (e as CustomEvent).detail?.panelId;
        if (panels.includes(panel)) enqueue('feature_use', { detail: panel });
    }, options);
    document.addEventListener('click', e => {
        const id = (e.target as Element | null)?.closest?.('button[id]')?.id;
        if (id && Object.hasOwn(controls, id)) enqueue('feature_use', { detail: controls[id] });
    }, options);
}
