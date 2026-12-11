import { jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AccountStore, registerAccountRoutes } from '../server/accounts.js';
import { GuestSessions, GUEST_RETENTION_DAYS } from '../server/guest-sessions.js';

const guest = '/api/guest-sessions';
const authenticated = '/api/user-sessions';
const report = '/api/admin/user-sessions';
const guestReport = '/api/admin/guest-sessions';
const login = '/api/auth/login';
const password = 'test-visit-password';
const consent = { consentPd: true, acceptTerms: true };
const credentials = { login: 'pupil', password };
const registration = { ...credentials, ...consent, loginRepeat: 'pupil', fullName: 'Ученик', passwordRepeat: password };
const createVisit = () => ({ sid: randomUUID(), proof: randomUUID(), sourceHost: 'lessons.example', entryPath: '/uroki/lua/' });
const page = { seq: 1, name: 'page_open', detail: 'course', track: 'lua' };
const run = { seq: 2, name: 'program_run', track: 'lua' };
const userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36';
const viewport = { width: 1366, height: 768 };

function service(directory: string | null = null) {
    const app = express();
    const store = new AccountStore(null);
    const sessions = new GuestSessions(directory, ip => ip === '192.0.2.50' ? 'Тестовый регион' : null);
    app.set('trust proxy', 'loopback');
    app.use(express.json());
    registerAccountRoutes(app, store, undefined, undefined, undefined, undefined, sessions);
    return { app, store, sessions };
}

