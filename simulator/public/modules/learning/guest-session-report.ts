import { esc, fmtDateTime, fmtDuration, ICON, TRACK_LABELS } from './cabinet-kit.js';
import type { AccountUser } from './account.js';
import { BLOCK_REASON_LABELS, failReasonLabel } from './check-reasons.js';
import { scriptErrorLabel } from '../shared/notice-messages/error-labels.js';
import { offset, sessionSteps } from './guest-session-steps.js';

type Device = {
    browser: string | null; os: string | null; deviceType: string | null; language: string | null; viewport?: string;
};
type SessionUser = Pick<AccountUser, 'id' | 'fullName' | 'login' | 'role'>;
type MissionTitle = (track: keyof typeof TRACK_LABELS, id: string) => string;
export type SessionSummary = {
    id: string; startedAt: number; lastAt: number; activeSeconds: number; sourceHost: string | null;
    entryPath: string | null; ip: string | null; region: string | null; eventCount: number; errorCount: number;
    device?: Device; user?: SessionUser; authAt?: number; authKind?: 'login' | 'register';
};
/** template — обезличенный шаблон сообщения ошибки программы: только для ошибок без объяснения. */
type SessionStep = { seq: number; at: number; name: string; track?: string; questId?: string; detail?: string; template?: string; code?: string; line?: number };
export type SessionDetail = SessionSummary & { events: SessionStep[] };
export type SessionList = { sessions: SessionSummary[]; retentionDays: number };
export type SessionFilters = {
    users: boolean; search?: string; role?: string; errorsOnly?: boolean;
    student?: Pick<SessionUser, 'id' | 'login' | 'fullName'>;
    fromAnalysis?: boolean;
};

const labels: Record<string, string> = {
    session_start: 'Начало посещения', page_open: 'Открыта страница', heartbeat: 'Вкладка активна', error: 'Ошибка',
    simulator: 'Симулятор', lessons: 'Каталог уроков', course: 'Страница курса', lesson: 'Страница урока',
    mode_enter: 'Выбор режима', quest_open: 'Открыта миссия', hint_open: 'Открыта подсказка', solution_open: 'Открыто решение',
    predict: 'Ответ на вопрос', quest_check: 'Проверка программы', quest_done: 'Миссия пройдена', quest_leave: 'Выход из миссии',
    map_open: 'Открыта карта заданий', track_switch: 'Смена языка', cabinet_open: 'Открыт кабинет', feature_use: 'Открыт раздел',
    program_run: 'Запуск программы', program_ready: 'Подготовка программы завершена', program_stop: 'Остановка программы', example_open: 'Открыт пример',
    app_ready: 'Страница готова', quest_blocked: 'Проверка не запустилась', quest_fail: 'Проверка не прошла: причина', script_error: 'Ошибка программы',
    runtime: 'Исполнение программы', script: 'Скрипт', resource: 'Загрузка ресурса', network: 'Соединение', unknown: 'Причина неизвестна',
    learning: 'Обучение', free: 'Свободный полёт', right: 'Верно', wrong: 'Неверно',
    'editor-panel': 'Код', 'telemetry-panel': 'Полёт', 'drones-panel': 'Рой', 'drone-link-panel': 'Дрон',
    'manager-panel': 'Сцена', 'gamepad-panel': 'Пульт', 'settings-panel': 'Настройки', 'account-panel': 'Аккаунт',
    examples: 'Примеры', autopilot: 'Параметры автопилота'
};
/** Категория ошибки: текст ошибки остаётся в браузере, в журнал идёт только эта метка. */
const ERROR_CATEGORY_LABELS: Record<string, string> = {
    python: 'Python', lua: 'Lua', webgl: 'WebGL и графика', chunk: 'загрузка части страницы', memory: 'нехватка памяти', timeout: 'тайм-аут',
    network: 'сеть', auth: 'вход и доступ', blockly: 'Blockly', monaco: 'редактор кода', type: 'TypeError', reference: 'ReferenceError',
    syntax: 'SyntaxError', range: 'RangeError', runtime: 'выполнение', script: 'файл сценария', stylesheet: 'стили', image: 'изображение',
    media: 'видео и звук', iframe: 'встроенная страница', other: 'другое',
    'python-legacy': 'причина не определена (метка до 10.12.2026 ошибочно звалась Python)'
};
/** «runtime.webgl» → «Исполнение программы · WebGL и графика». */
export function errorKindLabel(detail: string): string {
    const [kind, category] = detail.split('.');
    return [labels[kind!], category ? ERROR_CATEGORY_LABELS[category!] ?? category : ''].filter(Boolean).join(' · ') || detail;
}
const geoSource = '<p class="guest-report__source">Регион сети приблизителен. <a href="https://db-ip.com/" target="_blank" rel="noopener noreferrer">IP Geolocation by DB-IP</a></p>';
export const SESSION_PAGE_SIZE = 25;
const roles = { admin: 'Администратор', teacher: 'Учитель', student: 'Ученик' };
const authLabel = (kind?: 'register' | 'login') => kind === 'register' ? 'Регистрация' : 'Вход в аккаунт';
const preciseDate = new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit'
});
const noAuth = 'Вход в этой сессии не зафиксирован';
const source = (host: string | null) => host || 'Источник не передан';
const visitDuration = (seconds: number) => Number.isFinite(seconds) && seconds >= 0 ? fmtDuration(seconds) : 'Нет данных';
const normalize = (value: string) => value.toLowerCase().replaceAll('ё', 'е');
const sameDay = (first: number, last: number) => new Date(first).toDateString() === new Date(last).toDateString();
const clock = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

