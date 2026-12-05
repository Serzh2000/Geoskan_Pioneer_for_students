import { accountChange, accountRevision, announceAccountChange, clearGuestNavigation, guestDestination,
    readGuestNavigation, transferGuestNavigation, type Cursor, type VisitKey } from './guest-navigation.js';

/** Pending events stay in memory. A same-tab navigation may transfer the visit cursor once. */
type Fields = { track?: string; questId?: string; detail?: string };
type GuestEvent = Fields & { seq: number; name: string; at: number };
type Page = Fields & { entryPath: string };
type Identity = { id: string; needsConsent?: boolean; viewAs?: unknown };
type Visit = Cursor & {
    events: GuestEvent[]; page?: Page; authenticating?: boolean;
    activeSince: number | null; lastActivity: number; suspended: boolean; focused: boolean;
    requests: number; debounce: number; timer: number; abort: AbortController;
};
let visit: Visit | null = null;
let pendingConsent: { owner: string; guest: Visit } | undefined;
const activityWindowMs = 60_000;
const visitIdleMs = 30 * 60_000;
const tracks = ['blocks', 'lua', 'python', 'sdk2', 'bricks'];
const panels = ['editor-panel', 'telemetry-panel', 'drones-panel', 'drone-link-panel', 'manager-panel', 'gamepad-panel', 'settings-panel', 'account-panel'];
const questEvents = ['quest_open', 'hint_open', 'solution_open', 'predict', 'quest_check', 'quest_done', 'quest_leave'];
const controls: Record<string, string> = {
    'open-example-wizard': 'examples', 'open-autopilot-params-btn': 'autopilot'
};

const viewport = () => ({ width: window.innerWidth, height: window.innerHeight });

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
    if (visit !== v || v.authenticating || !v.events.length || (v.requests && !leaving)) return;
    if (browserDeclinesMetrics() || v.revision !== accountRevision()) { stopDiagnostics(); return; }
    updateClock(v);
    const events = v.events.slice(0, 30);
    v.requests++;
    try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (v.owner) headers['X-Pioneer-User'] = v.owner;
        const response = await fetch(v.owner ? '/api/user-sessions' : '/api/guest-sessions', {
            method: 'POST', credentials: 'same-origin', referrerPolicy: 'no-referrer', keepalive: true,
            headers, signal: v.abort.signal,
            body: JSON.stringify({ sid: v.sid, proof: v.proof, entryPath: v.entryPath, sourceHost: v.sourceHost, viewport: viewport(),
                activeSeconds: Math.floor(v.activeMs / 1000), events })
        });
        if (visit !== v) return;
        if (response.ok) {
            v.events = v.events.filter(e => e.seq > events[events.length - 1].seq);
            if (v.events.length) schedule(v);
        } else if (!v.authenticating) {
            if (response.status === 401 || response.status === 403) stopDiagnostics();
            if (response.status === 409) await renewAfterConflict(v);
        }
    } catch { /* Keep this batch for the next heartbeat. */ }
    finally { v.requests--; }
}

function schedule(v: Visit) {
    if (!v.debounce) v.debounce = window.setTimeout(() => { v.debounce = 0; void flush(v); }, 3000);
}

function enqueue(name: string, fields: Fields = {}) {
    const v = visit;
    if (!v || v.suspended || browserDeclinesMetrics()) return;
    add(v, name, fields);
    schedule(v);
}

export function recordSimulatorAction(name: 'program_run' | 'program_stop' | 'example_open', track?: string, example?: string): void {
    const mapped = track === 'blocks-bricks' ? 'bricks' : track === 'python-sdk2' ? 'sdk2' : track === 'python-sdk1' ? 'python' : track;
    const fields: Fields = {};
    if (mapped && tracks.includes(mapped)) fields.track = mapped;
    // Only the library sends example_open. The server checks its own catalogue before storing a path.
    if (name === 'example_open' && fields.track && example && example.length <= 240
        && /^(?:@tutorial\/)?[\p{L}\d_-][\p{L}\d_ ./-]*\.(lua|py|json|xml)$/iu.test(example) && !example.includes('..')) fields.detail = example;
    enqueue(name, fields);
}

