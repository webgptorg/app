import { legacyEngineCopy } from '../../app/legacy-engine-copy';
import type { PatternCopy } from '../../app/legacy-engine-copy';
import { m } from '../../paraglide/messages';

const exact = new Map([
    ['An unterminated fenced block runs to the end of the document.', m.book_diagnostic_fence],
    ['The opening declaration must start at the beginning of the line.', m.book_diagnostic_header_indent],
]);
const patterns: readonly PatternCopy[] = [
    [
        /^Unknown commitment (`[^`]+`); it is preserved but has no effect\.$/u,
        ([, keyword = '']) => m.book_diagnostic_unknown_commitment({ keyword }),
    ],
    [
        /^A Book defines exactly one entity; this second (`[^`]+`) declaration is invalid\.$/u,
        ([, keyword = '']) => m.book_diagnostic_multiple_entities({ keyword }),
    ],
    [
        /^(`[^`]+`) needs the entity's name on the same line, e\.g\. (`[^`]+`)\.$/u,
        ([, keyword = '', example = '']) => m.book_diagnostic_name_required({ keyword, example }),
    ],
    [
        /^A Book must start with `AGENT <name>`, `TASK <name>` or `CHAT <name>`, not (`[^`]+`)\.$/u,
        ([, keyword = '']) => m.book_diagnostic_wrong_header({ keyword }),
    ],
];

export function bookDiagnosticCopy(text: string): string {
    return legacyEngineCopy(text, exact, patterns);
}
