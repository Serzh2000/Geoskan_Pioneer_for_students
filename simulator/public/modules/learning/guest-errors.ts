/**
 * Ошибки браузера и приложения. По типу, тексту и источнику узнаётся категория («webgl», «network»), а наружу уходит
 * только метка вроде `runtime.webgl`: текст ошибки и стек остаются в браузере.
 */

/** Вид ошибки браузера; текст и стек остаются в браузере, в журнал уходит только метка. */
export type GuestErrorKind = 'runtime' | 'script' | 'network' | 'resource' | 'unknown';
export type ErrorContext = { name?: string; message?: string; source?: string; target?: unknown; where?: string };
/** Место в коде сборки: файл с хешем, строка и столбец (`simulator-UpCzgqYl.js:1:23456`). Чужие скрипты и расширения не берутся. */
const APP_ASSET_FRAME = /\/assets\/([A-Za-z0-9_.-]+-[A-Za-z0-9_-]{8}\.js):(\d{1,5}):(\d{1,7})/;
/** Первый кадр стека (или `файл:строка:столбец` события error), который лежит в файлах сборки. */
export function codeLocation(text: string | undefined, line?: number, column?: number): string | undefined {
    const frame = APP_ASSET_FRAME.exec(line && column ? `${text ?? ''}:${line}:${column}` : text ?? '');
    return frame ? `${frame[1]}:${frame[2]}:${frame[3]}` : undefined;
}
const ERROR_CATEGORIES: [RegExp, string][] = [
    [/pyodide|\bpython\b|_sdk\d?\b|\bcv2\b|numpy/i, 'python'],
    [/fengari|\blua\b/i, 'lua'],
    [/webgl|\bgpu\b|shader|context.?lost|gl_invalid/i, 'webgl'],
    [/dynamically imported module|importing a module script|loading (?:css )?chunk|preload css/i, 'chunk'],
    [/out of memory|allocation failed|too much recursion/i, 'memory'],
    [/timeout|timed out/i, 'timeout'],
    [/networkerror|failed to fetch|load failed|http error|status (?:code )?\d{3}|services? unavailable/i, 'network'],
    [/unauthorized|forbidden|\b401\b|\b403\b|token/i, 'auth'],
    [/blockly/i, 'blockly'],
    [/monaco|editor worker/i, 'monaco']
];
/** Тип исключения — запасная метка, если по тексту категория не нашлась. */
const ERROR_NAMES: Record<string, string> = { TypeError: 'type', ReferenceError: 'reference', SyntaxError: 'syntax', RangeError: 'range', RuntimeError: 'runtime' };
const RESOURCE_KINDS: Record<string, string> = {
    SCRIPT: 'script', LINK: 'stylesheet', IMG: 'image', SOURCE: 'media', VIDEO: 'media', AUDIO: 'media', IFRAME: 'iframe'
};

/**
 * Категория ошибки по её типу, тексту и источнику. Точнее типа исключения: «TypeError: Failed to fetch» — это сеть.
 * Для незагрузившегося ресурса категория — его вид.
 */
export function errorCategory(kind: GuestErrorKind, error?: ErrorContext): string | undefined {
    if (kind === 'network' || kind === 'unknown') return undefined;
    if (kind === 'resource') {
        const tag = String((error?.target as Element | null)?.tagName ?? '').toUpperCase();
        return RESOURCE_KINDS[tag] ?? 'other';
    }
    // Сборка называет общий чанк приложения (3D, Lua, редактор, ~7 МБ) по модулю pyodide-loader: по имени этого файла
    // ошибка любого кода приложения выглядела бы ошибкой Python. Настоящий Pyodide живёт в vendor/pyodide/.
    const source = (error?.source ?? '').replace(/pyodide-loader-[\w-]+\.js/gi, '');
    const text = `${error?.name ?? ''} ${error?.message ?? ''} ${source}`;
    for (const [pattern, category] of ERROR_CATEGORIES) if (pattern.test(text)) return category;
    return (error?.name && ERROR_NAMES[error.name]) || 'other';
}

/** Тип и текст исключения (или строки) — чтобы узнать категорию; дальше браузера они не уходят. */
export function errorContextOf(error: unknown): ErrorContext {
    if (typeof error === 'string') return { message: error };
    const value = error as { name?: unknown; message?: unknown; stack?: unknown } | null | undefined;
    return { name: typeof value?.name === 'string' ? value.name.slice(0, 80) : undefined,
        message: typeof value?.message === 'string' ? value.message.slice(0, 300) : undefined,
        where: typeof value?.stack === 'string' ? codeLocation(value.stack) : undefined };
}

// Страница, падающая по кругу, не должна захлестнуть журнал и метрику: не больше десяти ошибок за десять секунд.
const ERROR_WINDOW_MS = 10_000, ERROR_WINDOW_MAX = 10;
let errorWindowStart = -Infinity;
let errorsInWindow = 0;
/** У нового визита свой лимит ошибок. */
export function resetErrorWindow(): void {
    errorWindowStart = -Infinity;
    errorsInWindow = 0;
}
let recorder: ((detail: string, where?: string) => void) | null = null;
/** Журнал визита назначает получателя меток: они уходят и в журнал, и в долговую метрику. */
export function setGuestErrorRecorder(next: (detail: string, where?: string) => void): void {
    recorder = next;
}
/** Ошибка браузера или приложения. Текст ошибки остаётся в браузере: наружу уходит вид и категория, например `runtime.webgl`. */
export function recordGuestError(detail: GuestErrorKind, error?: ErrorContext): void {
    const now = Date.now();
    if (now - errorWindowStart >= ERROR_WINDOW_MS) { errorWindowStart = now; errorsInWindow = 0; }
    if (++errorsInWindow > ERROR_WINDOW_MAX) return;
    const category = errorCategory(detail, error);
    recorder?.(category ? `${detail}.${category}` : detail, error?.where);
}
