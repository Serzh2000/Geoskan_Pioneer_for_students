/**
 * Минимальная копия того, как Monarch (движок подсветки Monaco) делит строку на токены. Внутренние модули Monaco —
 * ESM в пакете без «type: module», Jest их не загружает, поэтому грамматику прогоняют здесь. Повторено главное:
 *   - правило применяется к ОСТАТКУ строки, поэтому граница слова в начале правила ничего не защищает;
 *   - берётся первое подошедшее правило по порядку;
 *   - если не подошло ни одно, шаг на один символ с типом по умолчанию.
 * Сверено с `monarchCompile.js` (cases) и `monarchLexer.js` (`_myTokenize`) из monaco-editor 0.55.
 */
type Action = string | { token?: string; next?: string; cases?: Record<string, Action> };
type Rule = { regex: RegExp; action: Action };
export type Token = { text: string; type: string };

/** Ветвь «cases»: scrutinee — совпавшее слово или группа, образец после неё задаёт проверку. */
function caseMatches(key: string, matched: string, groups: RegExpMatchArray, language: Record<string, unknown>, eos: boolean): boolean {
    if (key === '@default' || key === '@' || key === '') return true;
    if (key === '@eos') return eos;
    const parts = /^\$(([sS]?)(\d\d?)|#)(.*)$/.exec(key);
    const index = parts?.[3];
    const scrutinee = index === undefined ? matched : groups[Number(index)] ?? '';
    const pattern = parts ? parts[4] : key;
    // Образец без знака («$2») спрашивает, участвовала ли группа в совпадении.
    if (pattern === '') return scrutinee !== '';
    if (/^\w*$/.test(pattern)) return scrutinee === pattern;
    const check = /^(@|!@|~|!~|==|!=)(.*)$/.exec(pattern)!;
    const hit = check[1].endsWith('@')
        ? (language[check[2]] as string[] | undefined)?.includes(scrutinee) === true
        : check[1] === '==' ? scrutinee === check[2] : new RegExp(`^${check[2]}$`).test(scrutinee);
    return check[1].startsWith('!') ? !hit : hit;
}

function rulesOf(language: Record<string, unknown>): Map<string, Rule[]> {
    const states = language.tokenizer as Record<string, [RegExp | string, Action][]>;
    return new Map(Object.entries(states).map(([state, rules]) => [state, rules.map(([pattern, action]) => ({
        regex: new RegExp(`^(?:${pattern instanceof RegExp ? pattern.source : pattern})`), action
    }))]));
}

/** Однострочная разбивка: список токенов строки в порядке следования. Состояния (`next`, `@pop`) поддерживаются. */
export function tokenize(language: Record<string, unknown>, line: string): Token[] {
    const rules = rulesOf(language);
    const states = [...rules.keys()];
    const stack = [typeof language.start === 'string' ? language.start : states[0]];
    const out: Token[] = [];
    let pos = 0;
    while (pos < line.length) {
        const rest = line.slice(pos);
        const rule = rules.get(stack[stack.length - 1])?.find(({ regex }) => regex.test(rest));
        if (!rule) {
            out.push({ text: rest[0], type: 'source' });
            pos += 1;
            continue;
        }
        const groups = rest.match(rule.regex)!;
        let action: Action = rule.action;
        while (typeof action === 'object' && action.cases) {
            action = Object.entries(action.cases).find(([key]) => caseMatches(key, groups[0], groups, language, pos + groups[0].length === line.length))![1];
        }
        if (groups[0]) out.push({ text: groups[0], type: typeof action === 'string' ? action : action.token ?? '' });
        if (typeof action === 'object' && action.next) {
            if (action.next === '@pop') stack.pop();
            else stack.push(action.next.replace(/^@/, ''));
        }
        pos += groups[0].length || 1;
    }
    return out;
}

/** Типы токенов подряд; символы без типа (скобки, пробелы) показаны как «·», чтобы читалась структура строки. */
export const types = (language: Record<string, unknown>, line: string): string[] => tokenize(language, line)
    .filter((token) => token.type !== 'source').map((token) => token.type);
