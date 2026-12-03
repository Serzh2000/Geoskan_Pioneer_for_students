import { jest } from '@jest/globals';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { startServer, type StartedServer } from '../server.js';
import { AccountStore } from '../server/accounts.js';

test('основной HTTP-сервер принимает три файла по 5 МиБ и возвращает понятный отказ от чрезмерного запроса', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'pioneer-msg-http-'));
    let server: StartedServer | undefined;
    try {
        const file = path.join(dir, 'accounts.json');
        jest.replaceProperty(process, 'env', { ...process.env, ACCOUNTS_FILE: file, MESSAGES_FILE: path.join(dir, 'messages.json'),
            MESSAGES_ATTACHMENTS_DIR: path.join(dir, 'attachments'), LOCAL_BRIDGES_ENABLED: '0', TEACHER_LOGIN: 'admin', TEACHER_PASSWORD: 'test-password' });
        const accounts = new AccountStore(file);
        const admin = await accounts.createUser('admin', 'Учитель', 'admin', 'test-password', { consented: true });
        const cookie = 'pioneer_session=' + await accounts.startSession(admin);
        server = await startServer({ port: 0, host: '127.0.0.1', serveStaticUi: false, packaged: false });
        const client = request(server.url);
        const route = '/api/messages/threads';
        const data = Buffer.alloc(5 * 1024 * 1024, 'a').toString('base64');
        const attachments = ['one.txt', 'two.txt', 'three.txt'].map(name => ({ name, data }));
        await client.post(route).type('json').send('{').expect(401);
        await client.post(route).set('Cookie', cookie).type('json').send('{').expect(400);
        const sent = await client.post(route).set('Cookie', cookie).send({ kind: 'staff', attachments }).expect(201);
        const detail = await client.get(route + '/' + sent.body.threadId).set('Cookie', cookie);
        expect(detail.body.messages[0].attachments.map((item: { size: number }) => item.size)).toEqual(Array(3).fill(5 * 1024 * 1024));
        const tooLarge = await client.post(route).set('Cookie', cookie).send({ kind: 'staff', attachments: [...attachments, attachments[0]] }).expect(413);
        expect(tooLarge.body.error).toBeTruthy();
    } finally {
        await server?.close();
        jest.restoreAllMocks();
        await rm(dir, { recursive: true, force: true });
    }
}, 60_000);
