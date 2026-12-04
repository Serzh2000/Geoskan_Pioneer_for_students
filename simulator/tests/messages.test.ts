import { mkdir, mkdtemp, readdir, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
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
    async function signIn(user: User) { cookies.set(user.id, 'pioneer_session=' + await accounts.startSession(user)); }
    for (const user of [admin, teacher, student, peer, colleague]) await signIn(user);
    const cookie = (user: User) => cookies.get(user.id)!;
    const inbox = (user: User) => request(app).get('/api/messages').set('Cookie', cookie(user));
    const send = (user: User, body: object) => request(app).post('/api/messages/threads').set('Cookie', cookie(user)).send(body);
    const get = (user: User, id: string) => request(app).get('/api/messages/threads/' + id).set('Cookie', cookie(user));
    const post = (user: User, url: string, body: object = {}) => request(app).post('/api/messages/' + url).set('Cookie', cookie(user)).send(body);
    const del = (user: User, id: string) => request(app).delete('/api/messages/items/' + id).set('Cookie', cookie(user));
    return { app, accounts, org, admin, teacher, colleague, student, peer, cookie, signIn, send, get, inbox, post, del };
}

const program = { name: 'lesson.lua', program: 'lua', data: Buffer.from('print("lesson")').toString('base64') };

test('личное обращение из другой организации приходит только владельцу teacher, ответ доходит до отправителя', async () => {
    const { app, accounts, admin, teacher, student, peer, signIn, cookie, send, get, inbox, post } = await setup();
    const displayName = 'Корягин Сергей Андреевич';
    const recipient = await accounts.createUser('admin', 'Администратор платформы', 'teacher', 'test-pass', { consented: true });
    await signIn(recipient);
    expect(recipient.orgId).not.toBe(student.orgId);
    expect((await inbox(student)).body.administrator).toEqual({ name: displayName, threadId: null });
    expect((await inbox(recipient)).body.administrator).toBeNull();
    await send(recipient, { kind: 'administrator', text: 'Самому себе' }).expect(403);

    const create = () => send(student, { kind: 'administrator', text: 'Вопрос автору', attachments: [program] }).expect(201);
    const [first, duplicate] = await Promise.all([create(), create()]);
    const id = first.body.threadId;
    expect(duplicate.body.threadId).toBe(id);
    const outbox = (await inbox(student)).body;
    expect(outbox.administrator).toEqual({ name: displayName, threadId: id });
    expect(outbox.threads).toEqual([expect.objectContaining({ id, title: displayName, unread: 0, peerIsAdministrator: true })]);
    const received = (await get(recipient, id).expect(200)).body;
    expect(received.thread).toMatchObject({ id, title: student.fullName, unread: 2, peerIsAdministrator: false });
    expect(received.messages).toHaveLength(2);
    const item = received.messages[0];
    expect(item).toMatchObject({ authorName: student.fullName, authorIsAdministrator: false, text: 'Вопрос автору' });
    const attachment = item.attachments[0].url;
    await request(app).get(attachment).set('Cookie', cookie(recipient)).expect(200);
    for (const outsider of [teacher, admin, peer]) {
        expect((await inbox(outsider)).body.threads).toEqual([]);
        await get(outsider, id).expect(404);
        await post(outsider, 'threads/' + id + '/reply', { text: 'Чужой ответ' }).expect(404);
        await post(outsider, 'threads/' + id + '/read', { messageId: item.id }).expect(404);
        await request(app).get(attachment).set('Cookie', cookie(outsider)).expect(404);
    }
    await post(recipient, 'threads/' + id + '/read', { messageId: received.messages[1].id }).expect(200);
    await post(recipient, 'threads/' + id + '/reply', { text: 'Ответ автора' }).expect(201);
    const answered = (await get(student, id)).body;
    expect(answered.thread).toMatchObject({ unread: 1, authorName: displayName });
    expect(answered.messages[2]).toMatchObject({ text: 'Ответ автора', authorName: displayName, authorIsAdministrator: true });
    await post(student, 'threads/' + id + '/read', { messageId: answered.messages[2].id }).expect(200);
    expect((await inbox(student)).body.unread).toBe(0);
    expect((await inbox(recipient)).body.unread).toBe(0);
    for (const writer of [teacher, admin]) {
        const next = await send(writer, { kind: 'administrator', text: 'Личный вопрос' }).expect(201);
        await get(recipient, next.body.threadId).expect(200);
        await get(student, next.body.threadId).expect(404);
    }
    expect((await inbox(recipient)).body.threads).toHaveLength(3);
});

