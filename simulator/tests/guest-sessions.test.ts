import { jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AccountStore, registerAccountRoutes } from '../server/accounts.js';
import { GuestSessions, GUEST_RETENTION_DAYS, guestLessonPaths } from '../server/guest-sessions.js';
import { SEO_TRACKS, lessonPath, renderSitemap } from '../server/seo-pages.js';

function service(directory: string | null = null, trustProxy = false) {
    const store = new AccountStore(null);
    const app = express();
    if (trustProxy) app.set('trust proxy', 'loopback');
    app.use(express.json());
    const sessions = new GuestSessions(directory);
    registerAccountRoutes(app, store, undefined, undefined, undefined, undefined, sessions);
    return { app, store, sessions };
}

const postPath = '/api/guest-sessions';
const adminPath = '/api/admin/guest-sessions';

test('за штатным прокси лимит гостевых пакетов привязан к адресу клиента', async () => {
    const { app, sessions } = service(null, true);
    const sid = randomUUID();
    const post = (address: string) => request(app).post(postPath).set('X-Forwarded-For', address)
        .send({ sid, events: [] });
    for (let i = 0; i < 60; i++) await post('198.51.100.10').expect(200);
    await post('192.0.2.99, 198.51.100.10').expect(429);
    expect(sessions.get(sid)?.ip).toBe('198.51.100.10');
    await post('198.51.100.11').expect(200);
});

