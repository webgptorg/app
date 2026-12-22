import { describe, expect, it } from 'vitest';

import { authLabel, problemLabel, statusLabel, statusTone } from './ai-tool-labels';

const STATUSES = [
    'signed-in',
    'needs-sign-in',
    'error',
    'not-installed',
    'not-configured',
    'disabled',
    'unknown',
] as const;
const PROBLEMS = [
    'sign-in-expired',
    'not-signed-in',
    'key-rejected',
    'quota-exceeded',
    'provider-unavailable',
    'check-failed',
    'unknown',
    'not-installed',
] as const;

describe('AI tool labels', () => {
    it('gives every status a tone and its own label', () => {
        expect(STATUSES.map(statusTone)).toEqual([
            'success',
            'danger',
            'warning',
            'neutral',
            'neutral',
            'neutral',
            'neutral',
        ]);
        expect(new Set(STATUSES.map(statusLabel)).size).toBe(STATUSES.length);
    });

    it('words every problem, reading an unknown one as a failed check', () => {
        const labels = PROBLEMS.map(problemLabel);
        expect(labels.every((label) => label.length > 0)).toBe(true);
        expect(problemLabel('unknown')).toBe(problemLabel('check-failed'));
        expect(new Set(labels).size).toBe(PROBLEMS.length - 1);
    });

    it('says how a tool signs in, and nothing when that is unknown or missing', () => {
        expect(authLabel(null)).toBeNull();
        expect(authLabel({ method: 'unknown', account: null })).toBeNull();
        expect(authLabel({ method: 'api-key', account: null })).toBe('Uses an API key');
        expect(authLabel({ method: 'account', account: null })).not.toBe(
            authLabel({ method: 'account', account: 'Claude Max' }),
        );
        expect(authLabel({ method: 'account', account: 'Claude Max' })).toBe('Signed in as Claude Max');
    });
});
