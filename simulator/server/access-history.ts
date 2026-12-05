import fs from 'node:fs';
import path from 'node:path';
import { clientAddress, sourceHost } from './access-metadata.js';
import { loadGuestRegionLookup } from './guest-region.js';
import type { ClientDevice } from './client-device.js';

export const ACCESS_RETENTION_MS = 7 * 86_400_000;
const MAX_ENTRIES = 5_000;
type Entry = { userId: string; at: number; ip: string | null; region: string | null;
    sourceHost: string | null; kind: 'login' | 'register'; device?: ClientDevice };

/** A short journal of successful account accesses, keyed by the permanent account ID. */
export class AccessHistory {
    private entries: Entry[] = [];
    private timer?: NodeJS.Timeout;
    private needsSave = false;

    constructor(private file: string | null, private lookupRegion = loadGuestRegionLookup()) {
        if (!file) return;
        try {
            fs.rmSync(file + '.tmp', { force: true });
        } catch {
            console.warn('[access-history] Не удалось удалить временный файл журнала входов.');
        }
        try {
            if (!fs.existsSync(file)) return;
            const stored: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
            if (!Array.isArray(stored)) throw new Error('Некорректный журнал');
            this.entries = stored.filter((e: Entry | null) => e && typeof e.userId === 'string' && Number.isSafeInteger(e.at) &&
                (e.kind === 'login' || e.kind === 'register') &&
                [e.ip, e.region, e.sourceHost].every(value => value === null || typeof value === 'string'));
            this.retain(this.entries.length !== stored.length);
        } catch {
            console.warn('[access-history] Не удалось прочитать журнал входов.');
        }
    }

    private retain(changed: boolean) {
        const now = Date.now();
        const recent = this.entries.filter(e => e.at + ACCESS_RETENTION_MS > now).slice(-MAX_ENTRIES);
        const dirty = changed || recent.length !== this.entries.length;
        this.entries = recent;
        if (!this.file) return;
        if (this.timer) clearTimeout(this.timer);
        if (recent.length) {
            const oldest = recent.reduce((time, entry) => Math.min(time, entry.at), now);
            this.timer = setTimeout(() => this.retain(false), Math.max(1, oldest + ACCESS_RETENTION_MS - now)).unref();
        }
        if (!dirty && !this.needsSave) return;
        try {
            if (!recent.length) fs.rmSync(this.file, { force: true });
            else {
                fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
                const temp = this.file + '.tmp';
                fs.writeFileSync(temp, JSON.stringify(recent), { mode: 0o600 });
                fs.renameSync(temp, this.file);
            }
            this.needsSave = false;
        } catch {
            if (!this.needsSave) console.warn('[access-history] Не удалось сохранить журнал входов.');
            this.needsSave = true;
            if (this.timer) clearTimeout(this.timer);
            this.timer = setTimeout(() => this.retain(false), 60_000).unref();
        }
    }

    add(userId: string, kind: Entry['kind'], address: string | undefined, referrer: unknown, device?: ClientDevice, at = Date.now()) {
        const ip = clientAddress(address);
        this.entries.push({ userId, at, kind, ip, region: ip ? this.lookupRegion(ip) : null, sourceHost: sourceHost(referrer), device });
        this.retain(true);
    }

    remove(users: ReadonlySet<string>) {
        const filtered = this.entries.filter(e => !users.has(e.userId));
        const changed = filtered.length !== this.entries.length;
        this.entries = filtered;
        this.retain(changed);
    }

    forUser(userId: string) {
        this.retain(false);
        return this.entries.filter(e => e.userId === userId).reverse().map(({ userId: _id, ...entry }) => entry);
    }
}
