import type { AdminAnalytics, AnalyticsProblem, AnalyticsUser } from '../../../server/admin-analytics-types.js';
import type { AccountTrack } from './account.js';
import { esc, fmtDateTime, fmtDuration, ICON, TRACK_LABELS } from './cabinet-kit.js';

type Title = (track: AccountTrack, id: string) => string;
export const analysisBack = `<button class="cab-link analysis-back" data-act="analysis-back">${ICON.back}К аналитике</button>`;
const timing = (ms: number | null) => ms === null ? '—' : `${(ms / 1000).toLocaleString('ru-RU', { maximumFractionDigits: ms < 1000 ? 3 : 1 })} с`;
const visits = (u: AnalyticsUser) => `<button class="cab-link" data-act="analysis-user" data-id="${esc(u.id)}" aria-label="Визиты · ${esc(u.fullName)}">Визиты</button>`;
const identify = (u: AnalyticsUser) => `<strong>${esc(u.fullName)}</strong><small>${esc(u.login)} · ${esc(u.orgName)}</small>`;
export const analysisMission = (p: AnalyticsProblem, title: Title) => {
    const track = p.track as AccountTrack;
    return esc(Object.hasOwn(TRACK_LABELS, track) ? `${TRACK_LABELS[track]} · ${title(track, p.questId)}` : p.questId);
};

function counts(title: string, entries: AdminAnalytics['visits']['browsers'], total: number): string {
    const row = (e: typeof entries[number]) => `<div class="analysis-count"><span>${esc(e.label)}</span>
        <progress aria-hidden="true" value="${e.count}" max="${total}"></progress><strong>${e.count}</strong></div>`;
    return `<section><h4>${title}</h4>${entries.slice(0, 6).map(row).join('')}
        ${entries.length <= 6 ? '' : `<details><summary>Ещё ${entries.length - 6}</summary>${entries.slice(6).map(row).join('')}</details>`}</section>`;
}

function rows<T>(items: T[], row: (item: T, i: number) => string): string {
    const all = items.map(row);
    return all.slice(0, 8).join('') + (all.length > 8 ? `<details><summary>Показать ещё ${all.length - 8}</summary>${all.slice(8).join('')}</details>` : '');
}

function people(data: AdminAnalytics): string {
    if (data.matchCount === 1) return `<div class="analysis-header"><div>${identify(data.matches[0])}</div>${visits(data.matches[0])}</div>`;
    const overflow = data.matchCount > data.matches.length ? ' Уточните запрос, чтобы увидеть остальные аккаунты.' : '';
    return `<details class="analysis-people" open><summary>Найдено аккаунтов · ${data.matchCount}</summary>
        <p>Ниже показаны их общие результаты. Выберите имя для личной сводки.${overflow}</p>
        ${rows(data.matches, u => `<div class="analysis-header"><button class="cab-link" data-act="analysis-person" data-id="${esc(u.id)}">${identify(u)}</button>${visits(u)}</div>`)}</details>`;
}

function problemRow(p: AnalyticsProblem, i: number, title: Title): string {
    const why = [p.stalled && `Без прогресса · ${p.stalled}`, p.launchErrors && `Ошибка запуска · ${p.launchErrors}`,
        p.referenceFailed && `Не прошёл готовый код · ${p.referenceFailed}`].filter(Boolean);
    return `<article class="analysis-problem">
        <div>${identify(p.user)}</div><div><strong>${analysisMission(p, title)}</strong>
            <small>Последняя неудача · ${fmtDateTime(p.lastAt)}</small></div>
        <div><strong class="${p.solvedLater ? 'analysis-ok' : 'analysis-fail'}">Не пройдено · ${p.failed}</strong>
            ${p.solvedLater ? '<small>Позже пройдено</small>' : ''}</div>
        <div>${why.length ? why.map(v => `<div>${v}</div>`).join('') : 'См. замечания проверки'}</div>
        <div class="analysis-actions"><button class="cab-btn" data-act="analysis-attempt" data-index="${i}">Попытки</button>${visits(p.user)}</div>
    </article>`;
}

