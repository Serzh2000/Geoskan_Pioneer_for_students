import { loadGuestRegionLookup } from './guest-region.js';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { clientAddress, sourceHost } from './access-metadata.js';
import type { ClientDevice } from './client-device.js';
import { isPublishedExample } from './example-catalog.js';
import { CHECK_BLOCK_REASONS, CHECK_FAILURE_REASONS, ERROR_CATEGORIES, ERROR_KINDS, METRIC_EVENTS, parseCheck } from './metrics.js';
import { safeErrorTemplate, safeScriptErrorCategory } from './error-template.js';
import { SEO_TRACKS, SITE, coursePath } from './seo-pages.js';

export const GUEST_RETENTION_DAYS = 7;
const TTL = GUEST_RETENTION_DAYS * 86_400_000;
const MAX_SESSIONS = 1000;
const MAX_EVENTS = 200;
const IDLE_TIMEOUT = 30 * 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const names = new Set<string>([...METRIC_EVENTS, 'heartbeat', 'page_open', 'example_open', 'program_ready']);
const tracks = new Set<string>(SEO_TRACKS.map(track => track.track));
const pages = new Set(['/', '/privacy/', '/uroki/', ...SEO_TRACKS.map(track => coursePath(track.slug))]);
const features = new Set(['editor-panel', 'telemetry-panel', 'drones-panel', 'drone-link-panel', 'manager-panel',
    'gamepad-panel', 'settings-panel', 'account-panel', 'examples', 'autopilot']);

