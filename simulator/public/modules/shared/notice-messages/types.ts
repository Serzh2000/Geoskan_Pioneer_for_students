/*
 * Shared shape of a student-facing explanation of a raw interpreter error.
 * Dictionaries (lua-errors.ts, python-errors.ts) turn "attempt to call a nil
 * value (global 'foo')" into a title, a short message and an optional example;
 * the notice layer renders them without knowing which interpreter spoke.
 */
export type ErrorExplanation = {
    /** Stable id of the dictionary entry (used by tests and for grouping). */
    id: string;
    /** Up to ~6 words, everyday language: what happened. */
    title: string;
    /** One or two sentences: why it happened and the one thing to do next. */
    message: string;
    /** Longer "how to fix" text shown in the details card. */
    hint?: string;
    /** A short working snippet shown in the details card. */
    example?: string;
    /** Line parsed from the message (or taken from the caller) when known. */
    line?: number | null;
};

/** Что известно об ошибке к моменту объяснения. */
export type ErrorFacts = {
    /** Line reported by the runtime when the raw message does not contain it. */
    line?: number | null;
    /** The student's line the interpreter complained about, when the program is at hand. */
    source?: string | null;
};

export type ExplainContext = ErrorFacts;

export type DictionaryEntry = {
    id: string;
    test: RegExp;
    /** null when the message alone is not enough and the student's line does not match: the next entry gets its turn. */
    build: (match: RegExpMatchArray, context: ErrorFacts & { raw: string }) => Omit<ErrorExplanation, 'id' | 'line'> | null;
};

/** The student's line the error points to, cut to a sane size and without surrounding spaces. */
export function sourceLine(source: string | null | undefined, line: number | null | undefined): string | null {
    if (!source || typeof line !== 'number') return null;
    const text = String(source).replace(/\r/g, '').split('\n')[line - 1];
    return text === undefined ? null : text.trim().slice(0, 200);
}

/** "В строке 7" when the line is known, otherwise a neutral opener. */
export function atLine(line: number | null | undefined, fallback = 'В программе'): string {
    return typeof line === 'number' && line > 0 ? `В строке ${line}` : fallback;
}

/** Wraps a name in backticks so the renderer shows it as inline code. */
export function code(value: string): string {
    return `\`${value}\``;
}

/** A short dictionary entry: one pattern, a title and a sentence that opens with the place. Either may use the match. */
export function simpleEntry(id: string, test: RegExp, title: string | ((match: RegExpMatchArray) => string), sentence: string | ((match: RegExpMatchArray) => string), extra: { hint?: string; example?: string } = {}): DictionaryEntry {
    return { id, test, build: (match, { line }) => ({ title: typeof title === 'function' ? title(match) : title, message: `${atLine(line)} ${typeof sentence === 'function' ? sentence(match) : sentence}`, ...extra }) };
}

export type NoticeLevel = 'error' | 'warn' | 'info' | 'success';

/** A button inside a notice. Only actions the app can really perform exist here. */
export type NoticeAction =
    | { kind: 'show-line'; label: string; line: number; column?: number | null; message?: string }
    /** Opens learning mode; `lesson` (an academy lesson number) opens the mission that explains the matter. */
    | { kind: 'open-guide'; label: string; lesson?: number }
    /** Removes every object the student placed in the scene (the drone stays). */
    | { kind: 'clear-scene'; label: string }
    | { kind: 'open-autopilot-parameter'; label: string; parameter: string }
    | { kind: 'open-altitude-example'; label: string; language: 'python' | 'lua'; source: 'gnss' | 'barometer' };

export type NoticeText = {
    /** Up to ~6 words. */
    title: string;
    /** One or two sentences: what happened, why, what to do. Backticks mark inline code. */
    message: string;
    level: NoticeLevel;
    actions?: NoticeAction[];
};
