/*
 * Dictionary of common Lua errors in plain Russian.
 *
 * Input is the raw message of the Lua interpreter (fengari) or of the simulator
 * ("fsm error: ...", "Константа ... должна использоваться с префиксом Ev."),
 * output is a title, a message with the cause and the next step, and an example.
 * The line number and the names of variables/functions from the original message
 * are kept so a student can find the place. The entries live in lua-syntax.ts and
 * lua-runtime.ts. No DOM here: the module is covered by tests/notice-messages.test.ts.
 */
import { luaCodeOnly } from './lua-symbols.js';
import { LUA_RUNTIME_ENTRIES } from './lua-runtime.js';
import { LUA_SYNTAX_ENTRIES } from './lua-syntax.js';
import type { DictionaryEntry, ErrorExplanation, ExplainContext } from './types.js';

/** Splits `[string "..."]:13: text` into the line and the text. */
export function parseLuaMessage(raw: string): { line: number | null; body: string } {
    const firstLine = String(raw || '')
        .replace(/\r/g, '')
        .split('\n')
        .map((line) => line.trim())
        .find((line) => line && !/^stack traceback:/i.test(line)) || '';
    const match = firstLine.match(/^(?:\[string "[^"]*"\]|[^\s:]+):(\d+):\s*(.*)$/);
    if (match) return { line: Number(match[1]), body: match[2].trim() };
    return { line: null, body: firstLine };
}

function lookup(entries: DictionaryEntry[], kind: 'syntax' | 'runtime', raw: string, context: ExplainContext): ErrorExplanation | null {
    const { line: parsedLine, body } = parseLuaMessage(raw);
    const line = parsedLine ?? (typeof context.line === 'number' ? context.line : null);
    const haystacks = [body, String(raw || '')];
    // Only the code of the line: string contents and comments must not look like a mistake.
    const facts = { line, raw: String(raw || ''), source: kind === 'syntax' ? luaCodeOnly(context.source) : (context.source ?? null) };
    for (const entry of entries) {
        for (const haystack of haystacks) {
            const match = haystack.match(entry.test);
            if (!match) continue;
            const built = entry.build(match, { ...facts, raw: haystack });
            if (built) return { id: entry.id, line, ...built };
        }
    }
    return null;
}

export function explainLuaSyntaxError(raw: string, context: ExplainContext = {}): ErrorExplanation | null {
    return lookup(LUA_SYNTAX_ENTRIES, 'syntax', raw, context);
}

export function explainLuaRuntimeError(raw: string, context: ExplainContext = {}): ErrorExplanation | null {
    return lookup(LUA_RUNTIME_ENTRIES, 'runtime', raw, context);
}

export function explainLuaError(kind: 'syntax' | 'runtime', raw: string, context: ExplainContext = {}): ErrorExplanation | null {
    return kind === 'syntax' ? explainLuaSyntaxError(raw, context) : explainLuaRuntimeError(raw, context);
}

export const luaDictionaryIds = {
    syntax: LUA_SYNTAX_ENTRIES.map((entry) => entry.id),
    runtime: LUA_RUNTIME_ENTRIES.map((entry) => entry.id)
};
