import { mkdir, mkdtemp, readdir, readFile, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { jest } from '@jest/globals';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { AccountStore, registerAccountRoutes, type User } from '../server/accounts.js';

beforeEach(() => {
    const env = { ...process.env };
    delete env.MESSAGES_FILE;
    delete env.MESSAGES_ATTACHMENTS_DIR;
    jest.replaceProperty(process, 'env', env);
});
afterEach(() => { jest.restoreAllMocks(); });

async function setup(accounts = new AccountStore(null)) {
    const app = express();
    registerAccountRoutes(app, accounts);
    const admin = await accounts.createUser('admin', 'Администратор', 'admin', 'test-pass', { consented: true });
    const teacher = await accounts.createUser('teacher', 'Учитель', 'mentor', 'test-pass', { consented: true });
    const org = await accounts.createOrg('Школа', teacher);
    async function member(role: User['role'], name: string) {
        return accounts.createUser(role, name, name, 'test-pass', { orgId: org.id, consented: true });
    }
    const student = await member('student', 'student');
    const peer = await member('student', 'peer');
    const colleague = await member('teacher', 'colleague');
    const cookies = new Map<string, string>();
    for (const user of [admin, teacher, student, peer, colleague]) cookies.set(user.id, 'pioneer_session=' + await accounts.startSession(user));
    const cookie = (user: User) => cookies.get(user.id)!;
    const inbox = (user: User) => request(app).get('/api/messages').set('Cookie', cookie(user));
    const send = (user: User, body: object) => request(app).post('/api/messages/threads').set('Cookie', cookie(user)).send(body);
    const get = (user: User, id: string) => request(app).get('/api/messages/threads/' + id).set('Cookie', cookie(user));
    const post = (user: User, url: string, body: object = {}) => request(app).post('/api/messages/' + url).set('Cookie', cookie(user)).send(body);
    const del = (user: User, id: string) => request(app).delete('/api/messages/items/' + id).set('Cookie', cookie(user));
    return { app, accounts, org, admin, teacher, colleague, student, peer, cookie, send, get, inbox, post, del };
}

const program = { name: 'lesson.lua', program: 'lua', data: Buffer.from('print("lesson")').toString('base64') };

test('личный вопрос, доступ коллег, неизменный курсор при запоздавшем подтверждении чтения и одновременных ответах', async () => {
    const { student, peer, teacher, colleague, admin, send, get, post, inbox, app, cookie } = await setup();
    const initial = await send(student, { kind: 'student', text: 'Почему?' }).expect(201);
    const id = initial.body.threadId;
    await send(peer, { kind: 'student', studentId: student.id, text: 'вопрос' }).expect(403);
    await get(peer, id).expect(404);
    await get(admin, id).set('x-pioneer-org', student.orgId).expect(404);
    expect((await inbox(student)).body.students).toEqual([]);
    expect((await inbox(teacher)).body.students).toHaveLength(2);
    expect((await inbox(admin)).body.students).toEqual([]);
    expect((await inbox(colleague)).body.unread).toBe(1);
    const first = (await get(teacher, id)).body.messages[0];
    await Promise.all([send(teacher, { kind: 'student', studentId: student.id, text: 'Первый ответ' }).expect(201),
        post(colleague, 'threads/' + id + '/reply', { text: 'Второй ответ' }).expect(201)]);
    const detail = (await get(student, id)).body;
    expect(detail.messages).toHaveLength(3);
    expect(detail.thread.unread).toBe(2);
    expect((await inbox(teacher)).body.threads).toHaveLength(1);
    await post(student, 'threads/' + id + '/read', { messageId: detail.messages[1].id }).expect(200);
    await post(student, 'threads/' + id + '/read', { messageId: first.id }).expect(200);
    const count = await request(app).get('/api/messages/unread').set('Cookie', cookie(student)).expect(200);
    expect(count.body).toEqual({ unread: 1 });
    expect(count.headers['set-cookie']).toBeUndefined();
    await post(student, 'threads/' + id + '/read', { messageId: detail.messages[2].id }).expect(200);
    expect((await inbox(student)).body.unread).toBe(0);
});

test('поддержку видят автор и администратор; учительская видна только коллегам', async () => {
    const { teacher, colleague, admin, student, get, send, post, del } = await setup();
    const { threadId } = (await send(teacher, { kind: 'support', text: 'Помогите' }).expect(201)).body;
    await get(colleague, threadId).expect(404);
    await get(student, threadId).expect(404);
    await get(admin, threadId).expect(200);
    await post(admin, 'threads/' + threadId + '/reply', { text: 'Отвечаю' }).expect(201);
    await send(student, { kind: 'support', text: '?' }).expect(403);
    await send(admin, { kind: 'support', text: '?' }).expect(403);
    const staffId = (await send(colleague, { kind: 'staff', text: 'Урок' })).body.threadId;
    const details = (await get(teacher, staffId)).body;
    await get(admin, staffId).expect(404);
    await get(student, staffId).expect(404);
    await send(student, { kind: 'staff', text: '?' }).expect(403);
    await del(teacher, details.messages[0].id).expect(200);
    expect((await get(colleague, staffId)).body.messages[0]).toMatchObject({ deleted: true, text: '', attachments: [] });
});

test('охват объявлений задаётся подписчиками, организацией и актуальным классом', async () => {
    const { teacher, colleague, admin, student, peer, accounts, send, inbox, get, post, del } = await setup();
    const klass = await accounts.createClass(teacher.orgId, '7 класс');
    await accounts.moveToClass([student], klass.id);
    const announce = (actor: User, audience: string, extra = {}) => send(actor, { kind: 'announcement', title: 'Урок', text: 'Начинаем', audience, ...extra });
    const classId = (await announce(teacher, 'class', { classId: klass.id }).expect(201)).body.threadId;
    expect((await inbox(colleague)).body.classes).toEqual([{ id: klass.id, name: '7 класс' }]);
    const message = (await get(student, classId)).body.messages[0];
    await get(colleague, classId).expect(404);
    await del(student, message.id).expect(403);
    await get(peer, classId).expect(404);
    await get(admin, classId).expect(404);
    await announce(admin, 'class', { classId: klass.id }).expect(404);
    await accounts.moveToClass([student], null);
    await get(student, classId).expect(404);
    await post(teacher, 'threads/' + classId + '/reply', { text: 'Ответ' }).expect(403);
    await announce(teacher, 'all').expect(403);
    await announce(student, 'students').expect(403);
    const all = (await announce(admin, 'all').expect(201)).body.threadId;
    await get(peer, all).expect(200);
    const staff = (await announce(admin, 'teachers').expect(201)).body.threadId;
    await get(colleague, staff).expect(200);
    await get(student, staff).expect(404);
    const school = (await announce(teacher, 'students').expect(201)).body.threadId;
    await get(peer, school).expect(200);
    await get(admin, school).expect(404);
    await del(teacher, message.id).expect(200);
    await get(colleague, classId).expect(404);
});

test('вложения и жалоба доступны по правам конкретного сообщения; повторная жалоба не удваивается', async () => {
    const { teacher, student, admin, peer, send, get, app, cookie, post, inbox, del } = await setup();
    const id = (await send(student, { kind: 'student', text: 'Первое', attachments: [program] }).expect(201)).body.threadId;
    await post(student, 'threads/' + id + '/reply', { text: 'Второе', attachments: [program] }).expect(201);
    const [first, second] = (await get(teacher, id)).body.messages;
    const url = first.attachments[0].url;
    expect(first.attachments[0]).toMatchObject({ name: 'lesson.lua', size: 15, program: 'lua' });
    const file = await request(app).get(url).set('Cookie', cookie(teacher)).expect(200);
    expect(file.text).toBe('print("lesson")');
    expect(file.headers['content-disposition']).toMatch(/^attachment/);
    expect(file.headers['x-content-type-options']).toBe('nosniff');
    await request(app).get(url).set('Cookie', cookie(admin)).expect(404);
    await request(app).get(url).set('Cookie', cookie(peer)).expect(404);
    await post(student, 'items/' + first.id + '/report').expect(403);
    await post(teacher, 'items/' + first.id + '/report').expect(200);
    await post(teacher, 'items/' + first.id + '/report').expect(200);
    const reports = (await inbox(admin)).body.reports;
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ text: 'Первое', attachments: [first.attachments[0]] });
    expect((await inbox(teacher)).body.reports).toEqual([]);
    await get(admin, id).expect(404);
    await request(app).get(url).set('Cookie', cookie(admin)).expect(200);
    await request(app).get(second.attachments[0].url).set('Cookie', cookie(admin)).expect(404);
    await del(admin, second.id).expect(404);
    await post(teacher, 'reports/' + reports[0].id + '/resolve').expect(403);
    await post(admin, 'reports/' + reports[0].id + '/resolve').expect(200);
    await request(app).get(url).set('Cookie', cookie(admin)).expect(404);
    await post(teacher, 'items/' + first.id + '/report').expect(200);
    await del(admin, first.id).expect(200);
    await request(app).get(url).set('Cookie', cookie(student)).expect(404);
    expect((await inbox(admin)).body.reports).toEqual([]);
});

