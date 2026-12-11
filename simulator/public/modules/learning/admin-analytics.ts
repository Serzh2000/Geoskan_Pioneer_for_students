import type { AdminAnalytics, AnalyticsProblem, AnalyticsUser } from '../../../server/admin-analytics-types.js';
import type { AccountTrack } from './account.js';
import { esc, fmtDateTime, fmtDuration, ICON, plural, TRACK_LABELS } from './cabinet-kit.js';
import { errorKindLabel } from './guest-session-report.js';
import { scriptErrorLabel } from '../shared/notice-messages/error-labels.js';

type Title = (track: AccountTrack, id: string) => string;
export const analysisBack = `<button type="button" class="cab-link analysis-back" data-act="analysis-back">${ICON.back}К аналитике</button>`;
const timing = (ms: number | null) => ms === null ? '—' : `${(ms / 1000).toLocaleString('ru-RU', { maximumFractionDigits: ms < 1000 ? 3 : 1 })} с`;
const visits = (u: AnalyticsUser) => `<button type="button" class="cab-link" data-act="analysis-user" data-id="${esc(u.id)}" aria-label="Визиты · ${esc(u.fullName)}">Визиты</button>`;
const identify = (u: AnalyticsUser) => `<strong>${esc(u.fullName)}</strong><small>${esc(u.login)} · ${esc(u.orgName)}</small>`;
export const analysisMission = (p: AnalyticsProblem, title: Title) => {
    const track = p.track as AccountTrack;
    return esc(Object.hasOwn(TRACK_LABELS, track) ? `${TRACK_LABELS[track]} · ${title(track, p.questId)}` : p.questId);
};

function counts(title: string, entries: AdminAnalytics['visits']['browsers'], total: number): string {
    const row = (e: typeof entries[number]) => `<div class="caba-count"><span>${esc(e.label)}</span>
        <progress aria-hidden="true" value="${e.count}" max="${total}"></progress><strong>${e.count}</strong></div>`;
    return `<section class="caba-series"><h4>${title}</h4>${entries.length ? entries.slice(0, 6).map(row).join('') : '<p>Нет записей</p>'}
        ${entries.length <= 6 ? '' : `<details><summary>Ещё ${entries.length - 6}</summary>${entries.slice(6).map(row).join('')}</details>`}</section>`;
}

function rows<T>(items: T[], row: (item: T, i: number) => string): string {
    const all = items.map(row);
    return all.slice(0, 8).join('') + (all.length > 8 ? `<details><summary>Показать ещё ${all.length - 8}</summary>${all.slice(8).join('')}</details>` : '');
}

const total = (entries: { count: number }[]) => entries.reduce((sum, entry) => sum + entry.count, 0);
/** Категория, которой хватило для объяснения, называется по-русски; шаблон сообщения показывают только ошибки без объяснения. */
const category = (label: string) => (label.startsWith('py.') || label.startsWith('lua.') ? scriptErrorLabel(label) : label);

function section(title: string, body: string, hint = '', extraClass = ''): string {
    return `<section class="caba-section${extraClass ? ' ' + extraClass : ''}">
        <header class="caba-section-head"><h4>${title}</h4>${hint ? `<p>${hint}</p>` : ''}</header>
        <div class="caba-section-body">${body}</div>
    </section>`;
}

function columns(labels: readonly string[]): string {
    return `<div class="caba-row-labels" aria-hidden="true">${labels.map(label => `<span>${label}</span>`).join('')}</div>`;
}

/** Ошибки программ: чем чаще всего ломаются программы и каких объяснений в словаре не хватает. */
function scriptErrors(se: AdminAnalytics['scriptErrors']): string {
    const journal = total(se.journal), checkLog = total(se.checkLog);
    const without = se.unexplained.reduce((sum, row) => sum + row.journal + row.checkLog, 0);
    if (!journal && !checkLog) return '';
    const known = (title: string, entries: AdminAnalytics['scriptErrors']['journal'], sum: number) =>
        sum ? counts(title, entries.map((entry) => ({ ...entry, label: category(entry.label) })), sum) : '';
    const templates = without ? `<section class="caba-series caba-series--wide"><h4>Без объяснения · ${without}</h4>
            <p>Словарь не узнаёт эти сообщения: ученик видит только технический текст. Имена и числа заменены знаками.</p>
            ${se.unexplained.map((row) => `<div class="caba-count caba-count--template"><span><code>${esc(row.label)}</code></span>
                <small class="cab-muted">${[row.journal && `журнал ${row.journal}`, row.checkLog && `проверки ${row.checkLog}`].filter(Boolean).join(' · ')}</small>
                <strong>${row.journal + row.checkLog}</strong></div>`).join('')}</section>` : '';
    return section('Ошибки в программах',
        `<div class="caba-series-list">${known('Журнал посещений · 7 дней', se.journal, journal)}${known('Истории проверок учеников', se.checkLog, checkLog)}${templates}</div>`,
        'Журнал посещений охватывает всех посетителей за 7 дней, а истории проверок — учеников за выбранный период. Для каждой ошибки показано объяснение из словаря или класс исключения.');
}

