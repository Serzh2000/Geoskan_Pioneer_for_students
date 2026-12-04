import { esc, fmtDateTime, fmtDuration } from './cabinet-kit.js';

export type GuestVisit = {
    id: string; startedAt: number; lastAt: number; activeSeconds: number; sourceHost: string | null;
    entryPath: string | null; ip: string | null; region: string | null; eventCount: number; errorCount: number;
};
export type GuestStep = { seq: number; at: number; name: string; track?: string; questId?: string; detail?: string };
export type GuestVisitDetail = GuestVisit & { events: GuestStep[] };
export type GuestVisits = { sessions: GuestVisit[]; retentionDays: number };

const labels: Record<string, string> = {
    session_start: 'Начало посещения', page_open: 'Открыта страница', heartbeat: 'Вкладка активна', error: 'Ошибка',
    simulator: 'Симулятор', lessons: 'Каталог уроков', course: 'Страница курса', lesson: 'Страница урока',
    mode_enter: 'Выбор режима', quest_open: 'Открыта миссия', hint_open: 'Открыта подсказка', solution_open: 'Открыто решение',
    predict: 'Ответ на вопрос', quest_check: 'Проверка программы', quest_done: 'Миссия пройдена', quest_leave: 'Выход из миссии',
    map_open: 'Открыта карта заданий', track_switch: 'Смена языка', cabinet_open: 'Открыт кабинет', feature_use: 'Открыт раздел',
    runtime: 'Исполнение программы', script: 'Скрипт', resource: 'Загрузка ресурса', network: 'Соединение', unknown: 'Причина неизвестна',
    learning: 'Обучение', free: 'Свободный полёт', right: 'Верно', wrong: 'Неверно',
    'editor-panel': 'Код', 'telemetry-panel': 'Полёт', 'drones-panel': 'Рой', 'drone-link-panel': 'Дрон',
    'manager-panel': 'Сцена', 'gamepad-panel': 'Пульт', 'settings-panel': 'Настройки', 'account-panel': 'Аккаунт',
    examples: 'Примеры', autopilot: 'Параметры автопилота'
};
const geoSource = '<p class="guest-report__source">Регион сети приблизителен. <a href="https://db-ip.com/" target="_blank" rel="noopener noreferrer">IP Geolocation by DB-IP</a></p>';
const whereFrom = (visit: GuestVisit) => esc(visit.sourceHost || 'Источник не передан');
export const GUEST_PAGE_SIZE = 25;

export function guestSummary(data: GuestVisits, page: number, errorsOnly: boolean): string {
    const { sessions, retentionDays } = data;
    const filtered = errorsOnly ? sessions.filter(v => v.errorCount > 0) : sessions;
    const first = page * GUEST_PAGE_SIZE;
    const pageRows = filtered.slice(first, first + GUEST_PAGE_SIZE);
    const rows = pageRows.map(v => `<tr>
        <td><button type="button" class="cab-link" data-act="guest-detail" data-id="${esc(v.id)}">${esc(fmtDateTime(v.startedAt))}</button></td>
        <td>${whereFrom(v)}</td><td>${esc(fmtDuration(v.activeSeconds))}</td><td>${v.eventCount}</td>
        <td>${v.errorCount}</td><td>${esc(v.ip || 'Нет данных')}</td><td>${esc(v.region || 'Не определён')}</td></tr>`).join('');
    return `<section class="guest-report"><div class="cabt-pagehead"><h3>Анонимные сессии</h3>
        <button class="cab-btn" type="button" data-act="guest-refresh">Обновить</button></div>
        <p>Посещения без входа за последние ${retentionDays} дней. Активное время учитывается в видимой вкладке с фокусом в течение минуты после взаимодействия. После 30 минут без взаимодействия начинается новый визит при возвращении. Откройте время входа, чтобы увидеть действия гостя.</p>
        <div class="cabt-register-meta"><span>Посещений: ${sessions.length} · С ошибками: ${sessions.filter(v => v.errorCount > 0).length}</span>
        <label><input type="checkbox" data-act="guest-errors"${errorsOnly ? ' checked' : ''}> Только с ошибками</label></div>
        ${rows ? `<div class="guest-report__scroll" role="region" aria-label="Посещения без входа" tabindex="0"><table><thead><tr>
        <th>Вход</th><th>Откуда пришли</th><th>Активное время</th><th>События</th><th>Ошибки</th><th>IP-адрес</th><th>Регион</th></tr></thead><tbody>${rows}</tbody></table></div>`
            : `<p class="cab-state">${errorsOnly ? 'Сессий с ошибками за этот период нет.' : 'Пока нет гостевых посещений.'}</p>`}
        ${filtered.length > GUEST_PAGE_SIZE ? `<nav aria-label="Страницы посещений"><button class="cab-btn" data-act="guest-prev"${first ? '' : ' disabled'}>Назад</button>
        <span>${first + 1}–${first + pageRows.length} из ${filtered.length}</span>
        <button class="cab-btn" data-act="guest-next"${first + pageRows.length >= filtered.length ? ' disabled' : ''}>Дальше</button></nav>` : ''}
        ${geoSource}</section>`;
}

