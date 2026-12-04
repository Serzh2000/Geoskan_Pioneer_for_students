import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { startServer, type StartedServer } from '../server.js';
import { AccountStore } from '../server/accounts.js';
import { developmentDemoDirectory } from '../server/local-demo-data.js';

const options = { host: '127.0.0.1', port: 0, serveStaticUi: false, packaged: false };
const servers: StartedServer[] = [];
const demoPassword = 'Pioneer-demo-2026';
const ordinaryPassword = 'test-only-password';
let directory: string;

test('новая локальная установка открывает учебный класс и учитывает существующую конфигурацию', async () => {
    expect(developmentDemoDirectory(directory, {})).toBe(join(directory, 'data', 'local-demo-dev'));
    for (const key of ['ACCOUNTS_FILE', 'TEACHER_LOGIN', 'TEACHER_PASSWORD', 'ATTEMPTS_FILE', 'METRICS_FILE', 'MESSAGES_FILE', 'MESSAGES_ATTACHMENTS_DIR']) {
        expect(developmentDemoDirectory(directory, { [key]: 'configured' })).toBeUndefined();
    }
    await mkdir(join(directory, 'data'));
    await writeFile(join(directory, 'data', 'accounts.json'), '{}');
    expect(developmentDemoDirectory(directory, {})).toBeUndefined();
});

const launch = async (overrides: Parameters<typeof startServer>[0] = {}) => {
    const server = await startServer({ ...options, ...overrides });
    servers.push(server);
    return server;
};
const cookies = (response: { headers: Record<string, unknown> }) =>
    (response.headers['set-cookie'] as string[]).map(cookie => cookie.split(';')[0]);

beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'pioneer-demo-server-'));
    jest.replaceProperty(process, 'env', {
        ...process.env,
        ACCOUNTS_FILE: join(directory, 'ordinary-accounts.json'),
        ATTEMPTS_FILE: join(directory, 'ordinary-attempts.jsonl'),
        METRICS_FILE: join(directory, 'ordinary-metrics.jsonl'),
        MESSAGES_FILE: join(directory, 'ordinary-messages.json'),
        MESSAGES_ATTACHMENTS_DIR: join(directory, 'ordinary-attachments'),
        TEACHER_LOGIN: 'ordinary.admin', TEACHER_PASSWORD: ordinaryPassword,
        LOCAL_BRIDGES_ENABLED: '0', TRUST_PROXY_HOPS: '0'
    });
});

afterEach(async () => {
    try {
        await Promise.all(servers.splice(0).map(server => server.close()));
    } finally {
        jest.restoreAllMocks();
        await rm(directory, { recursive: true, force: true });
    }
});

test('демо пишет в отдельное хранилище и отделяет обе cookie кабинетов', async () => {
    const localDemoDirectory = join(directory, 'demo');
    const { url: demoUrl } = await launch({ localDemoDirectory });
    const demo = request(demoUrl);
    await demo.get('/api/auth/me').expect(200, { user: null, localDemo: true });
    const login = await demo.post('/api/auth/login').send({ login: 'demo.teacher', password: demoPassword }).expect(200);
    const demoSession = cookies(login).find(cookie => cookie.startsWith('pioneer_demo_session='))!;
    expect(demoSession).toBeTruthy();
    const viewer = await demo.get('/api/auth/me').set('Cookie', demoSession).expect(200);
    expect(viewer.body).toMatchObject({ user: { login: 'demo.teacher', role: 'teacher' }, localDemo: true });
    const roster = await demo.get('/api/teacher/overview').set('Cookie', demoSession).expect(200);
    const pupil = roster.body.students[0];
    const preview = await demo.post(`/api/teacher/students/${pupil.id}/view`)
        .set('Origin', demoUrl).set('Cookie', demoSession).expect(200);
    const previewCookies = cookies(preview);
    expect(previewCookies).toEqual(expect.arrayContaining([
        expect.stringMatching(/^pioneer_demo_session=.+/),
        expect.stringMatching(/^pioneer_demo_teacher_session=.+/)
    ]));
    expect(previewCookies.some(cookie => /^pioneer_(session|teacher_session)=/.test(cookie))).toBe(false);

    await demo.post('/api/metrics').send({ sid: 'demo-test', events: [{ name: 'session_start' }] })
        .expect(200, { ok: true, accepted: 1 });
    await demo.post('/api/messages/threads').set('Cookie', demoSession).send({
        kind: 'staff', text: 'Демо-переписка', attachments: [{ name: 'lesson.txt', data: Buffer.from('demo').toString('base64') }]
    }).expect(201);
    expect(await readdir(directory)).toEqual(['demo']);
    expect(await readdir(localDemoDirectory)).toEqual(expect.arrayContaining([
        'accounts.json', 'attempts.jsonl', 'metrics.jsonl', 'messages.json', 'message-files'
    ]));
    expect(await readdir(join(localDemoDirectory, 'message-files'))).not.toHaveLength(0);

    const ordinaryStore = new AccountStore(process.env.ACCOUNTS_FILE!);
    const ordinaryPupil = await ordinaryStore.createUser('student', 'Ученик', 'ordinary.pupil', ordinaryPassword, { consented: true });
    const ordinary = request((await launch()).url);
    await ordinary.get('/api/auth/me').set('Cookie', previewCookies.join('; ')).expect(200, { user: null });
    await ordinary.post('/api/auth/login').send({ login: 'demo.teacher', password: demoPassword }).expect(401);
    const ordinaryLogin = await ordinary.post('/api/auth/login').send({ login: 'ordinary.admin', password: ordinaryPassword }).expect(200);
    const ordinarySession = cookies(ordinaryLogin).find(cookie => cookie.startsWith('pioneer_session='))!;
    expect(ordinarySession).toBeTruthy();
    const ordinaryPreview = await ordinary.post(`/api/teacher/students/${ordinaryPupil.id}/view`).set('Cookie', ordinarySession).expect(200);
    expect(cookies(ordinaryPreview)).toEqual(expect.arrayContaining([
        expect.stringMatching(/^pioneer_session=.+/), expect.stringMatching(/^pioneer_teacher_session=.+/)
    ]));
    await demo.get('/api/auth/me').set('Cookie', cookies(ordinaryPreview).join('; ')).expect(200, { user: null, localDemo: true });
}, 30_000);

test('отклоняет внешний адрес до создания демо-данных', async () => {
    const localDemoDirectory = join(directory, 'external-demo');
    await expect(launch({ host: '0.0.0.0', localDemoDirectory })).rejects.toThrow(/локального адреса/);
    await expect(stat(localDemoDirectory)).rejects.toMatchObject({ code: 'ENOENT' });
});

test('занятый порт отклоняет запуск до записи демо-данных', async () => {
    const ordinary = await launch();
    const localDemoDirectory = join(directory, 'blocked-demo');
    await expect(launch({ port: ordinary.port, localDemoDirectory })).rejects.toMatchObject({ code: 'EADDRINUSE' });
    await expect(stat(localDemoDirectory)).rejects.toMatchObject({ code: 'ENOENT' });
    await request(ordinary.url).get('/api/auth/me').expect(200, { user: null });
});