test('сеанс, согласие, блокировка и просмотр кабинета защищают чтение, отправку и отметки', async () => {
    const { app, accounts, org, teacher, student, admin, peer, cookie, send, get, post, inbox } = await setup();
    const id = (await send(student, { kind: 'student', attachments: [program] }).expect(201)).body.threadId;
    const [item] = (await get(student, id)).body.messages;
    await request(app).get('/api/messages').expect(401);
    await request(app).get('/api/messages').set('x-pioneer-user', peer.id).set('Cookie', cookie(student)).expect(401);
    for (const [target, viewer] of [[student, teacher], [teacher, admin]]) {
        const session = 'pioneer_session=' + await accounts.startViewSession(target, viewer);
        for (const url of ['/api/messages', '/api/messages/unread', '/api/messages/threads/' + id, item.attachments[0].url]) {
            await request(app).get(url).set('Cookie', session).expect(403);
        }
        await request(app).post('/api/messages/threads/' + id + '/read').set('Cookie', session).send({ messageId: item.id }).expect(403);
        await request(app).post('/api/messages/threads').set('Cookie', session).send({ kind: 'staff', text: 'Урок' }).expect(403);
    }
    expect((await inbox(teacher)).body.unread).toBe(1);
    await accounts.setOrgBlocked(org, true);
    await inbox(student).expect(403);
    await get(teacher, id).expect(403);
    await accounts.setOrgBlocked(org, false);
    delete student.consent;
    await inbox(student).expect(403);
    await accounts.acceptConsent(student);
    await inbox(student).expect(200);
    await accounts.moveStudentToOrg(student, admin.orgId);
    await get(student, id).expect(404);
    await get(admin, id).expect(404);
    expect((await get(teacher, id)).body.thread.canReply).toBe(false);
    await post(teacher, 'threads/' + id + '/reply', { text: 'Вопрос' }).expect(403);
});