function people(data: AdminAnalytics): string {
    if (data.matchCount === 1) return `<div class="caba-person caba-person--single"><div class="caba-identity">${identify(data.matches[0])}</div>${visits(data.matches[0])}</div>`;
    const overflow = data.matchCount > data.matches.length ? ' Уточните запрос, чтобы увидеть остальные аккаунты.' : '';
    return `<details class="caba-people" open><summary>Найдено аккаунтов · ${data.matchCount}</summary>
        <p>Ниже показаны их общие результаты. Выберите имя для личной сводки.${overflow}</p>
        ${rows(data.matches, u => `<div class="caba-person"><button type="button" class="cab-link caba-identity" data-act="analysis-person" data-id="${esc(u.id)}">${identify(u)}</button>${visits(u)}</div>`)}</details>`;
}

function problemRow(p: AnalyticsProblem, i: number, title: Title): string {
    const script = p.scriptErrors?.[0];
    const explained = script && (script.label.startsWith('py.') || script.label.startsWith('lua.'));
    const why = [p.stalled && `Без прогресса · ${p.stalled}`, p.launchErrors && `Ошибка запуска · ${p.launchErrors}`,
        p.referenceFailed && `Не прошёл готовый код · ${p.referenceFailed}`,
        // Шаблон приходит с сервера, но всё равно показывается как текст.
        script && `${explained ? 'Ошибка программы' : 'Ошибка без объяснения'}: ${explained ? scriptErrorLabel(script.label) : esc(script.label)} · ${script.count}`]
        .filter(Boolean);
    return `<article class="caba-row caba-problem">
        <div class="caba-identity">${identify(p.user)}</div>
        <div class="caba-identity"><strong>${analysisMission(p, title)}</strong>
            <small>Последняя неудача · ${fmtDateTime(p.lastAt)}</small></div>
        <div class="caba-outcome">
            <strong class="caba-outcome__fails">Не пройдено · ${p.failed}</strong>
            ${p.solvedLater ? '<small class="caba-outcome__resolved">Позже пройдено</small>' : ''}
            <div class="caba-outcome__reasons">${why.length ? why.map(v => `<div>${v}</div>`).join('') : 'См. замечания проверки'}</div>
        </div>
        <div class="caba-actions"><button type="button" class="cab-btn" data-act="analysis-attempt" data-index="${i}">Попытки</button>${visits(p.user)}</div>
    </article>`;
}

