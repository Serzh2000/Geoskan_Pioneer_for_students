import { jest } from '@jest/globals';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
jest.unstable_mockModule('../server/mavlink-bridge.js', () => ({
    registerMavlinkBridgeRoutes() {},
    stopAllMavlinkBridges() {}
}));
const { startServer } = await import('../server.js');

test('the example list and file endpoint offer the SDK2 simulator edition in a full checkout', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'pioneer-example-api-'));
    const previous = process.env.ACCOUNTS_FILE;
    process.env.ACCOUNTS_FILE = path.join(directory, 'accounts.json');
    const server = await startServer({ port: 0, host: '127.0.0.1' });
    try {
        const catalog = await fetch(server.url + '/api/files?lang=python-sdk2');
        expect(catalog.ok).toBe(true);
        const files = await catalog.json() as string[];
        expect(files).toContain('10b_plot_log.py');
        expect(files.some(name => name.includes('board-only/'))).toBe(false);
        const hardware = await fetch(server.url + '/api/file-content?lang=python-sdk2&path=board-only/13a_train_export.py');
        expect(hardware.status).toBe(404);
        const lesson = await fetch(server.url + '/api/file-content?lang=python&path=PioneerHumanTracking/human-tracking.py');
        expect(lesson.ok).toBe(true);
        expect((await lesson.json()).content).toMatch(/^# @simulator-browser\s/);
    } finally {
        await server.close();
        if (previous === undefined) delete process.env.ACCOUNTS_FILE;
        else process.env.ACCOUNTS_FILE = previous;
        rmSync(directory, { recursive: true, force: true });
    }
});
