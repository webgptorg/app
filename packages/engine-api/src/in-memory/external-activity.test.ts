import { describe, expect, it } from 'vitest';

import { KNOWN_CAPABILITIES } from '../capabilities/capability';
import { ExternalActivityPath, ExternalActivityQuery } from '../capabilities/external-activity';
import { createInMemoryEngine, DEFAULT_CAPABILITIES } from '../in-memory-client';
import { OWNER_PERMISSIONS } from '../permissions';

const signal = () => AbortSignal.timeout(1000);
const at = '2026-12-23T12:00:00Z';
const path = 'actions/newsletter/01.md';
const externalActions = [
    {
        summary: {
            path,
            task: 'newsletter',
            operation: 'Send newsletter',
            outcome: 'success',
            impact: 0,
            group: 'campaign',
            agent: 'Ada',
            at,
        },
        content: '# Sent',
        links: {},
        methodology: [],
    },
    ...Array.from({ length: 9 }, (_, i) => ({
        summary: {
            path: `actions/newsletter/${String(i + 2)}.md`,
            task: 'newsletter',
            operation: 'Send mail',
            outcome: 'failed',
            impact: 0,
            group: 'campaign',
            agent: 'Ada',
            at,
        },
        content: '# Attempt',
        links: {},
        methodology: [],
    })),
];
const capabilities = [...DEFAULT_CAPABILITIES, KNOWN_CAPABILITIES.externalActivity];

describe('external-activity@1', () => {
    it('validates bounded requests and both kinds of record paths', () => {
        expect(ExternalActivityPath.safeParse(path).success).toBe(true);
        expect(ExternalActivityPath.safeParse('actions/task/01.book').success).toBe(true);
        expect(ExternalActivityPath.safeParse('actions/.engine/setup/01.book').success).toBe(true);
        expect(ExternalActivityPath.safeParse('actions/.engine/setup/01.md').success).toBe(true);
        for (const invalid of [
            '../secret.md',
            'actions/../secret.md',
            'actions/.methodology/secret.md',
            'actions/task/../secret.md',
            'actions/task/../secret.book',
            'actions/.methodology/secret.book',
            'actions/task\\secret.md',
        ])
            expect(ExternalActivityPath.safeParse(invalid).success).toBe(false);
        expect(ExternalActivityQuery.safeParse({ limit: 101 }).success).toBe(false);
        expect(ExternalActivityQuery.safeParse({ grouping: 'random' }).success).toBe(false);
        expect(ExternalActivityQuery.safeParse({ unknown: true }).success).toBe(false);
    });
    it('groups, filters, pages and opens records without dropping low-impact group members', async () => {
        const { client } = createInMemoryEngine({
            capabilities,
            seed: { externalActions },
            clock: { now: () => new Date(at) },
        });
        expect(await client.externalActivity.list({}, signal())).toMatchObject({
            kind: 'ok',
            data: { rows: [{ kind: 'batch', totals: { count: 10, impact: 1 } }] },
        });
        expect(await client.externalActivity.list({ batch: 'campaign', limit: 3, offset: 3 }, signal())).toMatchObject({
            kind: 'ok',
            data: { totalRows: 10, hidden: 0, rows: [expect.anything(), expect.anything(), expect.anything()] },
        });
        expect(await client.externalActivity.list({ grouping: 'ungrouped' }, signal())).toMatchObject({
            kind: 'ok',
            data: { totalRows: 0, hidden: 10 },
        });
        expect(
            await client.externalActivity.list({ grouping: 'task', showAll: 'true', outcome: 'failed' }, signal()),
        ).toMatchObject({ kind: 'ok', data: { totalRows: 1, totals: { count: 9, filtered: true, unfiltered: 10 } } });
        expect(
            await client.externalActivity.list({ grouping: 'agent', showAll: 'true', sort: 'impact' }, signal()),
        ).toMatchObject({ kind: 'ok', data: { rows: [{ kind: 'agent' }] } });
        expect(await client.externalActivity.detail(path, signal())).toMatchObject({
            kind: 'ok',
            data: { content: '# Sent' },
        });
        expect(await client.externalActivity.detail('actions/no/missing.md', signal())).toMatchObject({
            kind: 'problem',
            problem: { code: 'not-found' },
        });
    });
    it('does not expose project-wide history without the capability or permission', async () => {
        const missing = createInMemoryEngine({ capabilities: DEFAULT_CAPABILITIES, seed: { externalActions } }).client;
        expect(await missing.externalActivity.list({}, signal())).toMatchObject({
            kind: 'problem',
            problem: { code: 'capability-not-supported' },
        });
        const restricted = createInMemoryEngine({
            capabilities,
            seed: { externalActions },
            member: {
                role: 'member',
                permissions: OWNER_PERMISSIONS.filter((permission) => permission !== 'settings.manage'),
            },
        }).client;
        expect(await restricted.externalActivity.list({}, signal())).toMatchObject({
            kind: 'problem',
            problem: { code: 'forbidden' },
        });
        expect(await restricted.externalActivity.detail(path, signal())).toMatchObject({
            kind: 'problem',
            problem: { code: 'forbidden' },
        });
    });
});

describe('planned external activity cards', () => {
    it('exposes an immutable brief separately from execution and does not hide low-impact plans', async () => {
        const path = 'actions/letter/planned.md';
        const summary = {
            path,
            task: 'letter',
            operation: 'Send email',
            service: 'Mail',
            account: 'sales@example.test',
            target: 'client@example.test',
            outcome: 'planned',
            impact: 0,
            brief: 'Send a proposal to the client.',
            attempts: 0,
        };
        const card = {
            summary,
            brief: summary.brief,
            intendedContent: 'Subject: Proposal',
            execution: '',
            content: '# Plan',
            links: {},
            methodology: [],
        };
        const { client } = createInMemoryEngine({
            capabilities: [...capabilities, KNOWN_CAPABILITIES.externalActivityCards],
            seed: { externalActions: [card] },
        });
        expect(await client.externalActivity.list({ outcome: 'planned' }, signal())).toMatchObject({
            kind: 'ok',
            data: { rows: [{ action: summary }] },
        });
        expect(await client.externalActivity.detail(path, signal())).toMatchObject({ kind: 'ok', data: card });
    });
});
