import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readExampleFile } from '../server/example-files.js';

test('example reads are confined to permitted files inside the selected library', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'pioneer-example-security-'));
    try {
        const root = path.join(directory, 'examples');
        const outside = path.join(directory, 'examples-other');
        const boardOnly = path.join(root, 'board-only');
        for (const folder of [root, outside, boardOnly, path.join(root, 'directory.py')]) mkdirSync(folder);
        writeFileSync(path.join(root, 'lesson.py'), 'print(1)');
        writeFileSync(path.join(root, 'private.txt'), 'private');
        writeFileSync(path.join(root, '.hidden.py'), 'hidden');
        writeFileSync(path.join(outside, 'outside.py'), 'outside');
        writeFileSync(path.join(boardOnly, 'board.py'), 'board');
        symlinkSync(outside, path.join(root, 'outside-link'), 'junction');
        symlinkSync(boardOnly, path.join(root, 'board-link'), 'junction');

        expect(await readExampleFile([root], 'lesson.py', 'py', 'python-sdk2')).toBe('print(1)');
        for (const file of [
            '../examples-other/outside.py', '..\\examples-other\\outside.py', path.join(root, 'lesson.py'),
            'outside-link/outside.py', 'board-link/board.py', 'board-only/board.py', 'private.txt',
            'directory.py', 'lesson.py:stream.py', 'lesson.py\0.py', './lesson.py', '.hidden.py'
        ]) {
            expect(await readExampleFile([root], file, 'py', 'python-sdk2')).toBeUndefined();
        }
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
});