export function filterSessions(sessions: SessionSummary[], filter: SessionFilters): SessionSummary[] {
    const terms = normalize(filter.search ?? '').trim().split(/\s+/).filter(Boolean);
    return sessions.filter(session => {
        if (filter.errorsOnly && !session.errorCount) return false;
        const user = session.user;
        if (!user) return !filter.users;
        if (!filter.users || (filter.role && user.role !== filter.role)) return false;
        if (filter.student) return user.id === filter.student.id;
        const identity = normalize(`${user.fullName} ${user.login}`);
        return terms.every(part => identity.includes(part));
    });
}

function userFilters(filter: SessionFilters): string {
    if (filter.student) {
        return `<div class="guest-report__filter">${filter.fromAnalysis ? '' : `<button type="button" class="cab-link" data-act="session-student-back">${ICON.back}К карточке ученика</button>`}
            <strong>${esc(filter.student.fullName)} · ${esc(filter.student.login)}</strong>
            <button class="cab-btn" data-act="session-all">Все пользователи</button></div>`;
    }
    const options = Object.entries(roles).map(([key, label]) =>
        `<option value="${key}"${filter.role === key ? ' selected' : ''}>${label}</option>`).join('');
    return `<div class="guest-report__filter">
        <label class="cab-field"><span>Имя, фамилия или логин</span><input class="cab-input" type="search"
            data-keep="session-search" value="${esc(filter.search)}" placeholder="Поиск пользователя"></label>
        <label class="cab-field"><span>Роль</span><select class="cab-input" data-session-role data-keep="session-role">
            <option value="">Все роли</option>${options}</select></label></div>`;
}

function deviceInfo(device?: Device) {
    const hardware = [device?.deviceType, device?.os].filter(Boolean).join(' · ');
    const browser = [device?.browser, device?.language].filter(Boolean).join(' · ');
    const lines = [hardware, browser, device?.viewport && `Окно ${device.viewport}`].filter(Boolean);
    return lines.map((line, i) => i ? `<small>${esc(line)}</small>` : esc(line)).join('') || 'Нет данных';
}