test('регистрация переносит весь визит без дубликатов, секретов и второй записи, удаление аккаунта стирает файл', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pioneer-visits-'));
    try {
        const { app, store, sessions } = service(dir);
        await store.createUser('admin', 'Администратор', 'admin', password, { consented: true });
        const admin = request.agent(app);
        await admin.post(login).send({ login: 'admin', password }).expect(200);
        const visit = createVisit();
        const file = path.join(dir, visit.sid + '.json');
        const pupil = request.agent(app);
        const guestRun = { ...run, code: 'print("guest fixture")' };
        await pupil.post(guest).set('User-Agent', userAgent).set('Accept-Language', 'ru-RU,ru;q=0.9')
            .set('X-Forwarded-For', '192.0.2.50').send({ ...visit, viewport, events: [page, guestRun] }).expect(200);
        const startedAt = sessions.get(visit.sid)!.startedAt;
        const { proofHash } = JSON.parse(fs.readFileSync(file, 'utf8'));
        expect(proofHash).toMatch(/^[a-f0-9]{64}$/);
        expect((await admin.get(guestReport).expect(200)).text).not.toContain(proofHash);
        expect((await admin.get(guestReport + '/' + visit.sid).expect(200)).text).not.toContain(proofHash);
        const registered = await pupil.post('/api/auth/register').set('User-Agent', userAgent)
            .send({ ...registration, visit, viewport }).expect(201);
        expect(registered.body.visitLinked).toBe(true);
        const { id } = registered.body.user;
        const entry = store.accessHistory.forUser(id)[0];
        expect(entry.device?.browser).toContain('Chrome');
        expect(entry.device?.os).toContain('Windows');
        expect(entry.device?.viewport).toContain('1366');
        await admin.get(guestReport + '/' + visit.sid).expect(404);
        expect((await admin.get(guestReport).expect(200)).body.sessions).toEqual([]);
        const post = () => pupil.post(authenticated).set('X-Pioneer-User', id).send({
            ...visit, sourceHost: 'replacement.example', entryPath: '/', authKind: 'login', userId: 'victim',
            events: [page, run, { seq: 3, name: 'error', detail: 'script', code: 'private' },
                { seq: 4, name: 'example_open', detail: 'private' }, { seq: 5, name: 'program_stop' },
                { seq: 6, name: 'login' }, { seq: 7, name: 'example_open', detail: '@tutorial/gnss.lua' },
                { seq: 8, name: 'program_ready', detail: 'private' }, { seq: 9, name: 'program_ready', detail: '1800000' },
                { ...run, seq: 10, code: 'print("private named fixture")' }]
        });
        expect((await post().expect(200)).body.accepted).toBe(5);
        expect((await post().expect(200)).body.accepted).toBe(0);
        await admin.patch('/api/teacher/students/' + id).send({ login: 'renamed' }).expect(200);
        const list = await admin.get(report).expect(200).expect('Cache-Control', 'no-store');
        expect(list.body.sessions).toHaveLength(1);
        expect(list.body.sessions[0].events).toBeUndefined();
        const detail = await admin.get(report + '/' + visit.sid).expect(200).expect('Cache-Control', 'no-store');
        expect(detail.body.session).toMatchObject({
            id: visit.sid, user: { id, fullName: 'Ученик', login: 'renamed', role: 'student' },
            startedAt, authAt: entry.at, authKind: 'register', ip: '192.0.2.50', region: 'Тестовый регион',
            entryPath: visit.entryPath, sourceHost: visit.sourceHost, eventCount: 7, errorCount: 1,
            device: { language: expect.stringMatching(/^ru/i) },
            events: [page, guestRun, { name: 'error', detail: 'script' }, { name: 'example_open' }, { name: 'program_stop' },
                { name: 'example_open', detail: '@tutorial/gnss.lua' }, { ...run, seq: 10 }]
        });
        for (const secret of [visit.proof, proofHash, userAgent, 'private', 'victim']) {
            expect(list.text + detail.text + registered.text).not.toContain(secret);
        }
        expect(fs.readdirSync(dir)).toEqual([visit.sid + '.json']);
        expect(fs.readFileSync(file, 'utf8')).not.toContain(visit.proof);
        const restored = new GuestSessions(dir);
        expect(restored.get(visit.sid)).toBeUndefined();
        expect(restored.get(visit.sid, 'user')?.events).toEqual(detail.body.session.events);
        await pupil.post('/api/auth/delete-account').send({ confirm: 'renamed', password }).expect(200);
        await admin.get(report + '/' + visit.sid).expect(404);
        expect(fs.readdirSync(dir)).toEqual([]);
        expect(store.accessHistory.forUser(id)).toEqual([]);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('смена аккаунта, один IP, чужой секрет и устаревшая вкладка не дают доступа к истории', async () => {
    const { app, store, sessions } = service();
    const pupil = await store.createUser('student', 'Ученик', 'pupil', password, { consented: true });
    const teacher = await store.createUser('teacher', 'Учитель', 'staff', password, { consented: true });
    const visit = createVisit();
    const browser = request.agent(app);
    const batch = { ...visit, events: [page] };
    await browser.post(guest).send(batch).expect(200);
    await browser.post(guest).send({ ...batch, proof: visit.sid }).expect(400);
    await browser.post(guest).send({ ...batch, proof: randomUUID() }).expect(409);
    await browser.post(guest).send({ ...batch, proof: undefined }).expect(409);
    await browser.post(authenticated).set('X-Pioneer-User', pupil.id).send(batch).expect(401);
    await browser.get(report).expect(401);
    await browser.get(report + '/' + visit.sid).expect(401);
    await browser.post(login).send({ ...credentials, password: 'wrong', visit }).expect(401);
    expect((await browser.post(login).send({ ...credentials, visit: { ...visit, proof: randomUUID() } }).expect(200)).body.visitLinked).toBe(false);
    // Even with the right proof, a user batch is not a login.
    await browser.post(authenticated).set('X-Pioneer-User', pupil.id).send(batch).expect(409);
    expect(sessions.get(visit.sid)?.eventCount).toBe(1);
    expect((await browser.post(login).send({ ...credentials, visit }).expect(200)).body.visitLinked).toBe(true);
    await browser.get(report).expect(403);
    await browser.get(report + '/' + visit.sid).expect(403);
    await browser.post(authenticated).send(batch).expect(401);
    await browser.post(authenticated).set('X-Pioneer-User', pupil.id).send({ ...batch, proof: undefined }).expect(400);
    await browser.post(authenticated).set('X-Pioneer-User', pupil.id).send({ ...batch, proof: randomUUID() }).expect(409);
    await browser.post('/api/auth/logout').expect(200);
    await browser.post(guest).send(batch).expect(409);
    expect((await browser.post(login).send({ login: 'staff', password, visit }).expect(200)).body.visitLinked).toBe(false);
    await browser.get(report).expect(403);
    await browser.get(report + '/' + visit.sid).expect(403);
    await browser.post(authenticated).set('X-Pioneer-User', pupil.id).send(batch).expect(401);
    await browser.post(authenticated).set('X-Pioneer-User', teacher.id).send(batch).expect(409);
    const staleLogout = await browser.post('/api/auth/logout').set('X-Pioneer-User', pupil.id).expect(409);
    expect(staleLogout.headers['set-cookie']).toBeUndefined();
    const fresh = createVisit();
    await browser.post(authenticated).set('X-Pioneer-User', teacher.id).send({ ...fresh, events: [run] }).expect(200);
    expect(sessions.get(fresh.sid, 'user')).toMatchObject({ userId: teacher.id, events: [run] });
    expect(sessions.get(fresh.sid, 'user')?.authAt).toBeUndefined();
    expect(sessions.get(visit.sid, 'user')).toMatchObject({ userId: pupil.id, eventCount: 1 });
});

test('пока нет согласия, нельзя писать события в аккаунт и связывать визиты; подтверждение работает только в исходной сессии', async () => {
    const { app, store, sessions } = service();
    const pupil = await store.createUser('student', 'Ученик', 'pupil', password);
    const visit = createVisit();
    const browser = request.agent(app);
    await browser.post(guest).send({ ...visit, events: [page] }).expect(200);
    const result = await browser.post(login).send({ ...credentials, visit }).expect(200);
    expect(result.body).toMatchObject({ visitLinked: false, user: { needsConsent: true } });
    expect(store.accessHistory.forUser(pupil.id)[0].device).toBeUndefined();
    const at = store.accessHistory.forUser(pupil.id)[0].at;
    await browser.post(authenticated).set('X-Pioneer-User', pupil.id).send({ ...visit, events: [run] }).expect(403);
    await browser.post('/api/auth/consent').send({ visit, consentPd: true }).expect(400);
    expect(sessions.list('user')).toEqual([]);
    const other = request.agent(app);
    await other.post(login).send(credentials).expect(200);
    expect((await other.post('/api/auth/consent').send({ ...consent, visit }).expect(200)).body.visitLinked).toBe(false);
    expect(sessions.get(visit.sid)?.events).toMatchObject([page]);
    expect((await browser.post('/api/auth/consent').send({ ...consent, visit }).expect(200)).body.visitLinked).toBe(true);
    expect(sessions.get(visit.sid, 'user')).toMatchObject({ authAt: at, authKind: 'login', userId: pupil.id });
    expect((await browser.post('/api/auth/consent').send({ ...consent, visit: createVisit() }).expect(200)).body.visitLinked).toBe(false);
    expect(sessions.list('user')).toHaveLength(1);
});

test('регистрация учителя до первого пакета, режим просмотра и удаление организации', async () => {
    const { app, store, sessions } = service();
    const owner = await store.createTeacherWithOrg('Владелец', 'owner', password, 'Школа', true);
    const invite = await store.createInvite(owner.org, 'teacher', owner.user);
    const teacher = request.agent(app);
    const visit = createVisit();
    const newTeacher = await teacher.post('/api/auth/register-teacher').send({ ...registration, visit, invite: invite.token,
        login: 'colleague', loginRepeat: 'colleague', fullName: 'Демо Учитель', confirmConsents: true }).expect(201);
    expect(newTeacher.body.visitLinked).toBe(true);
    const id = newTeacher.body.user.id;
    await request(app).post(guest).send({ ...visit, events: [page] }).expect(409);
    await teacher.post(authenticated).set('X-Pioneer-User', id).send({ ...visit, events: [page, run] }).expect(200);
    expect(sessions.get(visit.sid, 'user')).toMatchObject({
        entryPath: visit.entryPath, sourceHost: visit.sourceHost, userId: id, events: [page, run], authKind: 'register'
    });
    await store.createUser('admin', 'Администратор', 'admin', password, { consented: true });
    const admin = request.agent(app);
    await admin.post(login).send({ login: 'admin', password }).expect(200);
    await admin.post('/api/admin/teachers/' + id + '/view').expect(200);
    await admin.get(report).expect(403);
    await admin.get(report + '/' + visit.sid).expect(403);
    await admin.post(authenticated).set('X-Pioneer-User', id).send({ ...visit, events: [] }).expect(403);
    const pupil = await store.createUser('student', 'Ученик', 'pupil', password, { consented: true, orgId: owner.org.id });
    const pupilVisit = createVisit();
    await request(app).post(login).send({ ...credentials, visit: pupilVisit }).expect(200);
    await store.deleteOrg(owner.org);
    expect(sessions.get(visit.sid, 'user')).toBeUndefined();
    expect(sessions.get(pupilVisit.sid, 'user')?.userId).toBe(pupil.id);
});

test('старые гостевые визиты без секрета и отключённая браузером диагностика остаются отдельно от аккаунта', async () => {
    const { app, store, sessions } = service();
    const pupil = await store.createUser('student', 'Ученик', 'pupil', password, { consented: true });
    const visit = createVisit();
    await request(app).post(guest).send({ sid: visit.sid, events: [page] }).expect(200);
    await request(app).post(guest).send({ ...visit, events: [run] }).expect(409);
    const browser = request.agent(app);
    expect((await browser.post(login).send({ ...credentials, visit }).expect(200)).body.visitLinked).toBe(false);
    const fresh = createVisit();
    const batch = { ...fresh, events: [run] };
    for (const [header, value] of [['DNT', '1'], ['Sec-GPC', '1'], ['Sec-Fetch-Site', 'cross-site']]) {
        await request(app).post(guest).set(header, value).send(batch).expect(403);
        await browser.post(authenticated).set(header, value).set('X-Pioneer-User', pupil.id).send(batch).expect(403);
        expect((await browser.post(login).set(header, value).send({ ...credentials, visit: fresh }).expect(200)).body.visitLinked).toBe(false);
        expect(store.accessHistory.forUser(pupil.id)[0].device).toBeUndefined();
    }
    expect(sessions.list('user')).toEqual([]);
    expect(sessions.get(visit.sid)?.events).toMatchObject([page]);
    expect(sessions.get(fresh.sid)).toBeUndefined();
});

test('последняя активность ограничивает перенос 30 минутами, срок хранения отсчитывается с начала гостевого визита', () => {
    const start = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(start);
    try {
        const sessions = new GuestSessions();
        const fresh = createVisit();
        const stale = createVisit();
        sessions.record({ ...fresh, events: [page] });
        sessions.record({ ...stale, events: [page] });
        clock.mockReturnValue(start + 10_000);
        sessions.record({ ...fresh, activeSeconds: 7, events: [run] });
        clock.mockReturnValue(start + 30 * 60_000 + 10_000);
        expect(sessions.link(fresh, 'id', 'login', Date.now())).toBe(true);
        expect(sessions.get(fresh.sid, 'user')).toMatchObject({ activeSeconds: 7, startedAt: start });
        expect(sessions.link(stale, 'id', 'login', Date.now())).toBe(false);
        expect(sessions.record({ ...stale, events: [run] })).toBeNull();
        expect(sessions.link(createVisit(), 'id', 'login', start)).toBe(false);
        clock.mockReturnValue(Date.now() + 30 * 60_000 + 1);
        expect(sessions.record({ ...fresh, events: [] }, undefined, undefined, 'id')).toBeNull();
        clock.mockReturnValue(start + GUEST_RETENTION_DAYS * 86_400_000);
        expect(sessions.list('user')).toEqual([]);
        expect(sessions.list()).toEqual([]);
    } finally {
        clock.mockRestore();
    }
});

test('сбой записи при переносе сохраняет вход и исходный журнал, частичный файл удаляется', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pioneer-visit-failure-'));
    const { app, store, sessions } = service(dir);
    const browser = request.agent(app);
    const visit = createVisit();
    await store.createUser('student', 'Ученик', 'pupil', password, { consented: true });
    await browser.post(guest).send({ ...visit, events: [page] }).expect(200);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const rename = jest.spyOn(fs, 'renameSync').mockImplementationOnce(() => { throw new Error('Disk failure'); });
    try {
        expect((await browser.post(login).send({ ...credentials, visit }).expect(200)).body.visitLinked).toBe(false);
        expect((await browser.get('/api/auth/me').expect(200)).body.user.login).toBe('pupil');
        expect(sessions.get(visit.sid)?.events).toMatchObject([page]);
        expect(sessions.list('user')).toEqual([]);
        expect(fs.readdirSync(dir)).toEqual([visit.sid + '.json']);
        expect((await browser.post(login).send({ ...credentials, visit }).expect(200)).body.visitLinked).toBe(true);
    } finally {
        rename.mockRestore();
        warn.mockRestore();
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
