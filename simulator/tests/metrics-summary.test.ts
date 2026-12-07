/** Сводка анонимной метрики для кабинета: закрытые списки меток и новые показатели урока. */
import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { AccountStore, ensureTeacher, registerAccountRoutes } from '../server/accounts.js';
import { MetricsLog } from '../server/metrics.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pioneer-cab-'));

async function makeApp() {
    const dir = tmp();
    const store = new AccountStore(path.join(dir, 'accounts.json'));
    await ensureTeacher(store, { TEACHER_LOGIN: 'teacher', TEACHER_PASSWORD: 'teacher-pass' } as NodeJS.ProcessEnv);
    const app = express();
    app.use(express.json());
    registerAccountRoutes(app, store, undefined, new MetricsLog(path.join(dir, 'metrics.jsonl')));
    const teacher = request.agent(app);
    await teacher.post('/api/auth/login').send({ login: 'teacher', password: 'teacher-pass' });
    return { app, teacher };
}

describe('сводка анонимной метрики', () => {
    test('причина неудачи, отказ до запуска, запуски программ, ошибки и время загрузки видны в сводке', async () => {
        const { app, teacher } = await makeApp();
        const q = { track: 'blocks', questId: 'bk-takeoff-land' };
        const res = await request(app).post('/api/metrics').send({ sid: 'tab-reason1', events: [
            { name: 'session_start', detail: 'guest' },
            { name: 'app_ready', detail: '5200' },
            { name: 'quest_open', ...q }, { name: 'quest_blocked', ...q, detail: 'empty' },
            { name: 'quest_check', ...q, detail: 'fail.none' }, { name: 'quest_fail', ...q, detail: 'nolift' },
            { name: 'quest_check', ...q, detail: 'fail.none' }, { name: 'quest_fail', ...q, detail: 'nolift' },
            { name: 'quest_fail', ...q, detail: 'Дрон не взлетел' },
            { name: 'script_error', ...q, detail: 'lua.syntax.missingEnd' },
            { name: 'script_error', track: 'python', detail: 'py.runtime.other.typeerror', template: 'TypeError: secret()' },
            { name: 'script_error', track: 'python', detail: 'Дрон не взлетел' }, { name: 'script_error', track: 'python', detail: 'py.syntax.madeUp' },
            { name: 'program_run', track: 'lua' }, { name: 'program_stop', track: 'lua' },
            { name: 'feature_use', detail: 'telemetry-panel' },
            { name: 'error', detail: 'runtime.webgl' }, { name: 'error', detail: 'runtime.Текст ошибки' }, { name: 'error' },
            { name: 'app_ready', detail: 'bad' }
        ] });
        expect(res.body.accepted).toBe(16);
        const summary = (await teacher.get('/api/teacher/metrics?days=7')).body.summary;
        expect(summary.quests.find((item: any) => item.questId === 'bk-takeoff-land'))
            .toMatchObject({ opens: 1, blocked: 1, fails: 2, failReasons: [{ reason: 'nolift', count: 2 }], scriptErrors: [{ reason: 'lua.syntax.missingEnd', count: 1 }] });
        expect(summary.runs).toEqual({ lua: 1 });
        expect(summary.stops).toEqual({ lua: 1 });
        expect(summary.features).toEqual({ 'telemetry-panel': 1 });
        expect(summary.errors).toEqual({ 'runtime.webgl': 1, unknown: 2 });
        // Ошибка программы — только категорией: свободный полёт виден в общем счёте, чужой текст и выдуманная запись не проходят.
        expect(summary.scriptErrors).toEqual({ 'lua.syntax.missingEnd': 1, 'py.runtime.other.typeerror': 1 });
        expect(summary.loadMs).toEqual({ count: 1, median: 5200, p95: 5200 });
        expect(JSON.stringify(summary)).not.toContain('Текст');
        expect(JSON.stringify(summary)).not.toContain('secret');
    });
});
