/** Board-only exercises in the companion book require a physical RKNN accelerator. */
export function isBoardOnlyExample(set: string, relativePath: string): boolean {
    return set === 'python-sdk2' && relativePath.toLowerCase().split(/[\\/]/).includes('board-only');
}

const publishedPaths = new Map<string, ReadonlySet<string>>([
    ['@tutorial', new Set(['@tutorial/gnss.lua', '@tutorial/gnss.py', '@tutorial/barometer.lua', '@tutorial/barometer.py'])]
]);

/** Retain the server's catalogue, so visit events can name only public examples. */
export function rememberPublishedExamples(set: string, paths: ReadonlySet<string>) {
    publishedPaths.set(set, paths);
}

export function isPublishedExample(detail: string): boolean {
    for (const paths of publishedPaths.values()) if (paths.has(detail)) return true;
    return false;
}
