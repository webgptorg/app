import { describe, expect, it } from 'vitest';

import { suggestOwnerDisplayName } from './owner-display-name';

describe('the first-owner name hint', () => {
    it.each([
        ['pavol@example.test', 'Pavol'],
        ['pavol.hejny+project@example.test', 'Pavol Hejny'],
        ['žižka@example.test', 'Žižka'],
        ['info@example.test', undefined],
        ['no-reply@example.test', undefined],
        ['handle123@example.test', undefined],
    ])('suggests a name from %s without forwarding the address', (email, expected) => {
        expect(suggestOwnerDisplayName({ email, emailVerifiedAt: 1 })).toBe(expected);
    });

    it('ignores a handle too long for the profile contract', () => {
        expect(
            suggestOwnerDisplayName({ email: `${'x'.repeat(257)}@example.test`, emailVerifiedAt: 1 }),
        ).toBeUndefined();
    });

    it('does not use an absent or unverified account', () => {
        expect(suggestOwnerDisplayName(null)).toBeUndefined();
        expect(suggestOwnerDisplayName({ email: 'pavol@example.test', emailVerifiedAt: null })).toBeUndefined();
    });
});
