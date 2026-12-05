import { jest } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { AccountStore, registerAccountRoutes } from '../server/accounts.js';
import { AttemptLog, type Attempt } from '../server/attempts.js';
import { GuestSessions } from '../server/guest-sessions.js';
import { adminAnalytics } from '../server/admin-analytics.js';

const endpoint = '/api/admin/analytics';
const password = 'test-analytics-password';
const day = 86_400_000;
const visitKey = () => ({ sid: randomUUID(), proof: randomUUID() });
const ready = (seq: number, detail: string, track = 'python') => ({ name: 'program_ready', seq, detail, track });

test('только администратор может найти аккаунт в другой организации и увидеть сводку без кода и сетевых адресов', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pioneer-analytics-'));
    try {
        const app = express();
        app.use(express.json());
        const store = new AccountStore(null);
        const visits = new GuestSessions();
        const attempts = new AttemptLog(path.join(directory, 'attempts.jsonl'));
        registerAccountRoutes(app, store, attempts, undefined, undefined, undefined, visits);
        const admin = await store.createUser('admin', 'Администратор', 'admin', password, { consented: true });
        const { org, user: teacher } = await store.createTeacherWithOrg('Учитель', 'staff', password, 'Орбита', true);
        const pupil = await store.createUser('student', 'Пётр Тестов', 'pupil', password, { orgId: org.id, consented: true });
        const twin = await store.createUser('student', pupil.fullName, 'pupil2', password, { consented: true });
        const gone = await store.createUser('student', 'Удалён', 'gone', password);
        const now = Date.now();
        const base: Attempt = { userId: pupil.id, at: now, questId: 'mission', track: 'python',
            name: 'secret_old_name', code: 'secret_code', solved: false, titles: ['secret_title'] };
        await attempts.add({ ...base, at: now - 9 * day });
        await attempts.add({ ...base, at: now - 2 * day, origin: 'ref', titles: ['Есть ошибка запуска', 'Есть ошибка запуска'] });
        await attempts.add({ ...base, at: now - 60_000, titles: ['Нет прогресса 21 с · Взлёт, 2,4 м'], origin: 'ref' });
        await attempts.add({ ...base, solved: true });
        await attempts.add({ ...base, partial: true, origin: 'ref' });
        await attempts.add({ ...base, track: 'lua', titles: ['Программа 19 секунд ничего не делает'] });
        await attempts.add({ ...base, userId: twin.id });
        await attempts.add({ ...base, userId: gone.id });
        await store.deleteUser(gone); // The stale attempt line survives; its owner must be excluded.
        const guest = visitKey();
        const account = visitKey();
        const agent = request.agent(app);
        const signIn = (login: string) => agent.post('/api/auth/login').send({ login, password }).expect(200);
        await agent.post('/api/guest-sessions').send({ ...guest, sourceHost: '192.0.2.61',
            events: [ready(1, '15000'), { seq: 2, name: 'error' }] }).expect(200);
        await agent.get(endpoint).expect(401);
        await signIn(pupil.login);
        await agent.get(endpoint).expect(403);
        const ua = 'Mozilla/5.0 Chrome/143.0.0.0 secret_user_agent';
        const post = () => agent.post('/api/user-sessions').set('X-Pioneer-User', pupil.id).set('User-Agent', ua).send({
            ...account, sourceHost: 'course.example', events: [
                ready(1, '500'), ready(2, '10000', 'sdk2'), ready(3, '100', 'lua'), ready(4, '1800000'), ready(5, 'bad')
            ]
        });
        await post().expect(200);
        await post().expect(200);
        await signIn(teacher.login);
        await agent.get(endpoint).expect(403);
        await signIn(admin.login);
        const response = await agent.get(endpoint).set('X-Pioneer-Org', admin.orgId).expect('Cache-Control', 'no-store').expect(200);
        const data = response.body;
        expect(data.attempts).toEqual({ total: 6, failed: 4, solved: 1, partial: 1, stalled: 1, launchErrors: 1, referenceFailed: 2 });
        expect(data.problemCount).toBe(3);
        const user = { id: pupil.id, fullName: pupil.fullName, login: 'pupil', role: 'student', orgName: org.name, orgId: org.id };
        expect(data.problems[0]).toMatchObject({ user, track: 'python', questId: 'mission', failed: 2, solvedLater: true });
        expect(data.visits).toMatchObject({ users: 1, guests: 1, errors: 1 });
        expect(data.visits.browsers).toContainEqual({ label: 'Chrome 143', count: 1 });
        expect(data.visits.sources).toContainEqual({ label: 'course.example', count: 1 });
        expect(data.python).toEqual({ count: 3, slowCount: 2, medianMs: 10_000, p95Ms: 15_000, slowThresholdMs: 10_000 });
        expect(data.slowStarts).toMatchObject([{ sid: guest.sid, user: null, track: 'python' },
            { sid: account.sid, user, track: 'sdk2' }]);
        for (const privateText of ['192.0.2.61', '127.0.0.1', 'proof', account.proof, guest.proof, 'secret_', gone.id]) {
            expect(response.text).not.toContain(privateText);
        }
        const lookup = async (params: Record<string, string>) => (await agent.get(endpoint).query(params).expect(200)).body;
        const found = await lookup({ q: 'Тестов ПЕТР' });
        expect(found.matchCount).toBe(2);
        expect(found.matches).toContainEqual(user);
        expect(found.visits.guests).toBe(0);
        const exact = await lookup({ q: 'Пётр', userId: pupil.id, days: '1' });
        expect(exact.matches).toEqual([user]);
        expect(exact.attempts.total).toBe(4);
        expect(exact.python.medianMs).toBe(5250);
        expect((await lookup({ q: 'PUPIL' })).matches[0]).toEqual(user);
        const month = await lookup({ days: '30' });
        expect(month.visitDays).toBe(7);
        expect(month.attempts.total).toBe(7);
        await agent.get(endpoint).query({ days: 29 }).expect(400);
        await agent.get(endpoint).set('X-Pioneer-User', pupil.id).expect(401);
        await agent.post('/api/admin/teachers/' + teacher.id + '/view').expect(200);
        await agent.get(endpoint).expect(403);
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
}, 30_000);