/** Report preparation time only if the run actually started in the same visit. */
export function timePythonPreparation(track: string): () => void {
    const v = visit;
    if (!v || !tracks.includes(track)) return () => {};
    const start = window.performance.now();
    return () => {
        const ms = Math.round(window.performance.now() - start);
        if (v === visit && ms >= 0 && ms < visitIdleMs) enqueue('program_ready', { track, detail: String(ms) });
    };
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

export function stopDiagnostics() {
    pendingConsent = undefined;
    clearGuestNavigation();
    if (!visit) return;
    updateClock(visit);
    visit.abort.abort();
    window.clearTimeout(visit.debounce);
    window.clearInterval(visit.timer);
    visit = null;
}

function guestForAuth(consentOwner?: string) {
    const v = consentOwner ? (pendingConsent?.owner === consentOwner && pendingConsent.guest) : visit;
    if (v && !v.owner && !v.suspended && v.revision === accountRevision() && !browserDeclinesMetrics()
        && window.performance.now() - v.lastActivity < visitIdleMs) return v;
}

export function authVisitFields(consentOwner?: string): { visit?: VisitKey; viewport?: ReturnType<typeof viewport>; sourceHost?: string } {
    if (typeof window === 'undefined' || browserDeclinesMetrics()) return {};
    const v = guestForAuth(consentOwner);
    if (!v) return { viewport: viewport() };
    v.authenticating = true;
    const { sid, proof, entryPath, sourceHost } = v;
    return { visit: { sid, proof, entryPath, sourceHost }, viewport: viewport(), ...(sourceHost && { sourceHost }) };
}

export function cancelVisitAuth(sent?: VisitKey) {
    if (visit && visit.sid === sent?.sid) {
        visit.authenticating = false;
        void flush(visit);
    }
}

export function confirmVisitAuth(user: Identity, sent: VisitKey | undefined, linked: boolean, consent: boolean) {
    const candidate = guestForAuth(consent ? user.id : undefined);
    const guest = candidate && sent?.sid === candidate.sid && sent.proof === candidate.proof ? candidate : undefined;
    stopDiagnostics();
    if (!consent) announceAccountChange();
    if (!guest || user.viewAs) return;
    if (user.needsConsent) {
        guest.revision = accountRevision();
        pendingConsent = { owner: user.id, guest };
    } else if (linked) startVisit(user.id, undefined, guest);
}

export function setDiagnosticsIdentity(user: Identity | null, page?: Page): void {
    if (typeof window === 'undefined' || !window.document) return;
    if (browserDeclinesMetrics() || user?.viewAs || (user && !user.id)) { stopDiagnostics(); return; }
    if (user?.needsConsent) {
        if (!guestForAuth(user.id)) stopDiagnostics();
        return;
    }
    const owner = user?.id ?? null;
    if (visit?.owner === owner && visit.revision === accountRevision()) return;
    if (visit || pendingConsent) stopDiagnostics();
    startVisit(owner, page);
}

async function renewAfterConflict(v: Visit) {
    // An expired cursor may be replaced only for the same confirmed identity. Avoid retry loops on a fresh visit.
    if (v.suspended || v.events[0]?.name === 'session_start') { stopDiagnostics(); return; }
    const response = await fetch('/api/auth/me', { credentials: 'same-origin', signal: v.abort.signal });
    const user = response.ok ? (await response.json()).user : undefined;
    if (visit !== v || v.authenticating) return;
    stopDiagnostics();
    if (user !== undefined && (user?.id ?? null) === v.owner && v.revision === accountRevision()) setDiagnosticsIdentity(user, v.page);
}

/** Submit the last recorded activity while the sign-in cookie is still valid. Never hold up logout on a bad connection. */
export async function finishNamedVisit() {
    const v = visit;
    if (!v?.owner || v.suspended) return;
    v.suspended = true;
    updateClock(v);
    add(v, 'heartbeat');
    const drain = async () => {
        while (visit === v && v.events.length) {
            const first = v.events[0];
            await flush(v, true);
            if (v.events[0] === first) break;
        }
    };
    let timer = 0;
    const deadline = new Promise<void>(resolve => { timer = window.setTimeout(resolve, 1000); });
    await Promise.race([drain(), deadline]);
    window.clearTimeout(timer);
    if (visit === v) stopDiagnostics();
}

function startVisit(owner: string | null, page?: Page, linked?: Visit) {
    const crypto = window.crypto;
    if (!crypto?.getRandomValues) return;
    // randomUUID is limited to secure contexts; local-network deployments can still use getRandomValues.
    const continuation = linked ?? readGuestNavigation(owner);
    const sid = continuation?.sid ?? visitId(crypto);
    let sourceHost = '';
    try {
        const ref = new URL(document.referrer);
        if (['http:', 'https:'].includes(ref.protocol) && ref.origin !== window.location.origin) sourceHost = ref.hostname;
    } catch { /* direct visit */ }
    const path = window.location.pathname;
    // Arbitrary paths can contain personal slugs or invite tokens.
    const entryPath = continuation?.entryPath ?? page?.entryPath ?? (/^\/(?:index\.html|simulator\/?|demo=(?:admin|teacher|student))?$/.test(path) ? path : '/');
    const v: Visit = { sid, proof: continuation?.proof ?? visitId(crypto), owner, revision: accountRevision(), page,
        entryPath, sourceHost: continuation?.sourceHost ?? sourceHost, events: linked?.events ?? [], seq: continuation?.seq ?? 0,
        activeMs: continuation?.activeMs ?? 0, activeSince: null, lastActivity: window.performance.now(),
        suspended: false, focused: document.hasFocus(),
        requests: 0, debounce: 0, timer: 0, abort: new window.AbortController() };
    visit = v;
    window.addEventListener('storage', event => {
        if ((event.key === accountChange || event.key === null) && accountRevision() !== v.revision) stopDiagnostics();
    }, { signal: v.abort.signal });
    const options = { signal: v.abort.signal };
    const activity = () => {
        if (v.suspended || document.hidden || !v.focused || browserDeclinesMetrics()) return;
        const now = window.performance.now();
        updateClock(v, now);
        if (now - v.lastActivity >= visitIdleMs) {
            stopDiagnostics();
            if (v.revision === accountRevision()) startVisit(owner, page);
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
    if (linked) add(v, 'heartbeat');
    else if (page || continuation) add(v, 'page_open', { detail: page?.detail ?? 'simulator', track: page?.track, questId: page?.questId });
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
        if (visit === v && !v.authenticating && !browserDeclinesMetrics()) {
            transferGuestNavigation(destination, v, visitIdleMs - (window.performance.now() - v.lastActivity));
        }
    }, options);
    window.addEventListener('pageshow', event => {
        if (event.persisted) {
            // This document's sequence has already been passed to another page.
            stopDiagnostics();
            if (v.revision === accountRevision() && !browserDeclinesMetrics()) startVisit(owner, page);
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
