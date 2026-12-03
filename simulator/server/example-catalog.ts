/** Board-only exercises in the companion book require a physical RKNN accelerator. */
export function isBoardOnlyExample(set: string, relativePath: string): boolean {
    return set === 'python-sdk2' && relativePath.toLowerCase().split(/[\\/]/).includes('board-only');
}