function results(d: AdminAnalytics, filter: boolean, title: Title): string {
    if (filter && !d.matchCount) return '<p role="status">Не нашли такой аккаунт. Попробуйте часть имени или логина.</p>';
    const { visits: v, attempts: a, python: py } = d;
    const total = v.users + v.guests;
    const percent = a.total ? Math.round(a.solved / a.total * 100) : 0;
    const stat = (label: string, value: string | number, detail: string) =>
        `<div><dt>${label}</dt><dd>${value}</dd><small>${detail}</small></div>`;
    const range = d.visitDays === 1 ? 'за последние сутки' : `за ${d.visitDays} дней`;
    return `${filter ? people(d) : ''}
        <dl class="analysis-totals">
            ${stat('Учебные проверки', a.total, a.total ? `Зачтено ${a.solved} (${percent}%) · промежуточных ${a.partial}` : 'Нет попыток за период')}
            ${stat('Не пройдено', a.failed, `Без прогресса ${a.stalled} · ошибок запуска ${a.launchErrors}`)}
            ${stat(`Визиты ${range}`, total, filter ? `Активное время · ${fmtDuration(v.activeSeconds)}` : `Гостевых ${v.guests} · с входом ${v.users}`)}
            ${stat('Подготовка Python', timing(py.medianMs), py.count ? `Медиана · замеров ${py.count}` : 'Замеров пока нет')}
        </dl>
        <h4>Трудности учеников · ${d.problemCount}</h4>
        ${d.problems.length ? `<p>Здесь видно, где остановилась проверка и удалось ли ученику позже пройти задание. Неудач с готовым решением · ${a.referenceFailed}.</p>
            ${rows(d.problems, (p, i) => problemRow(p, i, title))}
            ${d.problemCount > d.problems.length ? `<p>Показаны первые ${d.problems.length}. Найти остальные можно по имени ученика.</p>` : ''}` :
            `<p>${a.total ? 'Неудачных проверок за этот период нет.' : 'Нет записанных учебных проверок.'}</p>`}
        <h4>Долгие запуски Python · ${py.slowCount}</h4>
        <p>${py.count ? `Замеров ${range} · ${py.count}. В 95% случаев подготовка заняла до ${timing(py.p95Ms)}. Ниже приведены запуски от ${timing(py.slowThresholdMs)} без учёта времени полёта.` :
            'В журнале пока нет замеров. Время подготовки сохраняется для новых запусков Python.'}</p>
        ${rows(d.slowStarts, (s, i) => `<article class="analysis-slow"><div>${s.user ? identify(s.user) : 'Без входа'}</div>
            <div>${esc(TRACK_LABELS[s.track as AccountTrack] || s.track)} · ${fmtDateTime(s.at)}</div>
            <strong>${timing(s.ms)}</strong><button class="cab-link" data-act="analysis-slow" data-index="${i}">Открыть визит</button></article>`)}
        ${py.slowCount > d.slowStarts.length ? `<p>Показаны ${d.slowStarts.length} самых долгих запусков.</p>` : ''}
        <h4>Посещения ${range}</h4>
        <p>${total ? `Активное время · ${fmtDuration(v.activeSeconds)}. Ошибок в журнале · ${v.errors}. ` : 'Журнал посещений за период пуст. '}Журнал хранится до 7 дней. Учебные проверки сохраняются отдельно.</p>
        ${total ? `<div class="analysis-frequencies">${counts('Браузеры', v.browsers, total)}${counts('Источники переходов', v.sources, total)}</div>` : ''}`;
}

export function analysisPanel(days: number, query: string, data: AdminAnalytics | null, error: string, title: Title): string {
    return `<section class="guest-report analysis">
        <div class="cabt-pagehead"><h3>Аналитика</h3><span class="cab-muted">Все организации</span></div>
        <form class="guest-report__filter" data-form="analytics">
            <label class="cab-field"><span>Имя, фамилия или логин</span>
                <input class="cab-input" type="search" data-keep="analysis-query" name="q" value="${esc(query)}" maxlength="100" placeholder="Все пользователи и гости"></label>
            <label class="cab-field"><span>Период</span><select class="cab-input" name="days">${[1, 7, 30].map(n =>
                `<option value="${n}"${days === n ? ' selected' : ''}>${n === 1 ? '24 часа' : n + ' дней'}</option>`).join('')}</select></label>
            <button class="cab-btn cab-btn--primary" type="submit">Показать</button>
            ${query ? '<button class="cab-btn" type="button" data-act="analysis-clear">Сбросить поиск</button>' : ''}
        </form>
        ${error ? `<p role="alert">${esc(error)}. Нажмите «Показать», чтобы повторить.</p>` :
            data ? results(data, Boolean(query), title) : '<p role="status">Считаем показатели…</p>'}
    </section>`;
}
