import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const bundled = 'static/book/main.pdf';
const digest = file => createHash('sha256').update(readFileSync(file)).digest('hex');

test('the learning picker links to the complete textbook shipped with the simulator', () => {
    const picker = readFileSync('public/modules/learning/track-picker.ts', 'utf8');
    expect(picker).toContain('href="/book/main.pdf"');
    expect(readFileSync(bundled).subarray(0, 5).toString()).toBe('%PDF-');
    if (existsSync('../book/main.pdf')) expect(digest(bundled)).toBe(digest('../book/main.pdf'));
});

test('the packaging step keeps a standalone copy and refreshes it in the full checkout', () => {
    const root = mkdtempSync(join(tmpdir(), 'pioneer-book-'));
    const simulator = join(root, 'simulator');
    const script = join(simulator, 'tools/sync_lesson_examples.mjs');
    const copy = join(simulator, bundled);
    try {
        mkdirSync(join(simulator, 'tools'), { recursive: true });
        mkdirSync(join(simulator, 'static/book'), { recursive: true });
        copyFileSync('tools/sync_lesson_examples.mjs', script);
        writeFileSync(copy, 'standalone');
        const sync = () => execFileSync(process.execPath, [script], { cwd: simulator, stdio: 'pipe' });
        sync();
        expect(readFileSync(copy, 'utf8')).toBe('standalone');
        mkdirSync(join(root, 'book'));
        writeFileSync(join(root, 'book/main.pdf'), 'new edition');
        sync();
        expect(readFileSync(copy, 'utf8')).toBe('new edition');
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});