function results(d: AdminAnalytics, filter: boolean, title: Title): string {
    if (filter && !d.matchCount) return '<p class="caba-state" role="status">Не нашли такой аккаунт. Попробуйте часть имени или логина.</p>';
    const { visits: v, attempts: a, python: py } = d;
    const total = v.users + v.guests;
    const percent = a.total ? Math.round(a.solved / a.total * 100) : 0;
    const stat = (label: string, value: string | number, detail: string) =>
        `<div class="caba-metric"><dt>${label}</dt><dd><strong>${value}</strong><small>${detail}</small></dd></div>`;
    const range = d.visitDays === 1 ? 'за последние сутки' : `за ${d.visitDays} дней`;
    return `${filter ? people(d) : ''}
        <div class="caba-overview">
            <section class="caba-overview-group"><h4>Учебные проверки</h4><dl class="caba-metrics">
            ${stat('Всего', a.total, a.total ? `Зачтено ${a.solved} (${percent}%) · промежуточных ${a.partial}` : 'Нет попыток за период')}
            ${stat('Не пройдено', a.failed, `Без прогресса ${a.stalled} · ошибок запуска ${a.launchErrors}`)}
            </dl></section>
            <section class="caba-overview-group"><h4>Работа симулятора</h4><dl class="caba-metrics">
            ${stat(`Визиты ${range}`, total, filter ? `Активное время · ${fmtDuration(v.activeSeconds)}` : `Гостевых ${v.guests} · с входом ${v.users}`)}
            ${stat('Подготовка Python', timing(py.medianMs), py.count ? `Медиана · замеров ${py.count}` : 'Замеров пока нет')}
            ${stat('Открытие страницы', timing(v.loadMs?.medianMs ?? null), v.loadMs?.count ? `Медиана · 95% быстрее ${timing(v.loadMs.p95Ms)}` : 'Замеров пока нет')}
            </dl></section>
        </div>
        ${section(`Трудности учеников · ${d.problemCount}`,
            d.problems.length ? `${columns(['Ученик', 'Задание', 'Результат проверки', 'Действия'])}
            ${rows(d.problems, (p, i) => problemRow(p, i, title))}
            ${d.problemCount > d.problems.length ? `<p class="caba-section-note">Показаны первые ${d.problems.length}. Остальные доступны через поиск по ученику.</p>` : ''}` :
            `<p class="caba-section-note">${a.total ? 'Неудачных проверок за этот период нет.' : 'Нет записанных учебных проверок.'}</p>`,
            d.problems.length ? `Неудач с готовым решением · ${a.referenceFailed}` : '', 'caba-section--register')}
        ${d.scriptErrors ? scriptErrors(d.scriptErrors) : ''}
        ${section(`Долгие запуски Python · ${py.slowCount}`,
            d.slowStarts.length ? `${columns(['Аккаунт', 'Запуск', 'Подготовка', 'Действия'])}
            ${rows(d.slowStarts, (s, i) => `<article class="caba-row caba-slow"><div class="caba-identity">${s.user ? identify(s.user) : 'Без входа'}</div>
                <div class="caba-identity"><strong>${esc(TRACK_LABELS[s.track as AccountTrack] || s.track)}</strong><small>${fmtDateTime(s.at)}</small></div>
                <strong class="caba-duration">${timing(s.ms)}</strong><button type="button" class="cab-link" data-act="analysis-slow" data-index="${i}">Открыть визит</button></article>`)}
            ${py.slowCount > d.slowStarts.length ? `<p class="caba-section-note">Показаны ${d.slowStarts.length} самых долгих запусков.</p>` : ''}` :
            `<p class="caba-section-note">${py.count ? 'За этот период долгих запусков нет.' : 'Время подготовки сохраняется для новых запусков Python.'}</p>`,
            py.count ? `Замеров ${range} · ${py.count}. В 95% случаев подготовка заняла до ${timing(py.p95Ms)}. В список попали запуски от ${timing(py.slowThresholdMs)} без учёта полёта.` :
                'В журнале пока нет замеров.', 'caba-section--register')}
        ${section(`Посещения ${range}`,
            total ? `<div class="caba-series-list">
                ${counts('Браузеры', v.browsers, total)}${counts('Источники переходов', v.sources, total)}
                ${v.errorKinds?.length ? counts('Ошибки браузера по виду', v.errorKinds.map((entry) => ({ ...entry, label: errorKindLabel(entry.label) })), v.errorKinds.reduce((sum, entry) => sum + entry.count, 0)) : ''}
            </div>${d.crawlers ? `<p class="caba-section-note">Из них ${d.crawlers} ${plural(d.crawlers, 'визит', 'визита', 'визитов')} без распознанного браузера и системы — скорее всего роботы, исполняющие скрипты, а не люди.</p>` : ''}` :
            '<p class="caba-section-note">Журнал посещений за период пуст.</p>',
            `${total ? `Активное время · ${fmtDuration(v.activeSeconds)}. Ошибок в журнале · ${v.errors}. ` : ''}Журнал хранится до 7 дней. Учебные проверки сохраняются отдельно.`)}`;
}

export function analysisPanel(days: number, query: string, data: AdminAnalytics | null, error: string, title: Title): string {
    return `<section class="analysis caba" aria-labelledby="cabinet-analytics-title">
        <header class="caba-heading">
            <div><h3 id="cabinet-analytics-title">Аналитика</h3><p>Результаты проверок, посещаемость и скорость запуска Python.</p></div>
            <span class="caba-scope">Все организации</span>
        </header>
        <form class="caba-filter" data-form="analytics">
            <label class="cab-field"><span>Имя, фамилия или логин</span>
                <input class="cab-input" type="search" data-keep="analysis-query" name="q" value="${esc(query)}" maxlength="100" placeholder="Все пользователи и гости"></label>
            <label class="cab-field"><span>Период</span><select class="cab-input" name="days">${[1, 7, 30].map(n =>
                `<option value="${n}"${days === n ? ' selected' : ''}>${n === 1 ? '24 часа' : n + ' дней'}</option>`).join('')}</select></label>
            <div class="caba-filter-actions">
                <button class="cab-btn cab-btn--primary" type="submit">Показать</button>
                ${query ? '<button class="cab-btn" type="button" data-act="analysis-clear">Сбросить поиск</button>' : ''}
            </div>
        </form>
        ${error ? `<p class="caba-state caba-state--error" role="alert">${esc(error)}. Нажмите «Показать», чтобы повторить.</p>` :
            data ? results(data, Boolean(query), title) : '<p class="caba-state" role="status">Считаем показатели…</p>'}
    </section>`;
}
