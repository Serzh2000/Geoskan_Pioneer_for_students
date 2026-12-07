/*
 * Helpers for Lua syntax explanations: characters that look like code but are not (a Russian letter in a name,
 * typographic quotes, a degree sign) and the names of block openers.
 */
/** Characters that look like code but are not: what they most likely replaced. */
const SYMBOL_FIXES: [string, string][] = [
    ['°', 'знак градуса: угол записывают просто числом'],
    ['π', 'число π — это `math.pi`'],
    ['—', 'длинное тире: комментарий начинают двумя обычными дефисами `--`'],
    ['–', 'тире: комментарий начинают двумя обычными дефисами `--`'],
    ['“', '«умная» кавычка: текст заключают в прямые кавычки "'],
    ['”', '«умная» кавычка: текст заключают в прямые кавычки "'],
    ['«', 'кавычка-«ёлочка»: текст заключают в прямые кавычки "'],
    ['»', 'кавычка-«ёлочка»: текст заключают в прямые кавычки "'],
    ['×', 'знак умножения: в Lua умножение — `*`'],
    ['÷', 'знак деления: в Lua деление — `/`'],
    ['−', 'типографский минус: нужен обычный `-`'],
    ['≤', 'в Lua пишут `<=`'],
    ['≥', 'в Lua пишут `>=`'],
    ['≠', 'в Lua пишут `~=`'],
    ['…', 'многоточие: в Lua пишут `...`'],
    ['\u00a0', 'неразрывный пробел: замените его обычным']
];

/** The line as Lua reads it: no comment and no string contents, so checks look at code only. */
export function luaCodeOnly(source: string | null | undefined): string | null {
    if (!source) return null;
    let quote = '';
    let out = '';
    for (let i = 0; i < source.length; i++) {
        const char = source[i];
        if (!quote && char === '-' && source[i + 1] === '-') break;
        if (quote) {
            if (char === quote && source[i - 1] !== '\\') { quote = ''; out += char; }
            continue;
        }
        if (char === '"' || char === "'") quote = char;
        out += char;
    }
    return out;
}

/** The first character of the code that is not ASCII: `source` is already without strings and comments. */
function unusualSymbol(code: string | null | undefined): string | null {
    if (!code) return null;
    for (const char of code) if (char.codePointAt(0)! > 127) return char;
    return null;
}

/** How to say what the unusual character is: the exact character when the line is known, otherwise the class of it. */
export function strangeSymbolNote(code: string | null | undefined, byte: string): string {
    const found = unusualSymbol(code);
    const fixed = found ? SYMBOL_FIXES.find(([symbol]) => symbol === found) : undefined;
    if (fixed) return `Это ${fixed[1]}.`;
    if (found && /[\u0400-\u04ff]/.test(found)) return `Это русская буква «${found}». Имена в коде пишут латиницей, а русский текст ставят в кавычки.`;
    const hints: [string, string][] = [['208', 'русская буква'], ['209', 'русская буква'], ['194', 'особый знак: °, «, », неразрывный пробел или ×'],
        ['207', 'греческая буква, например π'], ['226', 'типографский знак: длинное тире, «умные» кавычки или ≤']];
    const hint = hints.find(([first]) => first === byte)?.[1];
    return hint ? `Скорее всего, это ${hint}.` : '';
}

export const BLOCK_NAMES: Record<string, string> = {
    'if': 'if',
    'function': 'function',
    'for': 'for',
    'while': 'while',
    'do': 'do',
    'repeat': 'repeat'
};

