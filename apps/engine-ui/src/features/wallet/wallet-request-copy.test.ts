import { WalletRequest } from '@ptbk/engine-api';
import { describe, expect, it } from 'vitest';

import { walletRequestHeadline } from './wallet-request-copy';

const request = WalletRequest.parse({
    id: 'login-wait',
    origin: 'https://example.test',
    account: null,
    problem: 'missing',
    fields: [],
    recordId: null,
    reason: 'File the report',
    tasks: [],
    agents: ['Ada'],
    requests: 1,
    createdAt: '2026-09-30T10:00:00Z',
    seenAt: null,
    step: 0,
});

describe('Wallet request headlines', () => {
    it.each([
        ['missing', 'Ada needs a login for example.test'],
        ['rejected', 'Ada needs help signing in to example.test'],
        ['locked', 'Ada needs the Wallet unlocked to sign in to example.test'],
        ['code', 'Ada needs a one-time code for example.test'],
        ['field', 'Ada needs more sign-in details for example.test'],
        ['unknown', 'Ada needs a login for example.test'],
    ] as const)('labels the %s step in the same way on Home and in the Wallet', (problem, expected) => {
        expect(walletRequestHeadline({ ...request, problem })).toBe(expected);
    });

    it('names the system agent when there is no person or project agent on the request', () => {
        expect(walletRequestHeadline({ ...request, agents: [] })).toBe('Fixer needs a login for example.test');
    });
});