export function guestTimeline(v: GuestVisitDetail): string {
    const events = v.events.filter(e => e.name !== 'heartbeat');
    const step = (e: GuestStep) => {
        const detail = e.name === 'quest_check' ? ({ pass: 'Пройдена', partial: 'Частично', fail: 'Не пройдена' }[e.detail?.split('.')[0] ?? '']) : undefined;
        const context = [e.track, e.questId, detail ?? labels[e.detail ?? ''] ?? e.detail].filter(Boolean).map(esc).join(' · ');
        return `<li><time>${esc(new Date(e.at).toLocaleTimeString('ru-RU'))}</time><div><strong>${esc(labels[e.name] ?? e.name)}</strong>${context ? `<small>${context}</small>` : ''}</div></li>`;
    };
    const fields = [['Вход', fmtDateTime(v.startedAt)], ['Последняя активность', fmtDateTime(v.lastAt)], ['Активное время', fmtDuration(v.activeSeconds)],
        ['Откуда пришли', v.sourceHost || 'Источник не передан'], ['Страница входа', v.entryPath || 'Не определена'],
        ['IP-адрес', v.ip || 'Нет данных'], ['Регион сети', v.region || 'Не определён'], ['Ошибки', String(v.errorCount)]];
    return `<section class="guest-report"><button class="cab-link" data-act="guest-back">К анонимным сессиям</button>
        <h3 tabindex="-1" data-guest-heading>Посещение · ${esc(fmtDateTime(v.startedAt))}</h3>
        <dl>${fields.map(([name, value]) => `<div><dt>${esc(name)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>
        <h4>Действия гостя</h4>${events.length ? `<ol>${events.map(step).join('')}</ol>` : '<p>В сохранённой части журнала пока есть только отметки времени.</p>'}
        ${geoSource}</section>`;
}

export type AccountAccessEntry = {
    at: number; kind: 'login' | 'register'; ip: string | null; region: string | null; sourceHost: string | null;
};
export function accountAccessReport(login: string, fullName: string, entries: AccountAccessEntry[] | undefined, error: string, busy: boolean): string {
    const rows = entries?.map(entry => `<tr><td>${esc(fmtDateTime(entry.at))}</td><td>${entry.kind === 'register' ? 'Регистрация' : 'Вход'}</td>
        <td>${esc(entry.ip || 'Нет данных')}</td><td>${esc(entry.region || 'Не определён')}</td><td>${esc(entry.sourceHost || 'Источник не передан')}</td></tr>`).join('');
    return `<section class="guest-report"><h3>Входы в аккаунт</h3><p>Успешные входы и регистрации за последние 7 дней.</p>
        <form class="cabt-journal-tools" data-form="access-history"><label class="cab-field"><span>Логин</span>
        <input class="cab-input" type="search" required maxlength="150" name="login" data-keep="access-login" value="${esc(login)}"></label>
        <button class="cab-btn" type="submit"${busy ? ' disabled' : ''}>Найти входы</button></form>
        ${busy ? '<p role="status">Ищем входы…</p>' : ''}
        ${error ? `<p role="alert">${esc(error)}</p>` : ''}
        ${fullName ? `<h4>${esc(fullName)}</h4>` : ''}
        ${rows ? `<div class="guest-report__scroll" tabindex="0" role="region" aria-label="История входов"><table><thead><tr>
        <th>Время</th><th>Событие</th><th>IP-адрес</th><th>Регион сети</th><th>Откуда пришли</th></tr></thead><tbody>${rows}</tbody></table></div>${geoSource}`
            : entries ? '<p role="status">За этот период записей о входе нет.</p>' : ''}</section>`;
}