test('контакт доступен только для административного аккаунта teacher, смена владельца не передаёт архив переписки', async () => {
    const { accounts, student, peer, send, get, inbox, post, signIn } = await setup();
    const write = () => send(student, { kind: 'administrator', text: 'Личное обращение' });
    expect((await inbox(student)).body.administrator).toBeNull();
    await write().expect(404);
    await accounts.updateUser(peer, { login: 'teacher' });
    expect((await inbox(student)).body.administrator).toBeNull();
    await write().expect(404);
    await accounts.updateUser(peer, { login: 'peer' });
    const owner = await accounts.createUser('admin', 'Автор', 'Teacher', 'test-pass', { consented: true });
    await signIn(owner);
    const id = (await write().expect(201)).body.threadId;
    await accounts.updateUser(owner, { login: 'previous-admin' });
    const replacement = await accounts.createUser('admin', 'Новый администратор', 'teacher', 'test-pass', { consented: true });
    await signIn(replacement);
    expect((await inbox(student)).body.administrator.threadId).toBeNull();
    expect((await get(student, id)).body.thread.canReply).toBe(false);
    await post(owner, 'threads/' + id + '/reply', { text: 'Ответ' }).expect(403);
    await get(replacement, id).expect(404);
    const next = (await write().expect(201)).body.threadId;
    expect(next).not.toBe(id);
    await get(replacement, next).expect(200);
    await get(owner, next).expect(404);
    await accounts.deleteUser(replacement);
    await get(student, next).expect(404);
    await get(student, id).expect(200);
});