test('валидация, отказ при превышении частоты, атомарный отказ при неверном вложении', async () => {
    const { student, teacher, send, inbox, get } = await setup();
    await send(student, { kind: 'student', text: ' ' }).expect(400);
    await send(student, { kind: 'student', text: 'a'.repeat(2001) }).expect(400);
    await send(student, { kind: 'student', text: 'Программа', attachments: [program, { name: 'bad.exe', data: 'YQ==' }] }).expect(400);
    expect((await inbox(teacher)).body.threads).toEqual([]);
    const id = (await send(student, { kind: 'student', text: 'a'.repeat(2000) }).expect(201)).body.threadId;
    const responses = await Promise.all(Array.from({ length: 30 }, () => send(student, { kind: 'student', text: 'Вопрос' })));
    expect(responses.some(res => res.status === 429)).toBe(true);
    expect(responses.every(res => res.status === 429 || res.status === 201)).toBe(true);
    expect((await get(teacher, id)).body.messages).toHaveLength(1 + responses.filter(res => res.status === 201).length);
    await send(teacher, { kind: 'student', studentId: student.id, text: 'Ответ' }).expect(201);
});

test('переписка переживает перезапуск; удаление аккаунта и организации очищает текст, файл, жалобу и личный диалог', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'pioneer-msg-'));
    let accounts: AccountStore | undefined;
    let next: AccountStore | undefined;
    try {
        const file = path.join(dir, 'accounts.json');
        accounts = new AccountStore(file);
        const { teacher, student, peer, colleague, admin, org, send, post, get, cookie } = await setup(accounts);
        const id = (await send(student, { kind: 'student', attachments: [program], text: 'Только в сообщениях' })).body.threadId;
        const announcement = (await send(teacher, { kind: 'announcement', audience: 'students', title: 'Личный заголовок',
            attachments: [program], text: 'Объявление учителя' }).expect(201)).body.threadId;
        const note = (await get(peer, announcement)).body.messages[0];
        await post(peer, 'items/' + note.id + '/report').expect(200);
        const staff = (await send(colleague, { kind: 'staff', text: 'Останется' })).body.threadId;
        await post(teacher, 'threads/' + staff + '/reply', { text: 'Удалить с автором', attachments: [program] }).expect(201);
        const item = (await get(teacher, id)).body.messages[0];
        await post(teacher, 'threads/' + id + '/read', { messageId: item.id }).expect(200);
        await post(teacher, 'items/' + item.id + '/report').expect(200);
        expect(await readFile(file, 'utf8')).not.toContain('Только в сообщениях');
        await accounts.flushPending();
        next = new AccountStore(file);
        const app = express();
        registerAccountRoutes(app, next);
        const inbox = (user: User) => request(app).get('/api/messages').set('Cookie', cookie(user));
        const diskFiles = () => readdir(path.join(dir, 'message-files'));
        expect((await inbox(teacher)).body.threads.find((t: { id: string }) => t.id === id).unread).toBe(0);
        expect((await inbox(admin)).body.reports).toHaveLength(2);
        expect(await diskFiles()).toHaveLength(3);
        await request(app).get(item.attachments[0].url).set('Cookie', cookie(student)).expect(200);
        await next.deleteUser(next.findById(teacher.id)!);
        expect((await inbox(admin)).body.reports).toHaveLength(0);
        expect(await diskFiles()).toHaveLength(1);
        const cleaned = await readFile(path.join(dir, 'messages.json'), 'utf8');
        expect(cleaned).not.toContain('Удалить с автором');
        expect(cleaned).not.toContain('Личный заголовок');
        await request(app).get(note.attachments[0].url).set('Cookie', cookie(peer)).expect(404);
        await next.deleteOrg(next.findOrg(org.id)!);
        expect(await diskFiles()).toEqual([]);
        expect((await inbox(peer)).body.threads).toEqual([]);
        expect(await readFile(path.join(dir, 'messages.json'), 'utf8')).not.toContain('Только в сообщениях');
    } finally {
        await accounts?.flushPending();
        await next?.flushPending();
        await rm(dir, { recursive: true, force: true });
    }
});