test('периоды учитывают время визитов, а повторная ошибка после успеха снова видна', () => {
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now - 2 * day);
    try {
        const visits = new GuestSessions();
        const key = visitKey();
        visits.record({ ...key, events: [ready(1, '30000')] });
        clock.mockReturnValue(now - 2 * day + 60_000);
        visits.record({ ...key, activeSeconds: 45, events: [] });
        clock.mockReturnValue(now);
        const user = { id: 'a', login: 'test', fullName: 'Тест', role: 'student' as const, orgId: 'main', orgName: 'Школа' };
        const failure: Attempt = { at: now - 100, questId: 'abc', track: 'python', userId: 'a', name: 'Тест', solved: false,
            code: '', titles: ['Программа 20 секунд ничего не делает'] };
        const attempts = [failure, { ...failure, at: now - 50, solved: true }, { ...failure, at: now }];
        const week = adminAnalytics([user], attempts, visits, 7, '');
        expect(week.problems[0]).toMatchObject({ solvedLater: false, stalled: 2, lastAt: now });
        expect(week.visits.activeSeconds).toBe(45);
        const today = adminAnalytics([user], attempts, visits, 1, '');
        expect(today.visits.activeSeconds).toBe(0);
        expect(today.python).toMatchObject({ medianMs: null, p95Ms: null, count: 0 });
    } finally {
        clock.mockRestore();
    }
});

test('ранжирование 50 медленных запусков не обрезает общий счётчик и процентили', () => {
    const visits = new GuestSessions();
    const key = visitKey();
    for (let seq = 1; seq <= 100; seq++) visits.record({ ...key, events: [ready(seq, String(10_000 + seq), 'bricks')] });
    const data = adminAnalytics([], [], visits, 7, '');
    expect(data.python).toMatchObject({ count: 100, slowCount: 100, medianMs: 10_050.5, p95Ms: 10_095 });
    expect(data.slowStarts).toHaveLength(50);
    expect(data.slowStarts[0].ms).toBe(10_100);
    expect(data.slowStarts[49].ms).toBe(10_051);
});
