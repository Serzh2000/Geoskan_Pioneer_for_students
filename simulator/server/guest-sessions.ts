import { loadGuestRegionLookup } from './guest-region.js';
import fs from 'node:fs';
import path from 'node:path';
import { clientAddress, sourceHost } from './access-metadata.js';
import { METRIC_EVENTS, parseCheck } from './metrics.js';
import { SEO_TRACKS, SITE, coursePath } from './seo-pages.js';

export const GUEST_RETENTION_DAYS = 7;
const TTL = GUEST_RETENTION_DAYS * 86_400_000;
const MAX_SESSIONS = 1000;
const MAX_EVENTS = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const names = new Set<string>([...METRIC_EVENTS, 'heartbeat', 'error', 'page_open']);
const tracks = new Set<string>(SEO_TRACKS.map(track => track.track));
const pages = new Set(['/', '/privacy/', '/uroki/', ...SEO_TRACKS.map(track => coursePath(track.slug))]);
const errorKinds = new Set(['runtime', 'script', 'network', 'resource', 'unknown']);
const features = new Set(['editor-panel', 'telemetry-panel', 'drones-panel', 'drone-link-panel', 'manager-panel',
    'gamepad-panel', 'settings-panel', 'account-panel', 'examples', 'autopilot']);

type GuestEvent = { seq: number; at: number; name: string; track?: string; questId?: string; detail?: string };
type GuestSession = {
    id: string; startedAt: number; lastAt: number; activeSeconds: number; sourceHost: string | null;
    entryPath: string | null; ip: string | null; region: string | null; eventCount: number; errorCount: number; events: GuestEvent[];
};

/** Use the same published sitemap as the server, never accept arbitrary path segments from the client. */
export function guestLessonPaths(sitemapFile: string): Set<string> {
    const paths = new Set<string>();
    if (!fs.existsSync(sitemapFile)) return paths;
    const courses = new Set(SEO_TRACKS.map(course => course.slug));
    for (const [, location] of fs.readFileSync(sitemapFile, 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)) {
        if (!location.startsWith(SITE + '/')) continue;
        const pathname = location.slice(SITE.length);
        const match = /^\/uroki\/([a-z0-9-]+)\/[a-z0-9][a-z0-9_-]{0,63}\/$/.exec(pathname);
        if (match && courses.has(match[1])) paths.add(pathname);
    }
    return paths;
}

