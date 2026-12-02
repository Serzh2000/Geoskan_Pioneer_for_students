/** Fold equivalent Russian spellings while preserving punctuation used in identifiers and file paths. */
export function normalizeSearchText(value: string) {
    return value.trim().toLocaleLowerCase('ru').replaceAll('ё', 'е');
}
