import { describe, expect, it } from 'vitest';
import { ProblemDetails, REGISTRATION_ERROR_CODE, SuspensionReason, TolerantProblemDetails } from './problem';

const problem = {
    type: 'https://ptbk.io/problems/invalid-link-code',
    title: 'Invalid link code',
    status: 401,
    code: REGISTRATION_ERROR_CODE.invalidLinkCode,
};

describe('ProblemDetails', () => {
    it('accepts a problem with and without the optional members', () => {
        expect(ProblemDetails.parse(problem)).toEqual(problem);
        const stale = { ...problem, code: 'stale-timestamp', detail: 'Clock skew', serverTime: '2026-10-16T12:00:00Z' };
        expect(ProblemDetails.parse(stale)).toEqual(stale);
    });

    it.each([
        ['an unknown member', { ...problem, stack: 'Error: at …' }],
        ['a 2xx status', { ...problem, status: 200 }],
        ['a fractional status', { ...problem, status: 401.5 }],
        ['an uppercase code', { ...problem, code: 'Invalid-Link-Code' }],
        ['a code with a trailing hyphen', { ...problem, code: 'invalid-' }],
        ['a 65-character code', { ...problem, code: 'a'.repeat(65) }],
        ['an empty title', { ...problem, title: '' }],
        ['a non-UTC serverTime', { ...problem, serverTime: '2026-10-16T12:00:00+02:00' }],
        ['a missing code', { type: problem.type, title: problem.title, status: problem.status }],
        ['an unknown reason', { ...problem, code: 'engine-suspended', reason: 'deleted' }],
    ])('rejects %s', (_, value) => {
        expect(ProblemDetails.safeParse(value).success).toBe(false);
    });

    it('carries why an engine is refused (ADR 0028), and an old engine strips it', () => {
        const removed = { ...problem, status: 403, code: 'engine-suspended', reason: 'removed' };
        expect(ProblemDetails.parse(removed)).toEqual(removed);
        expect(ProblemDetails.parse({ ...removed, reason: 'suspended' }).reason).toBe('suspended');
        expect(TolerantProblemDetails.parse({ ...removed, later: 1 })).toEqual(removed);
        expect(SuspensionReason.options).toEqual(['removed', 'suspended']);
    });

    it('reads an unknown reason as absent on the engine, keeping the code, and refuses it on the dashboard', () => {
        const later = { ...problem, status: 403, code: 'engine-suspended', reason: 'archived' };
        const parsed = TolerantProblemDetails.parse(later);
        expect(parsed.code).toBe('engine-suspended');
        expect(parsed.reason).toBeUndefined();
        expect(ProblemDetails.safeParse(later).success).toBe(false);
    });

    it('lists the registration codes', () => {
        expect(Object.values(REGISTRATION_ERROR_CODE)).toEqual([
            'invalid-link-code',
            'engine-exists',
            'engine-suspended',
            'engine-limit',
            'bad-signature',
            'not-entitled',
            'rate-limited',
        ]);
        for (const code of Object.values(REGISTRATION_ERROR_CODE)) {
            expect(ProblemDetails.safeParse({ ...problem, code }).success).toBe(true);
        }
    });
});

describe('TolerantProblemDetails', () => {
    it('strips unknown members', () => {
        expect(TolerantProblemDetails.parse({ ...problem, retryAfter: 30 })).toEqual(problem);
    });

    it.each([
        [403, REGISTRATION_ERROR_CODE.notEntitled],
        [429, REGISTRATION_ERROR_CODE.rateLimited],
        [409, 'a-code-added-later'],
    ])('reads a %i %s problem as sent', (status, code) => {
        expect(TolerantProblemDetails.parse({ ...problem, status, code })).toEqual({ ...problem, status, code });
    });

    it('still validates known members', () => {
        expect(TolerantProblemDetails.safeParse({ ...problem, status: 200, extra: true }).success).toBe(false);
        expect(TolerantProblemDetails.safeParse({ ...problem, serverTime: 'yesterday' }).success).toBe(false);
    });
});
