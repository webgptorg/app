import { getLocale } from '../paraglide/runtime';

export type ExactCopy = ReadonlyMap<string, () => string>;
export type PatternCopy = readonly [pattern: RegExp, format: (match: RegExpExecArray) => string];

/**
 * The current engine sometimes sends prose instead of a display code. Translate only known system templates.
 * The original value remains authoritative for actions, and unfamiliar engines can still supply readable text.
 */
export function legacyEngineCopy(text: string, exact: ExactCopy, patterns: readonly PatternCopy[] = []): string {
    if (getLocale() !== 'cs') return text;
    const message = exact.get(text);
    if (message !== undefined) return message();
    for (const [pattern, format] of patterns) {
        const match = pattern.exec(text);
        if (match !== null) return format(match);
    }
    return text;
}
