import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';
import { questGroups } from '../public/modules/learning/quests.js';
import { buildTrackQuests } from '../public/modules/learning/tracks.js';
import { AccountStore, buildOverview, registerAccountRoutes } from '../server/accounts.js';
import { AttemptLog } from '../server/attempts.js';
import { seedLocalDemo } from '../server/local-demo-data.js';

jest.setTimeout(20_000);

const demoAccounts = (file: string) => new AccountStore(file, {}, { promoteLegacyTeacher: false });

test('демоданные сохраняются на диск, доступны при обычном входе и переживают перезапуск', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pioneer-demo-'));
    const accountsFile = join(dir, 'accounts.json');
    const attempts = new AttemptLog(join(dir, 'attempts.jsonl'));
    try {
        const store = demoAccounts(accountsFile);
        await seedLocalDemo(store, attempts);
        const teacher = store.authenticate('demo.teacher', 'Pioneer-demo-2026')!;
        expect(teacher.role).toBe('teacher');
        const admin = store.authenticate('demo.admin', 'Pioneer-demo-2026')!;
        expect(admin.role).toBe('admin');
        const contact = store.authenticate('teacher', 'Pioneer-demo-2026')!;
        expect(contact).toMatchObject({ role: 'admin', fullName: 'Корягин Сергей Андреевич' });
        expect(contact.id).not.toBe(admin.id);
        expect(store.orgs).toHaveLength(2);
        const overview = buildOverview(store, attempts, 0, teacher.orgId);
        expect(overview.students.length).toBeLessThan(store.studentsOf().length);
        expect(overview.classes).toHaveLength(2);
        expect(overview.students.some((student) => !student.classId)).toBe(true);
        expect(overview.students.filter((student) => student.lastActiveAt === null)).toHaveLength(2);
        expect(overview.students.some((student) => student.stuck?.fails === 4 && student.stuck.track === 'lua')).toBe(true);
        for (const track of ['lua', 'python', 'sdk2'] as const) {
            const quests = buildTrackQuests(track);
            const ids = new Set(quests.map((quest) => quest.id));
            const groups = questGroups(quests);
            for (const attempt of attempts.read().filter((attempt) => attempt.track === track)) {
                expect(ids.has(attempt.questId)).toBe(true);
                expect(attempt.code).toBeTruthy();
            }
            for (const student of store.studentsOf()) {
                expect(Object.keys(student.progress[track]).every((id) => ids.has(id))).toBe(true);
            }
            for (const student of overview.students) {
                if (student.stuck?.track !== track) continue;
                const questId = student.stuck.questId;
                const chapter = groups.find((group) => group.quests.some((quest) => quest.id === questId));
                expect(chapter?.id).toBeTruthy();
            }
        }
        expect(new Set(attempts.read().filter((attempt) => attempt.solved).map((attempt) => attempt.track)))
            .toEqual(new Set(['lua', 'python', 'sdk2']));
        expect(store.studentsOf().some((student) =>
            Object.values(student.progress.lua).some((completion) => completion.by === 'teacher' && completion.note)
        )).toBe(true);
        const inbox = store.messaging.inbox(teacher);
        expect(inbox.threads).toHaveLength(2);
        expect(inbox.unread).toBe(1);
        const ledStudent = store.findByLogin('demo.student02')!;
        const reply = store.messaging.inbox(ledStudent).threads[0];
        expect(reply.unread).toBe(1);
        expect(store.messaging.detail(reply.id, ledStudent).messages).toHaveLength(2);

        const app = express();
        app.use(express.json());
        registerAccountRoutes(app, store, attempts, undefined, undefined, 'demo');
        const studentSession = request.agent(app);
        const signedIn = await studentSession.post('/api/auth/login').send({
            login: 'demo.student02', password: 'Pioneer-demo-2026'
        }).expect(200);
        expect(signedIn.body.user).toMatchObject({ id: ledStudent.id, role: 'student' });
        const cabinet = await studentSession.get('/api/me/cabinet').expect(200);
        expect(cabinet.body.org.name).toBe('Кружок «Орбита»');
        const history = await studentSession.get('/api/me/attempts?track=lua&questId=academy-011').expect(200);
        expect(history.body.attempts).toHaveLength(4);
        expect(history.body.attempts[0].code).toContain('leds:set');
        const messages = await studentSession.get(`/api/messages/threads/${reply.id}`).expect(200);
        expect(messages.body.messages).toHaveLength(2);
        expect(messages.body.messages[1].text).toContain('Нумерация начинается с нуля');

        const student = store.studentsOf(teacher.orgId)[0];
        await store.updateUser(student, { note: 'Новая заметка', classId: null });
        await store.updateUser(teacher, { password: 'новый локальный пароль' });
        await store.updateUser(admin, { login: 'demo.admin-renamed' });
        const group = store.classesOf(teacher.orgId)[0];
        await store.renameClass(group, 'Подготовительная группа');
        const rows = attempts.read().length;
        const reloaded = demoAccounts(accountsFile);
        await seedLocalDemo(reloaded, attempts);
        expect(reloaded.findByLogin('demo.admin')).toBeUndefined();
        expect(reloaded.findByLogin('demo.admin-renamed')?.id).toBe(admin.id);
        expect(reloaded.findByLogin('teacher')?.id).toBe(contact.id);
        expect(reloaded.authenticate('demo.teacher', 'новый локальный пароль')?.id).toBe(teacher.id);
        expect(reloaded.findById(student.id)).toMatchObject({ note: 'Новая заметка', classId: null });
        expect(reloaded.classesOf(teacher.orgId)).toHaveLength(2);
        expect(reloaded.findClass(group.id)?.name).toBe('Подготовительная группа');
        expect(reloaded.studentsOf()).toHaveLength(20);
        expect(new Set(reloaded.studentsOf().map(({ fullName }) => fullName)).size).toBe(20);
        expect(reloaded.studentsOf().map(({ id, fullName }) => [id, fullName]))
            .toEqual(store.studentsOf().map(({ id, fullName }) => [id, fullName]));
        expect(attempts.read()).toHaveLength(rows);
        expect(reloaded.messaging.inbox(reloaded.findById(teacher.id)!).threads).toEqual(inbox.threads);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test('старое локальное демо получает контакт администратора без изменения существующего класса', async () => {
    const accounts = new AccountStore(null, {}, { promoteLegacyTeacher: false });
    const dir = await mkdtemp(join(tmpdir(), 'pioneer-demo-upgrade-'));
    try {
        const attempts = new AttemptLog(join(dir, 'attempts.jsonl'));
        const admin = await accounts.createUser('admin', 'Демо', 'demo.admin', 'demo-password');
        const student = await accounts.createUser('student', 'Ученик', 'custom-student', 'demo-password');
        await seedLocalDemo(accounts, attempts);
        expect(accounts.findByLogin('teacher')?.role).toBe('admin');
        expect(accounts.findByLogin('demo.admin')?.id).toBe(admin.id);
        expect(accounts.studentsOf().map(user => user.id)).toEqual([student.id]);
        expect(attempts.read()).toEqual([]);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test('прерванное заполнение дописывает проверки, сохраняя имена и ранее записанные проверки', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pioneer-demo-interrupted-'));
    const accountsFile = join(dir, 'accounts.json');
    const attemptsFile = join(dir, 'attempts.jsonl');
    try {
        const attempts = new AttemptLog(attemptsFile);
        const add = attempts.add.bind(attempts);
        const spy = jest.spyOn(attempts, 'add');
        spy.mockImplementationOnce(add).mockImplementationOnce(add).mockRejectedValueOnce(new Error('Прерванная запись'));
        await expect(seedLocalDemo(demoAccounts(accountsFile), attempts)).rejects.toThrow('Прерванная запись');

        expect(new AccountStore(accountsFile, {}).findByLogin('demo.teacher')?.role).toBe('admin');
        const reloaded = demoAccounts(accountsFile);
        expect(reloaded.findByLogin('demo.teacher')?.role).toBe('teacher');
        const unfinished = reloaded.findByLogin('demo.student02')!;
        const previousNames = reloaded.studentsOf().map(({ id, fullName }) => [id, fullName]);
        const journal = new AttemptLog(attemptsFile);
        const saved = journal.read();
        expect(saved).toHaveLength(2);
        expect(journal.forUser(unfinished.id)).toHaveLength(1);

        await seedLocalDemo(reloaded, journal);
        const students = reloaded.studentsOf();
        expect(students).toHaveLength(20);
        expect(new Set(students.map(({ fullName }) => fullName)).size).toBe(20);
        expect(students.map(({ id, fullName }) => [id, fullName])).toEqual(expect.arrayContaining(previousNames));
        expect(journal.read()).toHaveLength(51);
        expect(journal.read().slice(0, saved.length)).toEqual(saved);
        expect(journal.forUser(unfinished.id).filter((attempt) => attempt.questId === 'academy-011')).toHaveLength(4);
        expect(unfinished.progress.lua['academy-010']?.by).toBe('student');
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});
