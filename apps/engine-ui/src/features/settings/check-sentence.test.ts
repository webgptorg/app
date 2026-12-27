import type { ReadUiUpdateCheck } from '@ptbk/engine-api';
import type { useLocale } from '@ptbk/ui';
import { describe, expect, it } from 'vitest';

import { checkSentence } from './ui-updates';

const locale = { formatDateTime: () => 'Dec 24, 12:00' } as unknown as ReturnType<typeof useLocale>;

function check(fields: Partial<Record<keyof ReadUiUpdateCheck, unknown>>): ReadUiUpdateCheck {
    return {
        at: '2026-12-24T12:00:00Z',
        outcome: 'up-to-date',
        version: null,
        reason: null,
        revocationReason: null,
        eligibleAt: null,
        ...fields,
    } as unknown as ReadUiUpdateCheck;
}

describe('checkSentence', () => {
    it('says each outcome in plain words', () => {
        const sentences = [
            checkSentence(check({ outcome: 'up-to-date' }), locale),
            checkSentence(check({ outcome: 'installed', version: '1.1.0' }), locale),
            checkSentence(check({ outcome: 'installed' }), locale),
            checkSentence(check({ outcome: 'unavailable' }), locale),
            checkSentence(check({ outcome: 'unknown' }), locale),
        ];
        for (const sentence of sentences) expect(sentence).not.toBe('');
        expect(sentences[1]).toContain('1.1.0');
        expect(new Set(sentences).size).toBe(sentences.length);
    });

    it('names when a waiting release becomes eligible', () => {
        const waiting = check({
            outcome: 'refused',
            version: '1.1.0',
            reason: 'delay-not-elapsed',
            eligibleAt: '2026-12-24T12:00:00Z',
        });
        expect(checkSentence(waiting, locale)).toContain('Dec 24, 12:00');
    });

    it('gives a refusal its reason, or says the reason is unknown', () => {
        const noTime = checkSentence(
            check({ outcome: 'refused', version: '1.1.0', reason: 'delay-not-elapsed' }),
            locale,
        );
        const unknown = checkSentence(check({ outcome: 'refused', version: '1.1.0' }), locale);
        expect(noTime).toContain('1.1.0');
        expect(noTime).not.toContain('Dec 24');
        expect(unknown).not.toBe(noTime);
    });
});