/** template — обезличенный шаблон сообщения ошибки программы (только слова закрытого списка), лишь когда у ошибки нет объяснения. */
type GuestEvent = { seq: number; at: number; name: string; track?: string; questId?: string; detail?: string; template?: string; code?: string; line?: number };
/** Код программы гостя при запуске (только у посещений без входа): не длиннее MAX_CODE_CHARS, всего не больше MAX_CODE_TOTAL на посещение. */
const MAX_CODE_CHARS = 6000, MAX_CODE_TOTAL = 60_000;
type VisitSession = {
    id: string; startedAt: number; lastAt: number; activeSeconds: number; sourceHost: string | null;
    entryPath: string | null; ip: string | null; region: string | null; eventCount: number; errorCount: number; events: GuestEvent[];
    device?: ClientDevice;
    proofHash?: string;
    userId?: string;
    authAt?: number;
    authKind?: 'login' | 'register';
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

function parseEvent(raw: unknown, start: number, now: number, keepCode = false): GuestEvent | null {
    if (!raw || typeof raw !== 'object') return null;
    const e = raw as Partial<GuestEvent>;
    if (!Number.isSafeInteger(e.seq) || Number(e.seq) < 1 || !e.name || !names.has(e.name)) return null;
    const at = Number.isSafeInteger(e.at) ? Math.min(now, Math.max(start, Number(e.at))) : now;
    const result: GuestEvent = { seq: e.seq!, name: e.name, at };
    if (e.track && tracks.has(e.track)) result.track = e.track;
    if (typeof e.questId === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(e.questId)) result.questId = e.questId;
    const detail = e.detail;
    if (keepCode && e.name === 'program_run' && typeof e.code === 'string' && e.code.trim()) result.code = e.code.replaceAll('\0', '').slice(0, MAX_CODE_CHARS);
    if (e.name === 'program_ready' || e.name === 'app_ready') {
        if (typeof detail !== 'string' || !/^\d{1,7}$/.test(detail) || Number(detail) >= 1_800_000) return null;
        return { ...result, detail: String(Number(detail)) };
    }
    if (e.name === 'script_error') {
        // Категория — запись словаря объяснений или класс исключения, шаблон — только слова закрытого списка. Иное событие не записывается.
        const category = safeScriptErrorCategory(detail);
        if (!category) return null;
        const template = safeErrorTemplate(e.template);
        const line = Number.isSafeInteger(e.line) && Number(e.line) > 0 && Number(e.line) < 100_000 ? Number(e.line) : undefined;
        return { ...result, detail: category, ...(template ? { template } : {}), ...(line ? { line } : {}) };
    }
    if (e.name === 'error') {
        // Вид и необязательная категория из закрытых списков; всё остальное — «причина неизвестна».
        const [kind, category, extra] = String(detail ?? '').split('.');
        result.detail = !extra && ERROR_KINDS.includes(kind!) && (category === undefined || ERROR_CATEGORIES.includes(category)) ? String(detail) : 'unknown';
        // Место в коде сборки (файл с хешем, строка, столбец): ни имён, ни текста в нём быть не может.
        if (typeof e.template === 'string' && /^[A-Za-z0-9_.-]{1,60}-[A-Za-z0-9_-]{8}\.js:\d{1,5}:\d{1,7}$/.test(e.template)) result.template = e.template;
    }
    else if (e.name === 'quest_blocked' && typeof detail === 'string' && (CHECK_BLOCK_REASONS as string[]).includes(detail)) result.detail = detail;
    else if (e.name === 'quest_fail' && typeof detail === 'string' && (CHECK_FAILURE_REASONS as string[]).includes(detail)) result.detail = detail;
    else if (typeof detail === 'string' && (
        (e.name === 'quest_check' && !!parseCheck(detail)) ||
        (e.name === 'track_switch' && tracks.has(detail)) ||
        (e.name === 'predict' && ['right', 'wrong'].includes(detail)) ||
        (e.name === 'mode_enter' && ['free', 'learning'].includes(detail)) ||
        (e.name === 'page_open' && ['simulator', 'lessons', 'course', 'lesson'].includes(detail)) ||
        (e.name === 'example_open' && isPublishedExample(detail)) ||
        (e.name === 'feature_use' && features.has(detail)) ||
        (e.name === 'hint_open' && /^l\d{1,2}$/.test(detail))
    )) result.detail = detail;
    return result;
}

type Visit = { sid: string; proof?: string; entryPath?: unknown; sourceHost?: unknown };
/**
 * До 10.12.2026 12:00 UTC клиент определял категорию ошибки и по имени файла, а общий чанк приложения (3D, Lua, редактор)
 * назывался pyodide-loader-*.js, поэтому ошибка любого кода приложения получала метку `runtime.python` (см. guest-errors.ts).
 * Сохранённые журналы не переписываем: при чтении такие метки получают категорию `python-legacy` («Python, до исправления»).
 */
const PYTHON_LABEL_FIXED_AT = Date.UTC(2026, 11, 10, 12);
const relabelLegacy = (events: GuestEvent[]): GuestEvent[] => events.map(event =>
    event.name === 'error' && event.detail === 'runtime.python' && event.at < PYTHON_LABEL_FIXED_AT ? { ...event, detail: 'runtime.python-legacy' } : event);

/** Общий объём кода в посещении ограничен: сверх лимита самый старый код убирается, события остаются. */
function limitCode(events: GuestEvent[]): GuestEvent[] {
    let total = events.reduce((sum, event) => sum + (event.code?.length ?? 0), 0);
    if (total <= MAX_CODE_TOTAL) return events;
    return events.map(event => {
        if (!event.code || total <= MAX_CODE_TOTAL) return event;
        total -= event.code.length;
        const { code: _code, ...rest } = event;
        return rest;
    });
}

type Batch = Visit & { activeSeconds?: unknown; events: unknown[] };
type Audience = 'guest' | 'user';
const audienceOf = (session: VisitSession): Audience => session.userId ? 'user' : 'guest';

/** The visible sid alone can never be used to claim a visit. Legacy journals have no digest. */
export function visitProof(visit: Partial<Visit> | null | undefined): string | undefined {
    if (typeof visit?.sid !== 'string' || !UUID.test(visit.sid) ||
        typeof visit.proof !== 'string' || !UUID.test(visit.proof) ||
        visit.sid.toLowerCase() === visit.proof.toLowerCase()) return undefined;
    return createHash('sha256').update(visit.sid.toLowerCase() + ':' + visit.proof.toLowerCase()).digest('hex');
}

export function validGuestBatch(batch: Partial<Batch> | null): batch is Batch {
    return !!batch && typeof batch.sid === 'string' && UUID.test(batch.sid) &&
        (batch.proof === undefined || !!visitProof(batch)) && Array.isArray(batch.events) && batch.events.length <= 30;
}

/** Bounded journals are independent of account and anonymous metrics storage. Each batch replaces one small file atomically. */
export class GuestSessions {
    private readonly data = new Map<string, VisitSession>();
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
                const session = JSON.parse(fs.readFileSync(path.join(directory, file), 'utf8')) as VisitSession;
                if (session?.id !== file.slice(0, -5) || !Number.isFinite(session.startedAt) || !Number.isFinite(session.lastAt) ||
                    (session.proofHash !== undefined && !/^[a-f0-9]{64}$/.test(session.proofHash)) ||
                    (session.userId !== undefined && (!session.proofHash || typeof session.userId !== 'string' || !session.userId)) ||
                    !Array.isArray(session.events) ||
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
        // A burst of anonymous traffic must not evict the account journal.
        const count = { user: 0, guest: 0 };
        for (const session of oldestFirst) count[audienceOf(session)]++;
        for (const session of oldestFirst) {
            const audience = audienceOf(session);
            if (session.startedAt + TTL <= now || count[audience] > MAX_SESSIONS) {
                count[audience]--;
                this.data.delete(session.id);
                this.removeFile(session.id + '.json');
            } else {
                delay = Math.min(delay, session.startedAt + TTL - now);
                if (count.user <= MAX_SESSIONS && count.guest <= MAX_SESSIONS) break;
            }
        }
        if (this.directory && (this.data.size || this.pendingRemoval.size)) {
            this.timer = setTimeout(() => this.prune(), this.pendingRemoval.size ? Math.min(delay, 60_000) : delay).unref();
        }
    }

    private create(visit: Visit, at: number, address?: string, device?: ClientDevice): VisitSession {
        const ip = clientAddress(address);
        return {
            id: visit.sid.toLowerCase(), proofHash: visitProof(visit), startedAt: at, lastAt: at, activeSeconds: 0,
            ip, region: ip ? this.lookupRegion(ip) : null, device,
            sourceHost: sourceHost(visit.sourceHost), entryPath: entryPath(visit.entryPath, this.lessons),
            eventCount: 0, errorCount: 0, events: []
        };
    }

    /** Only a successful sign-in may take a proven guest journal into an account. */
    link(visit: Visit, userId: string, authKind: 'login' | 'register', authAt: number, address?: string, device?: ClientDevice) {
        const proof = visitProof(visit);
        if (!proof) return false;
        const now = Date.now();
        if (now - authAt > IDLE_TIMEOUT) return false;
        this.prune(now);
        const previous = this.data.get(visit.sid.toLowerCase());
        if (previous && (previous.userId || previous.proofHash !== proof || now - previous.lastAt > IDLE_TIMEOUT)) return false;
        // Login can beat the first batch to the server. Reserve the sid even without events.
        const session = previous ?? this.create(visit, authAt, address, device);
        this.save({ ...session, userId, authAt, authKind, startedAt: Math.min(session.startedAt, authAt), lastAt: now });
        return true;
    }

    record(batch: Batch, address?: string, device?: ClientDevice, userId?: string) {
        if (!validGuestBatch(batch) || (userId && !batch.proof)) return null;
        const now = Date.now();
        this.prune(now);
        const previous = this.data.get(batch.sid.toLowerCase());
        if (previous && (previous.userId !== userId || previous.proofHash !== visitProof(batch) ||
            (previous.proofHash && now - previous.lastAt > IDLE_TIMEOUT))) return null;
        const session = previous ? { ...previous } : this.create(batch, now, address, device);
        session.userId = userId;
        if (session.authAt && !session.eventCount) {
            session.sourceHost ??= sourceHost(batch.sourceHost);
            session.entryPath ??= entryPath(batch.entryPath, this.lessons);
        }
        session.device ??= device;
        if (session.device && device?.viewport) session.device = { ...session.device, viewport: device.viewport };
        const ip = clientAddress(address);
        if (ip && ip !== session.ip && !session.authAt) {
            session.region = this.lookupRegion(ip);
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
            const e = parseEvent(raw, session.startedAt, now, !userId);
            if (!e || retained.has(e.seq) || e.seq <= droppedThrough) continue;
            retained.set(e.seq, e);
            accepted++;
            if (e.name === 'error') session.errorCount++;
        }
        session.eventCount += accepted;
        session.events = limitCode([...retained.values()].sort((a, b) => a.seq - b.seq).slice(-MAX_EVENTS));
        this.save(session);
        return accepted;
    }

    private save(session: VisitSession) {
        const id = session.id;
        if (this.directory) {
            fs.mkdirSync(this.directory, { recursive: true, mode: 0o700 });
            const file = path.join(this.directory, id + '.json');
            try {
                fs.writeFileSync(file + '.tmp', JSON.stringify(session), { mode: 0o600 });
                fs.renameSync(file + '.tmp', file);
            } catch (error) {
                this.removeFile(id + '.json.tmp');
                this.prune();
                throw error;
            }
            this.pendingRemoval.delete(id + '.json');
            this.pendingRemoval.delete(id + '.json.tmp');
        }
        this.data.set(id, session);
        this.prune();
    }

    removeUsers(deleted: ReadonlySet<string>) {
        for (const { id, userId } of this.data.values()) {
            if (userId && deleted.has(userId)) {
                this.data.delete(id);
                this.removeFile(id + '.json');
                this.removeFile(id + '.json.tmp');
            }
        }
        this.prune();
    }

    list(audience: Audience = 'guest') {
        this.prune();
        return [...this.data.values()].filter(session => audienceOf(session) === audience)
            .sort((a, b) => b.lastAt - a.lastAt)
            .map(({ proofHash: _proof, events: _events, ...summary }) => summary);
    }

    /** Single pass for analytics: avoid pruning and sorting the journal once per detail. */
    *analyticsVisits() {
        this.prune();
        for (const { id, userId, startedAt, activeSeconds, sourceHost, device, errorCount, events } of this.data.values()) {
            yield { id, userId, startedAt, activeSeconds, sourceHost, browser: device?.browser, os: device?.os, errorCount, events: relabelLegacy(events) };
        }
    }

    get(id: string, audience: Audience = 'guest') {
        this.prune();
        const found = this.data.get(id.toLowerCase());
        if (!found || audienceOf(found) !== audience) return undefined;
        const { proofHash: _proof, ...session } = found;
        return { ...session, events: relabelLegacy(session.events) };
    }
}