function entryPath(raw: unknown, lessons: ReadonlySet<string>): string | null {
    if (typeof raw !== 'string') return null;
    const pathname = raw.split(/[?#]/, 1)[0];
    if (/^\/(?:index\.html|simulator\/?|demo=(?:teacher|admin|student))$/.test(pathname)) return '/';
    const canonical = pathname.endsWith('/') ? pathname : pathname + '/';
    return pages.has(canonical) || lessons.has(canonical) ? canonical : null;
}

function parseEvent(raw: unknown, start: number, now: number): GuestEvent | null {
    if (!raw || typeof raw !== 'object') return null;
    const e = raw as Partial<GuestEvent>;
    if (!Number.isSafeInteger(e.seq) || Number(e.seq) < 1 || !e.name || !names.has(e.name)) return null;
    const at = Number.isSafeInteger(e.at) ? Math.min(now, Math.max(start, Number(e.at))) : now;
    const result: GuestEvent = { seq: e.seq!, name: e.name, at };
    if (e.track && tracks.has(e.track)) result.track = e.track;
    if (typeof e.questId === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(e.questId)) result.questId = e.questId;
    const detail = e.detail;
    if (e.name === 'error') result.detail = detail && errorKinds.has(detail) ? detail : 'unknown';
    else if (typeof detail === 'string' && (
        (e.name === 'quest_check' && !!parseCheck(detail)) ||
        (e.name === 'track_switch' && tracks.has(detail)) ||
        (e.name === 'predict' && ['right', 'wrong'].includes(detail)) ||
        (e.name === 'mode_enter' && ['free', 'learning'].includes(detail)) ||
        (e.name === 'page_open' && ['simulator', 'lessons', 'course', 'lesson'].includes(detail)) ||
        (e.name === 'feature_use' && features.has(detail)) ||
        (e.name === 'hint_open' && /^l\d{1,2}$/.test(detail))
    )) result.detail = detail;
    return result;
}

type Batch = { sid?: unknown; activeSeconds?: unknown; entryPath?: unknown; sourceHost?: unknown; events?: unknown };
export function validGuestBatch(batch: Batch | null): batch is Batch & { sid: string; events: unknown[] } {
    return !!batch && typeof batch.sid === 'string' && UUID.test(batch.sid) && Array.isArray(batch.events) && batch.events.length <= 30;
}

/** Bounded journals are independent of account and anonymous metrics storage. Each batch replaces one small file atomically. */
export class GuestSessions {
    private readonly data = new Map<string, GuestSession>();
    private readonly pendingRemoval = new Set<string>();
    private timer?: NodeJS.Timeout;

    constructor(private directory: string | null = null, private lookupRegion = loadGuestRegionLookup(), private lessons: ReadonlySet<string> = new Set()) {
        if (!directory || !fs.existsSync(directory)) return;
        let files: string[];
        try {
            files = fs.readdirSync(directory);
        } catch {
            console.warn('[guest-sessions] Не удалось открыть каталог гостевых сеансов.');
            return;
        }
        for (const file of files) {
            const temporary = file.endsWith('.json.tmp');
            if ((!temporary && !file.endsWith('.json')) || !UUID.test(file.slice(0, temporary ? -9 : -5))) continue;
            try {
                if (temporary) {
                    this.removeFile(file);
                    continue;
                }
                const session = JSON.parse(fs.readFileSync(path.join(directory, file), 'utf8')) as GuestSession;
                if (session?.id !== file.slice(0, -5) || !Number.isFinite(session.startedAt) || !Array.isArray(session.events) ||
                    !session.events.every(event => Number.isSafeInteger(event?.seq)) ||
                    (!session.events.length && session.eventCount > 0)) throw new Error('Некорректный гостевой сеанс');
                this.data.set(session.id, session);
            } catch {
                console.warn('[guest-sessions] Не удалось прочитать гостевой сеанс.');
                this.removeFile(file);
            }
        }
        this.prune();
    }

    private removeFile(file: string) {
        if (!this.directory) return;
        try {
            fs.rmSync(path.join(this.directory, file), { force: true });
            this.pendingRemoval.delete(file);
        } catch {
            if (!this.pendingRemoval.has(file)) console.warn('[guest-sessions] Не удалось удалить файл гостевого сеанса.');
            this.pendingRemoval.add(file);
        }
    }

    private prune(now = Date.now()) {
        if (this.timer) clearTimeout(this.timer);
        for (const file of this.pendingRemoval) this.removeFile(file);
        let delay = TTL;
        const oldestFirst = [...this.data.values()].sort((a, b) => a.startedAt - b.startedAt);
        for (const session of oldestFirst) {
            if (session.startedAt + TTL <= now || this.data.size > MAX_SESSIONS) {
                this.data.delete(session.id);
                this.removeFile(session.id + '.json');
            } else {
                delay = Math.min(TTL, session.startedAt + TTL - now);
                break;
            }
        }
        if (this.directory && (this.data.size || this.pendingRemoval.size)) {
            this.timer = setTimeout(() => this.prune(), this.pendingRemoval.size ? Math.min(delay, 60_000) : delay).unref();
        }
    }

    record(batch: Batch & { sid: string; events: unknown[] }, address: string | undefined) {
        if (!validGuestBatch(batch)) return 0;
        const now = Date.now();
        this.prune(now);
        const id = batch.sid.toLowerCase();
        const previous = this.data.get(id);
        const session: GuestSession = previous ? { ...previous } : {
            id, startedAt: now, lastAt: now, activeSeconds: 0, ip: null, region: null,
            sourceHost: sourceHost(batch.sourceHost), entryPath: entryPath(batch.entryPath, this.lessons),
            eventCount: 0, errorCount: 0, events: []
        };
        const ip = clientAddress(address);
        if (ip) {
            if (ip !== session.ip || !session.region) session.region = this.lookupRegion(ip);
            session.ip = ip;
        }
        session.lastAt = now;
        if (typeof batch.activeSeconds === 'number' && Number.isFinite(batch.activeSeconds)) {
            session.activeSeconds = Math.max(session.activeSeconds, Math.min(Math.floor((now - session.startedAt) / 1000),
                Math.floor(batch.activeSeconds)));
        }
        const retained = new Map(session.events.map(event => [event.seq, event]));
        const droppedThrough = session.eventCount > retained.size ? session.events[0].seq - 1 : 0;
        let accepted = 0;
        for (const raw of batch.events) {
            const e = parseEvent(raw, session.startedAt, now);
            if (!e || retained.has(e.seq) || e.seq <= droppedThrough) continue;
            retained.set(e.seq, e);
            accepted++;
            if (e.name === 'error') session.errorCount++;
        }
        session.eventCount += accepted;
        session.events = [...retained.values()].sort((a, b) => a.seq - b.seq).slice(-MAX_EVENTS);
        if (this.directory) {
            fs.mkdirSync(this.directory, { recursive: true, mode: 0o700 });
            const file = path.join(this.directory, id + '.json');
            fs.writeFileSync(file + '.tmp', JSON.stringify(session), { mode: 0o600 });
            fs.renameSync(file + '.tmp', file);
            this.pendingRemoval.delete(id + '.json');
            this.pendingRemoval.delete(id + '.json.tmp');
        }
        this.data.set(id, session);
        this.prune(now);
        return accepted;
    }

    list() {
        this.prune();
        return [...this.data.values()].sort((a, b) => b.lastAt - a.lastAt)
            .map(({ events: _events, ...summary }) => summary);
    }

    get(id: string) {
        this.prune();
        return this.data.get(id.toLowerCase());
    }
}