test('личный вопрос выбранному учителю, неизменный курсор при запоздавшем подтверждении чтения и одновременных ответах', async () => {
    const { student, peer, teacher, colleague, admin, send, get, post, inbox, app, cookie } = await setup();
    const initial = await send(student, { kind: 'teacher_student', teacherId: teacher.id, text: 'Почему?', attachments: [program] }).expect(201);
    const id = initial.body.threadId;
    await send(peer, { kind: 'student', studentId: student.id, text: 'вопрос' }).expect(403);
    await get(peer, id).expect(404);
    await get(admin, id).set('x-pioneer-org', student.orgId).expect(404);
    expect((await inbox(student)).body.students).toEqual([]);
    expect((await inbox(teacher)).body.students).toHaveLength(2);
    expect((await inbox(admin)).body.students).toEqual([]);
    expect((await inbox(colleague)).body.unread).toBe(0);
    expect((await inbox(student)).body.teachers).toEqual(expect.arrayContaining([expect.objectContaining({ id: teacher.id, name: teacher.fullName }), { id: colleague.id, name: colleague.fullName }]));
    expect((await get(teacher, id)).body.thread).toMatchObject({ kind: 'teacher_student', title: student.fullName, peerId: student.id, peerRole: 'student' });
    expect((await get(student, id)).body.thread).toMatchObject({ title: teacher.fullName, peerId: teacher.id, peerRole: 'teacher' });
    const first = (await get(teacher, id)).body.messages[0];
    await get(colleague, id).expect(404);
    await request(app).get(first.attachments[0].url).set('Cookie', cookie(colleague)).expect(404);
    await post(colleague, 'threads/' + id + '/reply', { text: 'Чужой ответ' }).expect(404);
    await send(student, { kind: 'student', text: 'Не выбран учитель' }).expect(400);
    await send(student, { kind: 'teacher_student', teacherId: admin.id, text: 'Из другой организации' }).expect(404);
    await Promise.all([send(teacher, { kind: 'student', studentId: student.id, text: 'Первый ответ' }).expect(201),
        post(teacher, 'threads/' + id + '/reply', { text: 'Второй ответ' }).expect(201)]);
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
    const other = (await send(colleague, { kind: 'teacher_student', studentId: student.id, text: 'Встреча на занятии' }).expect(201)).body.threadId;
    expect(other).not.toBe(id);
    await get(teacher, other).expect(404);
    expect((await send(student, { kind: 'teacher_student', teacherId: colleague.id, text: 'Хорошо' }).expect(201)).body.threadId).toBe(other);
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

test('исторический общий вопрос сохраняет аудиторию и получает ответы отдельно от новых личных обращений', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'pioneer-legacy-inbox-'));
    const file = path.join(dir, 'accounts.json');
    const accounts = new AccountStore(file);
    try {
        const { org, admin, student, teacher, colleague, peer, cookie } = await setup(accounts);
        await accounts.flushPending();
        await writeFile(path.join(dir, 'messages.json'), JSON.stringify({ version: 1, reports: [], garbage: [], threads: [{
            id: 'original-thread', orgId: org.id, kind: 'student', contactId: student.id, read: { [teacher.id]: 1 },
            messages: [{ id: 'original-message', authorId: student.id, createdAt: 1, text: 'Вопрос всему коллективу', files: [] }]
        }] }));
        const reloaded = new AccountStore(file);
        const app = express();
        registerAccountRoutes(app, reloaded);
        const oldUrl = '/api/messages/threads/original-thread';
        for (const member of [teacher, colleague, student]) {
            const detail = (await request(app).get(oldUrl).set('Cookie', cookie(member)).expect(200)).body;
            expect(detail.thread).toMatchObject({ id: 'original-thread', kind: 'student', canReply: true });
            expect(detail.thread.title).toContain('Общий вопрос');
            expect(detail.messages[0].id).toBe('original-message');
        }
        for (const outsider of [peer, admin]) await request(app).get(oldUrl).set('Cookie', cookie(outsider)).expect(404);
        await request(app).post(oldUrl + '/reply').set('Cookie', cookie(colleague)).send({ text: 'Ответ группы' }).expect(201);
        const direct = await request(app).post('/api/messages/threads').set('Cookie', cookie(teacher))
            .send({ kind: 'student', studentId: student.id, text: 'Только ученику' }).expect(201);
        expect(direct.body.threadId).not.toBe('original-thread');
        await request(app).get('/api/messages/threads/' + direct.body.threadId).set('Cookie', cookie(colleague)).expect(404);
        expect((await request(app).get(oldUrl).set('Cookie', cookie(student))).body.messages).toHaveLength(2);
        await reloaded.flushPending();
    } finally {
        await accounts.flushPending();
        await rm(dir, { recursive: true, force: true });
    }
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
    const id = (await send(student, { kind: 'teacher_student', teacherId: teacher.id, text: 'Первое', attachments: [program] }).expect(201)).body.threadId;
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
    const id = (await send(student, { kind: 'teacher_student', teacherId: teacher.id, attachments: [program] }).expect(201)).body.threadId;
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
    const recipient = { kind: 'teacher_student', teacherId: teacher.id };
    await send(student, { ...recipient, text: ' ' }).expect(400);
    await send(student, { ...recipient, text: 'a'.repeat(2001) }).expect(400);
    await send(student, { ...recipient, text: 'Программа', attachments: [program, { name: 'bad.exe', data: 'YQ==' }] }).expect(400);
    expect((await inbox(teacher)).body.threads).toEqual([]);
    const id = (await send(student, { ...recipient, text: 'a'.repeat(2000) }).expect(201)).body.threadId;
    const responses = await Promise.all(Array.from({ length: 30 }, () => send(student, { ...recipient, text: 'Вопрос' })));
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
        const id = (await send(student, { kind: 'teacher_student', teacherId: teacher.id, attachments: [program], text: 'Только в сообщениях' })).body.threadId;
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
        expect(await diskFiles()).toEqual([]);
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
        await accounts.createUser('teacher', 'Преподаватель', 'mentor', 'test-pass', { consented: true });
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