function sessionRow(v: SessionSummary) {
    const user = v.user;
    const start = esc(preciseDate.format(v.startedAt));
    const open = `<button type="button" class="cab-link" data-act="guest-detail" data-id="${esc(v.id)}"
        title="Открыть журнал действий">${user ? esc(user.fullName) : start}</button>`;
    const authTime = v.authAt == null ? '' : (sameDay(v.authAt, v.startedAt) ? clock : preciseDate).format(v.authAt);
    const auth = authTime ? `${v.authKind === 'register' ? 'Регистрация' : 'Вход'} · ${authTime}` : noAuth;
    return `<tr>
        ${user ? `<td data-label="Пользователь">${open}<small>${esc(user.login)} · ${roles[user.role]}</small></td>` : ''}
        <td data-label="Начало сессии">${user ? `${start}<small>${esc(auth)}</small>` : open}</td>
        <td data-label="Активное время">${esc(visitDuration(v.activeSeconds))}<small>Событий ${v.eventCount}</small>
            ${v.errorCount ? `<small class="guest-report__error">Ошибок ${v.errorCount}</small>` : ''}</td>
        <td data-label="Откуда пришли">${esc(source(v.sourceHost))}${v.entryPath ? `<small>${esc(v.entryPath)}</small>` : ''}</td>
        <td data-label="IP-адрес и регион">${esc(v.ip || 'Нет данных')}<small>${esc(v.region || 'Регион не определён')}</small></td>
        <td data-label="Устройство">${deviceInfo(v.device)}</td></tr>`;
}

export function sessionReport(data: SessionList, page: number, filter: SessionFilters): string {
    const { sessions, retentionDays } = data;
    const filtered = filterSessions(sessions, filter);
    const first = page * SESSION_PAGE_SIZE;
    const pageRows = filtered.slice(first, first + SESSION_PAGE_SIZE);
    const title = filter.users ? 'Сессии пользователей' : 'Посещения без входа';
    const empty = filter.search || filter.role || filter.errorsOnly ? 'Сессий по выбранным фильтрам нет.' : 'За этот период сессий нет.';
    return `<section class="guest-report"><div class="cabt-pagehead"><h3>${title}</h3>
        <button class="cab-btn" type="button" data-act="guest-refresh">Обновить</button></div>
        <p>Данные за последние ${retentionDays} дней. ${filter.users ? 'Выберите имя' : 'Выберите время начала'}, чтобы открыть журнал действий.</p>
        ${filter.users ? userFilters(filter) : ''}
        <div class="cabt-register-meta"><span role="status">Сессий ${filtered.length} из ${sessions.length} · С ошибками ${filtered.filter(v => v.errorCount > 0).length}</span>
        <label><input type="checkbox" data-act="guest-errors" data-keep="guest-errors"${filter.errorsOnly ? ' checked' : ''}> Только с ошибками</label></div>
        ${pageRows.length ? `<div class="guest-report__scroll" role="region" aria-label="${title}" tabindex="0"><table><thead><tr>
        ${filter.users ? '<th>Пользователь</th>' : ''}<th>Начало сессии</th><th>Активное время</th><th>Откуда пришли</th>
        <th>IP-адрес и регион</th><th>Устройство</th></tr></thead><tbody>${pageRows.map(sessionRow).join('')}</tbody></table></div>`
            : `<p class="cab-state">${empty}</p>`}
        ${filtered.length > SESSION_PAGE_SIZE ? `<nav aria-label="Страницы сессий"><button class="cab-btn" data-act="guest-prev"${first ? '' : ' disabled'}>Назад</button>
        <span>${first + 1}–${first + pageRows.length} из ${filtered.length}</span>
        <button class="cab-btn" data-act="guest-next"${first + pageRows.length >= filtered.length ? ' disabled' : ''}>Дальше</button></nav>` : ''}
        <p class="guest-report__source">Активное время учитывается в видимой вкладке с фокусом в течение минуты после взаимодействия. После перерыва в 30 минут начинается новая сессия.</p>
        ${geoSource}</section>`;
}

