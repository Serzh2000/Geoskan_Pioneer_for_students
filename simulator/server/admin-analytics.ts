import { isIP } from 'node:net';
import type { AdminAnalytics, AnalyticsProblem, AnalyticsUser, SlowStart } from './admin-analytics-types.js';
import type { Attempt } from './attempts.js';
import { GUEST_RETENTION_DAYS, type GuestSessions } from './guest-sessions.js';

const MAX_ROWS = 50;
const SLOW_MS = 10_000;
const failures = () => ({ failed: 0, stalled: 0, launchErrors: 0, referenceFailed: 0 });
const normalize = (value: string) => value.trim().toLowerCase().replace(/ё/g, 'е');
const counts = (groups: Map<string, number>) => Array.from(groups, ([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'ru')).slice(0, MAX_ROWS);

// Never return untrusted titles or submitted programs. Diagnoses can overlap.
function attemptSummary(log: Attempt[], users: Map<string, AnalyticsUser>, start: number, now: number) {
    const attempts = { ...failures(), total: 0, solved: 0, partial: 0 };
    const issues = new Map<string, AnalyticsProblem>();
    const solvedAt = new Map<string, number>();
    for (const entry of log) {
        const user = users.get(entry?.userId);
        if (!user || !(entry.at >= start && entry.at <= now)) continue;
        attempts.total++;
        const { track, questId, at } = entry;
        const key = [user.id, track, questId].join('\n');
        const previous = issues.get(key);
        if (entry.solved) {
            attempts.solved++;
            solvedAt.set(key, Math.max(solvedAt.get(key) ?? 0, at));
            if (previous && at >= previous.lastAt) previous.solvedLater = true;
            continue;
        }
        if (entry.partial) {
            attempts.partial++;
            continue;
        }
        const issue = previous ?? { user, track, questId, lastAt: at, solvedLater: false, ...failures() };
        issues.set(key, issue);
        if (at >= issue.lastAt) {
            issue.lastAt = at;
            issue.solvedLater = (solvedAt.get(key) ?? 0) > at;
        }
        const titles = Array.isArray(entry.titles) ? entry.titles : [];
        const stalled = titles.some(title => Number(/^Программа (\d+) секунд ничего не делает(?:$| · )/.exec(title)?.[1]
            ?? /^Нет прогресса (\d+) с(?:$| · )/.exec(title)?.[1]) >= 20);
        const launchError = titles.includes('Есть ошибка запуска');
        for (const group of [attempts, issue]) {
            group.failed++;
            if (stalled) group.stalled++;
            if (launchError) group.launchErrors++;
            if (entry.origin === 'ref') group.referenceFailed++;
        }
    }
    const problems = [...issues.values()].sort((a, b) => b.failed - a.failed || b.lastAt - a.lastAt).slice(0, MAX_ROWS);
    return { attempts, problems, problemCount: issues.size };
}

function visitSummary(journal: GuestSessions, users: Map<string, AnalyticsUser>, includeGuests: boolean, start: number, now: number) {
    const visits: AdminAnalytics['visits'] = { guests: 0, users: 0, activeSeconds: 0, errors: 0, browsers: [], sources: [] };
    const browsers = new Map<string, number>();
    const sources = new Map<string, number>();
    const durations: number[] = [];
    const slow: SlowStart[] = [];
    let slowCount = 0;
    for (const visit of journal.analyticsVisits()) {
        const user = visit.userId ? users.get(visit.userId) : null;
        if (user === undefined || (!includeGuests && !user)) continue;
        // Time and errors are per visit. The journal has no daily split for active time.
        if (visit.startedAt >= start && visit.startedAt <= now) {
            if (user) visits.users++;
            else visits.guests++;
            visits.activeSeconds += visit.activeSeconds;
            visits.errors += visit.errorCount;
            const browser = visit.browser || 'Браузер неизвестен';
            browsers.set(browser, (browsers.get(browser) ?? 0) + 1);
            const host = visit.sourceHost;
            const source = host && !isIP(host.replace(/^\[|\]$/g, '')) ? host : 'Без домена';
            sources.set(source, (sources.get(source) ?? 0) + 1);
        }
        for (const { name, track, detail, at } of visit.events) {
            if (name !== 'program_ready' || !track || track === 'lua' || at < start || at > now) continue;
            const ms = Number(detail);
            if (!Number.isSafeInteger(ms) || ms < 0 || ms >= 1_800_000) continue;
            durations.push(ms);
            if (ms < SLOW_MS) continue;
            slowCount++;
            // Keep only the slowest rows. A full journal can contain 400,000 samples.
            const tail = slow[MAX_ROWS - 1];
            if (tail && (ms < tail.ms || (ms === tail.ms && at <= tail.at))) continue;
            const index = slow.findIndex(row => ms > row.ms || (ms === row.ms && at > row.at));
            slow.splice(index < 0 ? slow.length : index, 0, { user, sid: visit.id, track, ms, at });
            if (slow.length > MAX_ROWS) slow.pop();
        }
    }
    visits.browsers = counts(browsers);
    visits.sources = counts(sources);
    const ordered = Uint32Array.from(durations).sort();
    const count = ordered.length;
    const medianMs = count ? (ordered[Math.floor((count - 1) / 2)] + ordered[Math.floor(count / 2)]) / 2 : null;
    const p95Ms = count ? ordered[Math.ceil(0.95 * count) - 1] : null;
    return { visits, python: { count, medianMs, p95Ms, slowCount, slowThresholdMs: SLOW_MS }, slowStarts: slow };
}

export function adminAnalytics(accounts: AnalyticsUser[], attempts: Attempt[], journal: GuestSessions,
    days: number, query: string, userId?: string, now = Date.now()): AdminAnalytics {
    const search = normalize(query);
    const terms = search.split(/\s+/);
    const scoped = !!(userId || search);
    const selected = scoped ? accounts.filter(user => {
        if (userId) return userId === user.id;
        const text = normalize(user.login + ' ' + user.fullName);
        return terms.every(term => text.includes(term));
    }) : accounts;
    const users = new Map(selected.map(user => [user.id, user]));
    const rank = (user: AnalyticsUser) => normalize(user.login) === search ? 0 : 1;
    const matches = scoped ? selected.sort((a, b) => rank(a) - rank(b) ||
        a.fullName.localeCompare(b.fullName, 'ru') || a.login.localeCompare(b.login)).slice(0, MAX_ROWS) : [];
    const start = now - days * 86_400_000;
    return {
        days, visitDays: Math.min(days, GUEST_RETENTION_DAYS), matches, matchCount: scoped ? selected.length : 0,
        ...attemptSummary(attempts, users, start, now),
        ...visitSummary(journal, users, !scoped, start, now)
    };
}
