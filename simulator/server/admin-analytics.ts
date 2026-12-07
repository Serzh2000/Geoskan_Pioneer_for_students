import { isIP } from 'node:net';
import type { AdminAnalytics, AnalyticsProblem, AnalyticsUser, SlowStart } from './admin-analytics-types.js';
import type { Attempt, AttemptFailure } from './attempts.js';
import { GUEST_RETENTION_DAYS, type GuestSessions } from './guest-sessions.js';

const MAX_ROWS = 50;
const SLOW_MS = 10_000;
const failures = () => ({ failed: 0, stalled: 0, launchErrors: 0, referenceFailed: 0 });
const normalize = (value: string) => value.trim().toLowerCase().replace(/ё/g, 'е');
const counts = (groups: Map<string, number>) => Array.from(groups, ([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'ru')).slice(0, MAX_ROWS);
/** Счётчик меток. */
type Tally = Map<string, number>;
const tally = (map: Tally, label: string) => map.set(label, (map.get(label) ?? 0) + 1);
/** Ошибка программы считается по записи словаря, которой она объяснена; без записи — по обезличенному шаблону сообщения. */
const failureKey = (failure: AttemptFailure) => failure.id || failure.template || 'неизвестная ошибка';
const scriptTally = () => ({ tally: new Map<string, number>() as Tally, templates: new Map<string, number>() as Tally });

// Never return untrusted titles or submitted programs. Diagnoses can overlap.
function attemptSummary(log: Attempt[], users: Map<string, AnalyticsUser>, start: number, now: number) {
    const attempts = { ...failures(), total: 0, solved: 0, partial: 0 };
    const issues = new Map<string, Omit<AnalyticsProblem, 'scriptErrors'> & { scriptErrors: Tally }>();
    const solvedAt = new Map<string, number>();
    const script = scriptTally();
    for (const entry of log) {
        const user = users.get(entry?.userId);
        // Учителя и администраторы проходят миссии для себя: их проверки не говорят о том, что трудно ученикам.
        if (!user || user.role !== 'student' || !(entry.at >= start && entry.at <= now)) continue;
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
        const issue = previous ?? { user, track, questId, lastAt: at, solvedLater: false, ...failures(), scriptErrors: new Map() };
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
        if (entry.failure?.id || entry.failure?.template) {
            // Без объяснения ошибка идёт в общий счёт по шаблону: так видно, каких объяснений не хватает.
            if (!entry.failure.id && entry.failure.template) tally(script.templates, entry.failure.template);
            tally(script.tally, failureKey(entry.failure));
            tally(issue.scriptErrors, failureKey(entry.failure));
        }
    }
    const problems = [...issues.values()].sort((a, b) => b.failed - a.failed || b.lastAt - a.lastAt).slice(0, MAX_ROWS)
        .map(({ scriptErrors, ...problem }) => ({ ...problem, scriptErrors: counts(scriptErrors) }));
    return { attempts, problems, problemCount: issues.size, script };
}

function visitSummary(journal: GuestSessions, users: Map<string, AnalyticsUser>, includeGuests: boolean, start: number, now: number) {
    const visits: AdminAnalytics['visits'] = { guests: 0, users: 0, activeSeconds: 0, errors: 0, browsers: [], sources: [], errorKinds: [], loadMs: null };
    const browsers = new Map<string, number>();
    const sources = new Map<string, number>();
    const errorKinds = new Map<string, number>();
    const script = scriptTally();
    const durations: number[] = [];
    const load: number[] = [];
    const slow: SlowStart[] = [];
    let slowCount = 0;
    let crawlers = 0;
    for (const visit of journal.analyticsVisits()) {
        const user = visit.userId ? users.get(visit.userId) : null;
        if (user === undefined || (!includeGuests && !user)) continue;
        // Роботы исполняют скрипты и присылают пустой визит, но не сообщают ни браузера, ни системы. Их считаем отдельно: столько «визитов» — не люди.
        if (!visit.browser && !visit.os) crawlers++;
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
        for (const { name, track, detail, at, template } of visit.events) {
            // Ошибки, ошибки программ и время загрузки страницы — по всем визитам журнала, как и подготовка Python.
            if (name === 'error' && detail) errorKinds.set(detail, (errorKinds.get(detail) ?? 0) + 1);
            if (name === 'app_ready' && detail) load.push(Number(detail));
            if (name === 'script_error' && detail) {
                tally(script.tally, detail);
                if (template) tally(script.templates, template);
            }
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
    visits.errorKinds = counts(errorKinds);
    const spread = (values: number[]) => {
        const ordered = Uint32Array.from(values).sort();
        const count = ordered.length;
        return { count, medianMs: count ? (ordered[Math.floor((count - 1) / 2)] + ordered[Math.floor(count / 2)]) / 2 : null,
            p95Ms: count ? ordered[Math.ceil(0.95 * count) - 1] : null };
    };
    const python = spread(durations);
    visits.loadMs = load.length ? spread(load) : null;
    return { visits, crawlers, python: { ...python, slowCount, slowThresholdMs: SLOW_MS }, slowStarts: slow, script };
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
    const visits = visitSummary(journal, users, !scoped, start, now);
    const checks = attemptSummary(attempts, users, start, now);
    // Ошибки без объяснения из обоих источников — по одному шаблону: так видно, какую запись в словарь добавить следующей.
    const unexplained = [...new Set([...visits.script.templates.keys(), ...checks.script.templates.keys()])]
        .map((label) => ({ label, journal: visits.script.templates.get(label) ?? 0, checkLog: checks.script.templates.get(label) ?? 0 }))
        .sort((a, b) => b.journal + b.checkLog - a.journal - a.checkLog || a.label.localeCompare(b.label)).slice(0, MAX_ROWS);
    return {
        days, visitDays: Math.min(days, GUEST_RETENTION_DAYS), matches, matchCount: scoped ? selected.length : 0,
        attempts: checks.attempts, problems: checks.problems, problemCount: checks.problemCount,
        visits: visits.visits, crawlers: visits.crawlers, python: visits.python, slowStarts: visits.slowStarts,
        scriptErrors: { journal: counts(visits.script.tally), checkLog: counts(checks.script.tally), unexplained }
    };
}