test('некорректный файл не мешает восстановить другие гостевые сеансы', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pioneer-guest-'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
        const id = randomUUID();
        new GuestSessions(dir).record({ sid: id, events: [] }, '127.0.0.1');
        const corrupt = path.join(dir, randomUUID() + '.json');
        fs.writeFileSync(corrupt, 'null');
        expect(new GuestSessions(dir).list()).toMatchObject([{ id }]);
        expect(fs.existsSync(corrupt)).toBe(false);
    } finally {
        warn.mockRestore();
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('гостевой HTTP журнал не принимает подставные адреса и содержит только разрешённые поля', async () => {
    const { app, store } = service();
    await store.createUser('admin', 'Администратор', 'admin', 'password123', { consented: true });
    const sid = randomUUID();
    const body = { sid, entryPath: '/uroki/lua/?token=secret#private', sourceHost: 'PROJECT.Example:443',
        ip: '203.0.113.42', region: 'secret', events: [
            { seq: 2, name: 'error', detail: 'script', stack: 'secret' },
            { seq: 1, name: 'quest_open', track: 'lua', questId: 'quest-42', detail: 'secret', code: 'secret' },
            { seq: 3, name: 'free text', detail: 'secret' },
            { seq: 4, name: 'feature_use', detail: 'autopilot' }, { seq: 5, name: 'feature_use', detail: 'secret' }
        ] };
    const post = () => request(app).post(postPath).set('X-Forwarded-For', '203.0.113.42').set('X-Geo-Region', 'secret').send(body);
    expect((await post().expect(200)).body.accepted).toBe(4);
    expect((await post().expect(200)).body.accepted).toBe(0);
    await request(app).get(adminPath).expect(401);
    await request(app).get(adminPath + '/' + sid).expect(401);
    const admin = request.agent(app);
    await admin.post('/api/auth/login').send({ login: 'admin', password: 'password123' }).expect(200);
    const list = await admin.get(adminPath).expect(200).expect('Cache-Control', 'no-store');
    expect(list.body.retentionDays).toBe(7);
    expect(list.body.sessions).toHaveLength(1);
    expect(list.body.sessions[0]).toMatchObject({ id: sid, entryPath: '/uroki/lua/', sourceHost: 'project.example',
        ip: '127.0.0.1', region: null, eventCount: 4, errorCount: 1 });
    expect(list.body.sessions[0].events).toBeUndefined();
    const { body: { session } } = await admin.get(adminPath + '/' + sid).expect(200);
    expect(session.events).toMatchObject([{ seq: 1, name: 'quest_open', track: 'lua' }, { seq: 2, name: 'error', detail: 'script' },
        { seq: 4, name: 'feature_use', detail: 'autopilot' }, { seq: 5, name: 'feature_use' }]);
    expect(JSON.stringify(session)).not.toContain('secret');
    await admin.get(adminPath + '/' + randomUUID()).expect(404);
    await admin.post(postPath).send(body).expect(403);
    await request(app).post(postPath).set('Sec-Fetch-Site', 'cross-site').send(body).expect(403);
    await request(app).post(postPath).send({ sid: '../outside', events: [] }).expect(400);
    await request(app).post(postPath).send({ sid, events: Array(31).fill({}) }).expect(400);
});

test('после 1000 сеансов новый вытесняет самый старый', () => {
    const sessions = new GuestSessions();
    const oldest = randomUUID();
    for (let n = 0; n < 1001; n++) sessions.record({ sid: n ? randomUUID() : oldest, events: [] }, undefined);
    expect(sessions.get(oldest)).toBeUndefined();
    expect(sessions.list()).toHaveLength(1000);
});

test('вход из поиска сохраняет адрес существующего урока любого курса, псевдонимы домашней страницы нормализуются', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pioneer-guest-sitemap-'));
    try {
        const paths = SEO_TRACKS.map(course => lessonPath(course.slug, 'practice-001'));
        const sitemap = path.join(dir, 'sitemap-lessons.xml');
        fs.writeFileSync(sitemap, renderSitemap(paths, '2026-01-01'));
        const sessions = new GuestSessions(null, undefined, guestLessonPaths(sitemap));
        function recordedEntry(entryPath: string) {
            const sid = randomUUID();
            sessions.record({ sid, entryPath, events: [] }, undefined);
            return sessions.get(sid)?.entryPath;
        }
        for (const page of paths) expect(recordedEntry(page + '?private=123')).toBe(page);
        for (const alias of ['/index.html', '/simulator/', '/demo=student']) expect(recordedEntry(alias)).toBe('/');
        expect(recordedEntry('/uroki/lua/private-name/')).toBeNull();
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('только настроенному прокси доверяется адрес; учителю и админу при просмотре за учителя журнал закрыт', async () => {
    const { app, store, sessions } = service(null, true);
    const sid = randomUUID();
    await request(app).post(postPath).set('X-Forwarded-For', '192.0.2.1, 203.0.113.20')
        .send({ sid, sourceHost: 'https://a.example/?secret', entryPath: '/profile/private', events: [] }).expect(200);
    expect(sessions.get(sid)).toMatchObject({ ip: '203.0.113.20', sourceHost: null, entryPath: null });
    const teacher = await store.createUser('teacher', 'Учитель', 'teacher', 'password123', { consented: true });
    await store.createUser('admin', 'Администратор', 'admin', 'password123', { consented: true });
    const staff = request.agent(app);
    await staff.post('/api/auth/login').send({ login: 'teacher', password: 'password123' }).expect(200);
    await staff.get(adminPath).expect(403);
    await staff.get(adminPath + '/' + sid).expect(403);
    const admin = request.agent(app);
    await admin.post('/api/auth/login').send({ login: 'admin', password: 'password123' }).expect(200);
    await admin.post('/api/admin/teachers/' + teacher.id + '/view').expect(200);
    await admin.get(adminPath).expect(403);
    await admin.get(adminPath + '/' + sid).expect(403);
});

test('повторы не увеличивают время, сохраняются 200 последних событий, истёкшие файлы удаляются', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pioneer-guest-'));
    const sid = randomUUID();
    const start = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(start);
    try {
        const sessions = new GuestSessions(dir);
        const batch = (seq: number) => ({ sid, activeSeconds: 9999, events: [{ seq, name: 'heartbeat' }] });
        sessions.record(batch(1), '127.0.0.1');
        clock.mockReturnValue(start + 60_000);
        for (let seq = 2; seq <= 205; seq++) sessions.record(batch(seq), '127.0.0.1');
        const reloaded = new GuestSessions(dir);
        expect(reloaded.record(batch(2), '127.0.0.1')).toBe(0);
        expect(reloaded.get(sid)).toMatchObject({ eventCount: 205, activeSeconds: 60 });
        expect(reloaded.get(sid)?.events).toHaveLength(200);
        expect(reloaded.get(sid)?.events[0].seq).toBe(6);
        clock.mockReturnValue(start + GUEST_RETENTION_DAYS * 86_400_000);
        expect(new GuestSessions(dir).list()).toEqual([]);
        expect(fs.readdirSync(dir)).toEqual([]);
    } finally {
        clock.mockRestore();
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('журнал принимает время загрузки, категорию ошибки и причины проверок только из закрытых списков', async () => {
    const { app, sessions } = service();
    const sid = randomUUID();
    const quest = { track: 'blocks', questId: 'bk-takeoff-land' };
    const events = [
        { seq: 1, name: 'app_ready', detail: '4300' }, { seq: 2, name: 'error', detail: 'runtime.webgl' },
        { seq: 3, name: 'error', detail: 'runtime.Текст ошибки' }, { seq: 4, name: 'error' },
        { seq: 5, name: 'quest_blocked', ...quest, detail: 'empty' }, { seq: 6, name: 'quest_fail', ...quest, detail: 'nolift' },
        { seq: 7, name: 'quest_fail', ...quest, detail: 'Дрон не взлетел' }, { seq: 8, name: 'app_ready', detail: 'secret' }
    ];
    expect((await request(app).post(postPath).send({ sid, events })).body.accepted).toBe(7);
    expect(sessions.get(sid)?.events.map((event) => [event.seq, event.name, event.detail])).toEqual([
        [1, 'app_ready', '4300'], [2, 'error', 'runtime.webgl'], [3, 'error', 'unknown'], [4, 'error', 'unknown'],
        [5, 'quest_blocked', 'empty'], [6, 'quest_fail', 'nolift'], [7, 'quest_fail', undefined]
    ]);
});

test('ошибка программы попадает в журнал категорией, а шаблон — только из слов закрытого списка и без кода', async () => {
    const { app, sessions } = service();
    const sid = randomUUID();
    const quest = { track: 'lua', questId: 'academy-003' };
    const events = [
        { seq: 1, name: 'script_error', ...quest, detail: 'lua.syntax.missingEnd', template: 'secret template' },
        { seq: 2, name: 'script_error', track: 'python', detail: 'py.runtime.other.typeerror', template: 'TypeError: *() got #' },
        { seq: 3, name: 'script_error', track: 'python', detail: 'py.runtime.other.typeerror', template: "TypeError: ivan() got 'secret'" },
        { seq: 4, name: 'script_error', track: 'python', detail: 'TypeError:ivan()' },
        { seq: 5, name: 'script_error', track: 'python', detail: 'py.runtime.other.madeup', template: 'TypeError: *() got #' },
        { seq: 6, name: 'program_run', track: 'lua', template: 'TypeError: *() got #' }
    ];
    expect((await request(app).post(postPath).send({ sid, events })).body.accepted).toBe(4);
    expect(sessions.get(sid)?.events.map((event) => [event.seq, event.name, event.detail, event.template, 'code' in event])).toEqual([
        [1, 'script_error', 'lua.syntax.missingEnd', undefined, false],
        [2, 'script_error', 'py.runtime.other.typeerror', 'TypeError: *() got #', false],
        [3, 'script_error', 'py.runtime.other.typeerror', undefined, false],
        [6, 'program_run', undefined, undefined, false]
    ]);
});

test('метка runtime.python из журнала до исправления классификатора читается как python-legacy, после — как есть', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pioneer-guest-'));
    const clock = jest.spyOn(Date, 'now');
    try {
        const sessions = new GuestSessions(dir);
        const old = randomUUID(), fresh = randomUUID();
        clock.mockReturnValue(Date.UTC(2026, 11, 9, 12));
        sessions.record({ sid: old, events: [{ seq: 1, name: 'error', detail: 'runtime.python' }, { seq: 2, name: 'error', detail: 'runtime.webgl' }] }, '127.0.0.1');
        clock.mockReturnValue(Date.UTC(2026, 11, 11));
        sessions.record({ sid: fresh, events: [{ seq: 1, name: 'error', detail: 'runtime.python' }] }, '127.0.0.1');
        expect(sessions.get(old)?.events.map(event => event.detail)).toEqual(['runtime.python-legacy', 'runtime.webgl']);
        expect(sessions.get(fresh)?.events.map(event => event.detail)).toEqual(['runtime.python']);
        expect([...sessions.analyticsVisits()].flatMap(visit => visit.events.map(event => event.detail)).sort())
            .toEqual(['runtime.python', 'runtime.python-legacy', 'runtime.webgl']);
    } finally {
        clock.mockRestore();
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('у ошибки сохраняется место в коде сборки, а чужой скрипт и произвольный текст отбрасываются', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pioneer-guest-'));
    try {
        const sessions = new GuestSessions(dir);
        const sid = randomUUID();
        sessions.record({ sid, events: [
            { seq: 1, name: 'error', detail: 'runtime.type', template: 'simulator-UpCzgqYl.js:1:23456' },
            { seq: 2, name: 'error', detail: 'runtime.type', template: 'https://evil.example/x.js:1:2' },
            { seq: 3, name: 'error', detail: 'runtime.type', template: 'Иван Петров' },
            { seq: 4, name: 'heartbeat', template: 'simulator-UpCzgqYl.js:1:23456' }
        ] }, '127.0.0.1');
        expect(sessions.get(sid)?.events.map(event => event.template)).toEqual(['simulator-UpCzgqYl.js:1:23456', undefined, undefined, undefined]);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('код запуска хранится только у гостей, не длиннее лимита, с общим потолком на посещение; номер строки — только целый', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pioneer-guest-'));
    try {
        const sessions = new GuestSessions(dir);
        const guest = randomUUID(), member = randomUUID();
        const run = (seq: number, code: string) => ({ seq, name: 'program_run', track: 'lua', code });
        sessions.record({ sid: guest, events: [run(1, 'x'.repeat(7000)), run(2, 'print(1)\u0000'), { seq: 3, name: 'script_error', detail: 'lua.syntax.other', line: 4 }, { seq: 4, name: 'script_error', detail: 'lua.syntax.other', line: -5 }] }, '127.0.0.1');
        const events = sessions.get(guest)!.events;
        expect(events[0].code).toHaveLength(6000);
        expect(events[1].code).toBe('print(1)');
        expect(events.map(event => event.line)).toEqual([undefined, undefined, 4, undefined]);
        sessions.record({ sid: member, events: [run(1, 'secret()')] }, '127.0.0.1', undefined, 'user-1');
        expect(sessions.get(member, 'user')?.events[0].code).toBeUndefined();
        const big = randomUUID();
        sessions.record({ sid: big, events: Array.from({ length: 14 }, (_, i) => run(i + 1, 'y'.repeat(5000))) }, '127.0.0.1');
        const kept = sessions.get(big)!.events.filter(event => event.code);
        expect(kept.length * 5000).toBeLessThanOrEqual(60_000);
        expect(sessions.get(big)!.events).toHaveLength(14);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
