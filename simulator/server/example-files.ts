import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { isBoardOnlyExample } from './example-catalog.js';

function isExamplePath(file: string, extension: string): boolean {
    return !/[\\:]/.test(file) && !Array.from(file).some(char => char.charCodeAt(0) < 32) &&
        file.split('/').every((part) => part && !part.startsWith('.') && !/[. ]$/.test(part)) &&
        path.posix.extname(file).toLowerCase() === `.${extension}`;
}

export async function readExampleFile(
    roots: string[], relativePath: string, extension: string, set: string
): Promise<string | undefined> {
    if (!isExamplePath(relativePath, extension) || isBoardOnlyExample(set, relativePath)) return;

    for (const root of roots) {
        try {
            const realRoot = await realpath(root);
            const file = await realpath(path.join(realRoot, relativePath));
            const rootPrefix = realRoot.endsWith(path.sep) ? realRoot : realRoot + path.sep;
            if (!file.startsWith(rootPrefix)) continue;
            const insideRoot = file.slice(rootPrefix.length).split(path.sep).join('/');
            if (!isExamplePath(insideRoot, extension) ||
                isBoardOnlyExample(set, insideRoot) || !(await stat(file)).isFile()) continue;
            return await readFile(file, 'utf8');
        } catch (error) {
            const { code } = error as NodeJS.ErrnoException;
            if (code !== 'ENOENT' && code !== 'ENOTDIR' && code !== 'ELOOP') throw error;
        }
    }
}