test('ошибка записи метаданных откатывает вложение и допускает повторную отправку', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'pioneer-msg-retry-'));
    try {
        const accounts = new AccountStore(path.join(dir, 'accounts.json'));
        const student = await accounts.createUser('student', 'Ученик', 'test', 'test-pass', { consented: true });
        const messages = accounts.messaging;
        const target = path.join(dir, 'messages.json');
        await mkdir(target);
        const send = () => messages.send(student, { kind: 'student', attachments: [program] });
        await expect(send()).rejects.toThrow();
        expect(await readdir(path.join(dir, 'message-files'))).toEqual([]);
        expect(messages.inbox(student).threads).toEqual([]);
        await rmdir(target);
        const { threadId } = await send();
        expect(messages.detail(threadId, student).messages).toHaveLength(1);
        expect(await readdir(path.join(dir, 'message-files'))).toHaveLength(1);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test('удаление организации и одновременная регистрация не оставляют пользователя без организации', async () => {
    const { accounts, org, student, admin } = await setup();
    const removing = accounts.deleteOrg(org);
    const registration = accounts.createUser('teacher', 'Новый', 'new', 'test-pass', { orgId: org.id });
    await expect(registration).rejects.toMatchObject({ status: 409 });
    await removing;
    expect(accounts.findById(student.id)?.orgId).toBe(admin.orgId);
    expect(accounts.findByLogin('new')).toBeUndefined();
});
