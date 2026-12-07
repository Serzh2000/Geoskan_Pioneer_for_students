/**
 * Обучение под аккаунтом преподавателя: учитель проходит миссии как ученик, но его проверки — личная история,
 * а не журнал класса.
 */
import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { AccountStore, ensureTeacher, registerAccountRoutes } from '../server/accounts.js';
import { AttemptLog } from '../server/attempts.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pioneer-cab-'));

async function makeApp() {
    const dir = tmp();
    const store = new AccountStore(path.join(dir, 'accounts.json'));
    await ensureTeacher(store, { TEACHER_LOGIN: 'teacher', TEACHER_PASSWORD: 'teacher-pass' } as NodeJS.ProcessEnv);
    const attempts = new AttemptLog(path.join(dir, 'attempts.jsonl'));
    const app = express();
    app.use(express.json());
    registerAccountRoutes(app, store, attempts);
    const teacher = request.agent(app);
    await teacher.post('/api/auth/login').send({ login: 'teacher', password: 'teacher-pass' });
    return { app, store, attempts, teacher, dir };
}

async function register(app: express.Express, login: string, fullName = 'Иванов Иван') {
    const agent = request.agent(app);
    const res = await agent.post('/api/auth/register').send({ fullName, login, loginRepeat: login, password: 'secret1', passwordRepeat: 'secret1', consentPd: true, acceptTerms: true });
    return { agent, id: res.body.user.id as string };
}

describe('обучение учителя', () => {
    const attempt = { track: 'lua', questId: 'academy-001', solved: false, titles: ['Нужен цикл'], code: 'print(1)', help: 'none', origin: 'own' };
    /** Учитель «Основной» со своей сессией; согласие может отсутствовать, если аккаунт создан раньше политики. */
    async function makeTeacher(app: express.Express, store: AccountStore, login = 'petrov', consented = true) {
        const user = await store.createUser('teacher', 'Пётр Петров', login, 'teacher-pass', consented ? { consented: true } : {});
        const agent = request.agent(app);
        expect((await agent.post('/api/auth/login').send({ login, password: 'teacher-pass' })).status).toBe(200);
        return { user, agent };
    }

    test('учитель проходит миссии под своим аккаунтом: зачёт и история проверок хранятся у него, а в журнале класса — только ученики', async () => {
        const { app, store, teacher } = await makeApp();
        const { user, agent } = await makeTeacher(app, store, 'petrov');
        const colleague = await makeTeacher(app, store, 'sidorov');
        const ivanov = await register(app, 'ivanov');

        expect((await agent.post('/api/learning/attempt').send(attempt)).status).toBe(200);
        expect((await agent.post('/api/progress/complete').send({ track: 'lua', questId: 'academy-001' })).body.progress.lua).toEqual(['academy-001']);

        const cabinet = (await agent.get('/api/me/cabinet?tz=0')).body;
        expect(cabinet).toMatchObject({
            user: { id: user.id, role: 'teacher' }, classGroup: null,
            progress: { lua: { 'academy-001': { by: 'student' } } }, stats: { attempts: 1, solvedChecks: 0 }
        });
        expect(cabinet.recent[0].code).toBeUndefined();
        expect((await agent.get('/api/me/attempts?track=lua')).body.attempts).toMatchObject([{ questId: 'academy-001', code: 'print(1)' }]);
        expect(store.findById(user.id)!.progress.lua['academy-001'].by).toBe('student');

        // Обзор, трудные миссии и журнал чужих проверок считают только учеников: обучение учителя — его личное дело.
        const overview = (await teacher.get('/api/teacher/overview')).body;
        expect(overview.students.map((row: { id: string }) => row.id)).toEqual([ivanov.id]);
        expect(overview.activity).toEqual({});
        expect((await teacher.get('/api/teacher/attempts?track=lua')).body.stats).toEqual([]);
        expect((await colleague.agent.get(`/api/teacher/students/${user.id}/attempts`)).status).toBe(404);
        expect((await colleague.agent.get(`/api/teacher/students/${user.id}/cabinet`)).status).toBe(404);
    });

    test('без принятой политики проверки и зачёты учителя не записываются', async () => {
        const { app, store, attempts } = await makeApp();
        const { user, agent } = await makeTeacher(app, store, 'old', false);
        expect((await agent.post('/api/learning/attempt').send(attempt)).status).toBe(403);
        expect((await agent.post('/api/progress/complete').send({ track: 'lua', questId: 'academy-001' })).status).toBe(403);
        expect(attempts.read()).toEqual([]);
        expect(store.findById(user.id)!.progress.lua).toEqual({});
    });

    test('администратор смотрит обучение учителя его глазами: читает, но ничего не записывает', async () => {
        const { app, store, teacher, attempts } = await makeApp();
        const { user, agent } = await makeTeacher(app, store);
        await agent.post('/api/progress/complete').send({ track: 'lua', questId: 'academy-001' });
        expect((await teacher.post(`/api/admin/teachers/${user.id}/view`)).status).toBe(200);
        await teacher.post('/api/learning/attempt').send(attempt);
        await teacher.post('/api/progress/complete').send({ track: 'lua', questId: 'academy-002' });
        expect(attempts.read()).toEqual([]);
        expect(Object.keys(store.findById(user.id)!.progress.lua)).toEqual(['academy-001']);
        const cabinet = (await teacher.get('/api/me/cabinet')).body;
        expect(cabinet.user.id).toBe(user.id);
        expect(cabinet.progress.lua['academy-001']).toMatchObject({ by: 'student' });
    });

    test('свои проверки учителей не попадают в трудности учеников', async () => {
        const { app, store, teacher } = await makeApp();
        const { agent } = await makeTeacher(app, store);
        await agent.post('/api/learning/attempt').send(attempt);
        const ivanov = await register(app, 'ivanov');
        await ivanov.agent.post('/api/learning/attempt').send(attempt);
        const data = (await teacher.get('/api/admin/analytics?days=7')).body;
        expect(data.attempts.total).toBe(1);
        expect(data.problemCount).toBe(1);
        expect(data.problems.map((problem: { user: { id: string } }) => problem.user.id)).toEqual([ivanov.id]);
    });

    test('при удалении организации исчезает и история проверок её учителей', async () => {
        const { app, store, teacher, attempts } = await makeApp();
        const { user, agent } = await makeTeacher(app, store, 'sergeev');
        const org = await store.createOrg('Школа', user);
        await agent.post('/api/learning/attempt').send(attempt);
        expect(attempts.read().map((item) => item.userId)).toEqual([user.id]);
        expect((await teacher.delete(`/api/admin/orgs/${org.id}`)).body).toEqual({ movedStudents: 0, removedTeachers: 1 });
        expect(attempts.read()).toEqual([]);
    });
});
