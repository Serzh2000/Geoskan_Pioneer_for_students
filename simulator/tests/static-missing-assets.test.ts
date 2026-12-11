import { afterAll, expect, jest, test } from '@jest/globals';
import { existsSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { startServer, type StartedServer } from '../server.js';

// Нужна собранная страница (npm run build); без неё проверять нечего.
const built = existsSync(join(process.cwd(), 'dist', 'public', 'index.html')) || existsSync(join(process.cwd(), 'public', 'index.html'));
let server: StartedServer | undefined;
afterAll(async () => { await server?.close(); });

(built ? test : test.skip)('удалённый файл сборки отдаёт 404, а не страницу приложения', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pioneer-static-'));
    jest.replaceProperty(process, 'env', { ...process.env, ACCOUNTS_FILE: join(dir, 'a.json'), ATTEMPTS_FILE: join(dir, 'b.jsonl'), METRICS_FILE: join(dir, 'c.jsonl') });
    server = await startServer({ host: '127.0.0.1', port: 0, serveStaticUi: true, packaged: false });
    const app = server.app;
    // Old courtyard bookmarks should open the regular simulator without a pilot flag.
    await request(app).get('/pedestrians.html?seed=42').expect(302).expect('Location', '/');
    const missing = await request(app).get('/assets/blockly-core-removed1.js');
    expect(missing.status).toBe(404);
    expect(missing.headers['content-type']).not.toMatch(/html/);
    expect((await request(app).get('/vendor/pyodide/nope.mjs')).status).toBe(404);
    expect((await request(app).get('/uroki/')).status).not.toBe(404);
});