/** Цвет и значок строки журнала: запуск, ошибка, миссия, пример, прочее. */
const eventKind = (name: string): string => name === 'program_run' || name === 'program_ready' || name === 'program_stop' ? 'run'
    : name === 'error' || name === 'script_error' || name === 'quest_fail' || name === 'quest_blocked' ? 'error'
    : name.startsWith('quest_') || name === 'hint_open' || name === 'solution_open' || name === 'predict' ? 'mission'
    : name === 'example_open' ? 'example' : 'other';

function sessionEvents(v: SessionDetail, titleOf?: MissionTitle): string {
    const events = v.events.filter(e => e.name !== 'heartbeat').map(e => {
        const check = e.name === 'quest_check' ? ({ pass: 'Пройдена', partial: 'Частично', fail: 'Не пройдена' }[e.detail?.split('.')[0] ?? '']) : undefined;
        const track = e.track as keyof typeof TRACK_LABELS;
        const mission = titleOf && TRACK_LABELS[track] && e.questId ? titleOf(track, e.questId) : e.questId;
        const time = (e.name === 'program_ready' || e.name === 'app_ready') && e.detail ? `${(Number(e.detail) / 1000).toLocaleString('ru-RU')} с` : undefined;
        const named = e.name === 'error' ? errorKindLabel(e.detail ?? '') : e.name === 'quest_fail' ? failReasonLabel(e.detail ?? '')
            : e.name === 'script_error' ? scriptErrorLabel(e.detail ?? '', false)
            : e.name === 'quest_blocked' ? BLOCK_REASON_LABELS[e.detail ?? ''] ?? e.detail : undefined;
        const details = [TRACK_LABELS[track] ?? e.track, mission, time ?? check ?? named ?? labels[e.detail ?? ''] ?? e.detail].filter(Boolean).join(' · ');
        // Язык уже назван строкой выше; шаблон показывают только ошибки, для которых в словаре нет объяснения.
        return { at: e.at, kind: eventKind(e.name), name: labels[e.name] ?? e.name, details: details + (e.template && e.name === 'script_error' ? ` · шаблон: ${e.template}` : e.template && e.name === 'error' ? ` · место: ${e.template}` : ''), auth: false };
    });
    if (v.user && v.authAt != null) {
        const at = v.authAt;
        const index = events.findIndex(event => event.at > at || (event.at === at && event.name !== labels.session_start));
        events.splice(index < 0 ? events.length : index, 0, { at, kind: 'other', name: authLabel(v.authKind), details: v.user.login, auth: true });
    }
    if (!events.length) return '<p>В сохранённой части журнала пока есть только отметки времени.</p>';
    const format = sameDay(v.startedAt, v.lastAt) ? clock : preciseDate;
    return `<ol>${events.map(e => {
        const stamp = new Date(e.at);
        return `<li${e.auth ? ' data-auth-event' : ''} data-kind="${e.kind}"><time datetime="${stamp.toISOString()}">${esc(format.format(e.at))}<small>${esc(offset(e.at, v.startedAt))}</small></time>
            <div><strong>${esc(e.name)}</strong>${e.details ? `<small>${esc(e.details)}</small>` : ''}</div></li>`;
    }).join('')}</ol>`;
}

