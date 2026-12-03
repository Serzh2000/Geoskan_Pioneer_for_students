import { jest } from '@jest/globals';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import request from 'supertest';
import type { StartServerOptions, StartedServer } from '../server.js';
import { AccountStore, ensureTeacher } from '../server/accounts.js';

const registerMavlinkBridgeRoutes = jest.fn();
jest.unstable_mockModule('../server/mavlink-bridge.js', () => ({
    registerMavlinkBridgeRoutes,
    stopAllMavlinkBridges() {}
}));
const { startServer } = await import('../server.js');

const foreignOrigin = 'https://other.example';
const bridgePath = '/api/external-python-bridge';
const profilePath = '/api/autopilot-parameters';
let server: StartedServer | undefined;
let directory: string;

beforeEach(async () => {
    directory = mkdtempSync(path.join(tmpdir(), 'pioneer-local-api-'));
    const accountsFile = path.join(directory, 'accounts.json');
    const env = {
        ...process.env,
        ACCOUNTS_FILE: accountsFile,
        TEACHER_LOGIN: 'teacher',
        TEACHER_PASSWORD: 'local-api-test-password'
    } as NodeJS.ProcessEnv;
    for (const key of ['LOCAL_BRIDGES_ENABLED', 'AUTOPILOT_SOURCE_WRITE', 'CORS_ORIGIN', 'TRUST_PROXY_HOPS']) {
        delete env[key];
    }
    jest.replaceProperty(process, 'env', env);
    await ensureTeacher(new AccountStore(accountsFile));
    registerMavlinkBridgeRoutes.mockClear();
});

afterEach(async () => {
    try {
        await server?.close();
    } finally {
        server = undefined;
        jest.restoreAllMocks();
        rmSync(directory, { recursive: true, force: true });
    }
});

async function openServer(options: StartServerOptions = {}) {
    server = await startServer({ port: 0, host: '127.0.0.1', serveStaticUi: false, packaged: false, ...options });
    return { client: request(server.url), origin: server.url, port: server.port };
}

test('default server denies all local API families before CORS, body parsing and route handlers', async () => {
    const { client } = await openServer();
    const responses = await Promise.all([
        client.post('/api/mavlink-bridge/connections').send({ connections: [] }),
        client.get(`${bridgePath}/events`),
        client.post(`${bridgePath}/event`).type('json').send('{')
    ]);
    for (const response of responses) {
        expect(response.status).toBe(403);
        expect(response.body.code).toBe('LOCAL_API_DISABLED');
        expect(response.headers['access-control-allow-origin']).toBeUndefined();
    }
    expect(registerMavlinkBridgeRoutes).not.toHaveBeenCalled();

    const profile = await client.get(profilePath).set('Origin', foreignOrigin);
    expect(profile.status).toBe(200);
    expect(profile.body.writable).toBe(false);
    expect(profile.body.filePath).toBeUndefined();
    expect(profile.headers['access-control-allow-origin']).toBeUndefined();
    expect((await client.put(profilePath).send({})).status).toBe(403);
    const examples = await client.get('/api/files').set('Origin', foreignOrigin);
    expect(examples.status).toBe(200);
    expect(examples.headers['access-control-allow-origin']).toBeUndefined();
    expect(examples.body.length).toBeGreaterThan(0);
    expect((await client.get('/api/file-content').query({ path: examples.body[0] })).status).toBe(200);
    expect((await client.get('/api/file-content').query({ path: '../package.json', lang: 'blocks' })).status).toBe(404);
});

test('local Vite UI and native clients can use the enabled bridges', async () => {
    const { client } = await openServer({ vitePort: 3011 });
    const viteOrigin = 'http://127.0.0.1:3011';
    expect(registerMavlinkBridgeRoutes).toHaveBeenCalledTimes(1);
    expect((await client.post(`${bridgePath}/event`).send({ sessionId: 'native', method: 'test' })).status).toBe(200);
    expect((await client.post(`${bridgePath}/clear`).set('Origin', viteOrigin)).status).toBe(200);
    expect((await client.get(profilePath).set('Referer', viteOrigin + '/')).body.writable).toBe(true);
});

test('enabled local APIs reject proxies, rebinding hosts and cross-origin browser requests', async () => {
    process.env.LOCAL_BRIDGES_ENABLED = '1';
    process.env.AUTOPILOT_SOURCE_WRITE = '1';
    process.env.CORS_ORIGIN = foreignOrigin;
    process.env.TRUST_PROXY_HOPS = '1';
    const { client, port } = await openServer();
    const attempts: Array<[string, string]> = [
        ['Host', `other.example:${port}`],
        ['Host', 'localhost:0'],
        ['Origin', foreignOrigin],
        ['Origin', 'null'],
        ['Origin', 'http://localhost:3011'],
        ['Sec-Fetch-Site', 'cross-site'],
        ['Sec-Fetch-Site', 'same-site'],
        ['Referer', foreignOrigin + '/'],
        ['Forwarded', 'for=127.0.0.1'],
        ['X-Forwarded-For', '127.0.0.1'],
        ['X-Forwarded-Host', 'localhost'],
        ['X-Real-IP', '127.0.0.1'],
        ['Via', '1.1 gateway']
    ];
    for (const [header, value] of attempts) {
        const response = await client.post(bridgePath + '/event')
            .set(header, value).send({ sessionId: 'denied', method: 'test' });
        expect(response.status).toBe(403);
        expect(response.body.code).toBe('LOCAL_ACCESS_REQUIRED');
        expect(response.headers['access-control-allow-origin']).toBeUndefined();
    }
    expect((await client.get(`${bridgePath}/events`).set('Sec-Fetch-Site', 'cross-site')).status).toBe(403);
    expect((await client.post(`${bridgePath}/clear`).type('text').send('clear')).status).toBe(403);
    expect((await client.post('/api/mavlink-bridge/connections').set('Origin', foreignOrigin).send({})).status).toBe(403);
    expect((await client.post('/api/python-runtime/run').send({})).status).toBe(404);
    expect((await client.post('/api/python-runtime/stop').send({})).status).toBe(404);
    expect((await client.get('/api/python-runtime/status')).status).toBe(404);
    expect((await client.put(profilePath).set('Origin', foreignOrigin).send({ content: 'denied' })).status).toBe(403);
    expect((await client.put(profilePath).set('Forwarded', 'for=127.0.0.1').send({ content: 'denied' })).status).toBe(403);

    const publicProfile = await client.get(profilePath).set('Origin', foreignOrigin);
    expect(publicProfile.headers['access-control-allow-origin']).toBe(foreignOrigin);
    expect(publicProfile.body.writable).toBe(false);
    expect(publicProfile.body.filePath).toBeUndefined();
    const localProfile = await client.get(profilePath);
    expect(localProfile.body.writable).toBe(true);
    expect(localProfile.body.content).toBe(publicProfile.body.content);
});

test('desktop mode keeps the bridges local', async () => {
    const { client, origin } = await openServer({ packaged: true });
    expect(registerMavlinkBridgeRoutes).toHaveBeenCalledTimes(1);
    expect((await client.get(`${bridgePath}/events`).set('Referer', origin + '/')).status).toBe(200);
});
