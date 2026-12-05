import { jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AccountStore, registerAccountRoutes } from '../server/accounts.js';
import { AccessHistory, ACCESS_RETENTION_MS } from '../server/access-history.js';

function service() {
    const store = new AccountStore(null);
    const app = express();
    app.use(express.json());
    registerAccountRoutes(app, store);
    return { app, store };
}
const endpoint = '/api/admin/access-history';
const password = 'history-test-password';

test('администратор видит реальные успешные входы по текущему логину; у старого или переиспользованного логина своя история', async () => {
    const { app, store } = service();
    await store.createUser('admin', 'Администратор', 'admin', password, { consented: true });
    const teacher = await store.createUser('teacher', 'Учитель', 'teacher', password, { consented: true });
    const admin = request.agent(app);
    await admin.post('/api/auth/login').send({ login: 'admin', password }).expect(200);
    const fetchHistory = (login: string) => admin.get(endpoint).query({ login });
    expect((await fetchHistory('teacher').expect(200)).body.entries).toEqual([]);
    await fetchHistory('нет').expect(404);
    await fetchHistory('').expect(400);
    await request(app).get(endpoint).query({ login: 'admin' }).expect(401);
    const staff = request.agent(app);
    await staff.post('/api/auth/login').send({ login: 'teacher', password }).expect(200);
    await staff.get(endpoint).query({ login: 'teacher' }).expect(403);
    const student = request.agent(app);
    const payload = { fullName: 'Ученик', login: 'pupil', loginRepeat: 'pupil', password, passwordRepeat: password,
        consentPd: true, acceptTerms: true, sourceHost: 'EXAMPLE.EDU:443', sid: 'private', ip: '192.0.2.99' };
    const result = await student.post('/api/auth/register').set('X-Forwarded-For', '192.0.2.99').send(payload).expect(201);
    const id = result.body.user.id;
    await student.get(endpoint).query({ login: 'pupil' }).expect(403);
    await request(app).post('/api/auth/login').send({ login: 'pupil', password: 'wrong' }).expect(401);
    await student.post('/api/auth/login').set('X-Geo-Region', 'secret').set('X-Forwarded-For', '192.0.2.99')
        .send({ login: 'pupil', password, sourceHost: 'https://example.org/account?token=private' }).expect(200);
    const history = await fetchHistory('PUPIL').expect(200).expect('Cache-Control', 'no-store');
    expect(history.body.fullName).toBe('Ученик');
    expect(history.body.entries).toEqual([
        { at: expect.any(Number), kind: 'login', ip: '127.0.0.1', region: null, sourceHost: null, device: expect.any(Object) },
        { at: expect.any(Number), kind: 'register', ip: '127.0.0.1', region: null, sourceHost: 'example.edu', device: expect.any(Object) }
    ]);
    await admin.patch('/api/teacher/students/' + id).send({ login: 'renamed' }).expect(200);
    await fetchHistory('pupil').expect(404);
    expect((await fetchHistory('renamed').expect(200)).body).toEqual(history.body);
    await store.createUser('student', 'Другой ученик', 'pupil', password, { consented: true });
    expect((await fetchHistory('pupil').expect(200)).body.entries).toEqual([]);
    await admin.delete('/api/teacher/students/' + id).expect(200);
    expect(store.accessHistory.forUser(id)).toEqual([]);
    await admin.post('/api/admin/teachers/' + teacher.id + '/view').expect(200);
    await fetchHistory('pupil').expect(403);
}, 60_000);

test('проверенный адрес и локальный регион сохраняются после рестарта и исчезают через семь дней', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pioneer-access-'));
    const file = path.join(dir, 'access-history.json');
    const clock = jest.spyOn(Date, 'now').mockReturnValue(900_000);
    try {
        const lookup = jest.fn(() => 'Учебный регион');
        new AccessHistory(file, lookup).add('id', 'login', '::ffff:192.0.2.10', 'example.edu');
        expect(lookup).toHaveBeenCalledWith('192.0.2.10');
        expect(new AccessHistory(file).forUser('id')).toEqual([{ at: 900_000, ip: '192.0.2.10',
            region: 'Учебный регион', sourceHost: 'example.edu', kind: 'login' }]);
        clock.mockReturnValue(900_000 + ACCESS_RETENTION_MS);
        expect(new AccessHistory(file).forUser('id')).toEqual([]);
        expect(fs.existsSync(file)).toBe(false);
    } finally {
        clock.mockRestore();
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('непосредственному доверенному прокси разрешено сообщить клиентский адрес; лишние адреса и поля отброшены', async () => {
    const { app, store } = service();
    app.set('trust proxy', 'loopback');
    const pupil = await store.createUser('student', 'Ученик', 'pupil', password, { consented: true });
    await request(app).post('/api/auth/login').set('X-Forwarded-For', '192.0.2.1, 203.0.113.20')
        .send({ login: 'pupil', password, sourceHost: 'class.example', ip: '192.0.2.9', region: 'fake' }).expect(200);
    const [record] = store.accessHistory.forUser(pupil.id);
    expect(record.ip).toBe('203.0.113.20');
    expect(record.region).not.toBe('fake');
    expect(record.sourceHost).toBe('class.example');
});

test('сохраняются последние 5000 записей общего журнала', () => {
    const history = new AccessHistory(null, () => null);
    history.add('old', 'register', undefined, undefined);
    for (let n = 0; n < 5000; n++) history.add('recent', 'login', undefined, undefined);
    expect(history.forUser('old')).toEqual([]);
    expect(history.forUser('recent')).toHaveLength(5000);
});

test('повреждённый журнал не мешает запуску и сохранению следующего входа', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pioneer-access-'));
    const file = path.join(dir, 'access-history.json');
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
        fs.writeFileSync(file, '{');
        const history = new AccessHistory(file);
        expect(history.forUser('pupil')).toEqual([]);
        history.add('pupil', 'login', '127.0.0.1', null);
        expect(new AccessHistory(file).forUser('pupil')).toHaveLength(1);
        expect(warn).toHaveBeenCalled();
    } finally {
        warn.mockRestore();
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