export function sessionTimeline(v: SessionDetail, titleOf?: MissionTitle): string {
    const user = v.user;
    const eventTimes = v.events.map(event => event.at).filter(Number.isFinite);
    if (v.authAt != null && Number.isFinite(v.authAt)) eventTimes.push(v.authAt);
    const eventSpan = eventTimes.length ? Math.floor((Math.max(...eventTimes) - Math.min(...eventTimes)) / 1000) : NaN;
    const fields = [
        ['Начало сессии', preciseDate.format(v.startedAt)], ['Последняя активность', preciseDate.format(v.lastAt)],
        ['Между сохранёнными событиями', visitDuration(eventSpan)],
        ['Активное время', visitDuration(v.activeSeconds)], ['Ошибки', String(v.errorCount)],
        ['Откуда пришли', source(v.sourceHost)], ['Страница начала', v.entryPath || 'Не определена'],
        ['IP-адрес', v.ip || 'Нет данных'], ['Регион сети', v.region || 'Не определён']
    ];
    if (user) fields.splice(1, 0, [authLabel(v.authKind), v.authAt == null ? noAuth : preciseDate.format(v.authAt)]);
    if (v.device) fields.push(
        ['Тип устройства', v.device.deviceType || 'Нет данных'], ['Операционная система', v.device.os || 'Нет данных'],
        ['Браузер', v.device.browser || 'Нет данных'], ['Язык браузера', v.device.language || 'Нет данных'],
        ['Размер окна в CSS-пикселях', v.device.viewport || 'Нет данных']
    );
    else fields.push(['Устройство', 'Нет данных']);
    return `<section class="guest-report">
        <button class="cab-link" data-act="guest-back">${ICON.back} ${user ? 'К сессиям пользователей' : 'К гостевым сессиям'}</button>
        <div class="cabt-pagehead"><div><h3 tabindex="-1" data-guest-heading>${user ? esc(user.fullName) : `Посещение · ${esc(fmtDateTime(v.startedAt))}`}</h3>
            ${user ? `<small>${roles[user.role]} · ${esc(user.login)}</small>` : ''}</div><button class="cab-btn" data-act="guest-refresh">Обновить</button></div>
        <dl class="session-meta">${fields.map(([name, value]) => `<div><dt>${esc(name)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>
        ${geoSource}
        <h4>Что запускали</h4>
        ${sessionSteps(v.events, v.startedAt, titleOf)}
        <h4>Журнал действий</h4>
        ${v.events.length < v.eventCount ? '<p>Показана последняя часть журнала.</p>' : ''}
        ${sessionEvents(v, titleOf)}</section>`;
}

export type AccountAccessEntry = {
    at: number; kind: 'login' | 'register'; ip: string | null; region: string | null; sourceHost: string | null; device?: Device;
};
export function accountAccessReport(login: string, fullName: string, entries: AccountAccessEntry[] | undefined, error: string, busy: boolean): string {
    const rows = entries?.map(entry => `<tr>
        <td data-label="Время">${esc(preciseDate.format(entry.at))}</td><td data-label="Событие">${authLabel(entry.kind)}</td>
        <td data-label="IP-адрес">${esc(entry.ip || 'Нет данных')}</td><td data-label="Регион сети">${esc(entry.region || 'Не определён')}</td>
        <td data-label="Откуда пришли">${esc(source(entry.sourceHost))}</td><td data-label="Устройство">${deviceInfo(entry.device)}</td></tr>`).join('');
    return `<section class="guest-report"><div class="cabt-pagehead"><h3>Входы в аккаунт</h3></div><p>Успешные входы и регистрации за последние 7 дней.</p>
        <form class="guest-report__filter" data-form="access-history"><label class="cab-field"><span>Логин</span>
        <input class="cab-input" type="search" required maxlength="150" name="login" data-keep="access-login" value="${esc(login)}"></label>
        <button class="cab-btn" type="submit"${busy ? ' disabled' : ''}>Найти входы</button></form>
        ${busy ? '<p role="status">Ищем входы…</p>' : ''}
        ${error ? `<p role="alert">${esc(error)}</p>` : ''}
        ${fullName ? `<h4>${esc(fullName)}</h4>` : ''}
        ${rows ? `<div class="guest-report__scroll" tabindex="0" role="region" aria-label="История входов"><table><thead><tr>
        <th>Время</th><th>Событие</th><th>IP-адрес</th><th>Регион сети</th><th>Откуда пришли</th><th>Устройство</th></tr></thead><tbody>${rows}</tbody></table></div>${geoSource}`
            : entries ? '<p role="status">За этот период записей о входе нет.</p>' : ''}</section>`;
}
