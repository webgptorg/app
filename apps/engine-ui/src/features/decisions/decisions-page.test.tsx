import { KNOWN_CAPABILITIES, OWNER_PERMISSIONS, type Decision } from '@ptbk/engine-api';
import { createInMemoryEngine, DEFAULT_CAPABILITIES } from '@ptbk/engine-api/in-memory';
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../testing/render-with-providers';

const pending: Decision = {
    name: 'Missing proof',
    revision: '0'.repeat(64),
    path: 'decisions/proof.book',
    createdAt: '2026-12-27T12:00:00Z',
    agents: ['Accounting'],
    tasks: ['Filing'],
    chats: [],
    activities: [],
    summary: 'Which route?',
    context: 'Full context',
    options: [{ key: 'wait', label: 'Wait', detail: 'No external effect yet' }],
    multiple: false,
    impact: 4,
    impactReason: 'Material',
    status: 'pending',
    history: [],
};
const capabilities = [...DEFAULT_CAPABILITIES, KNOWN_CAPABILITIES.decisions];
const PENDING_PATH = '/decisions?name=Missing%20proof';

describe('decision board', () => {
    it('shows the pending count, expandable evidence and future preference, and moves an answer to history', async () => {
        const { client } = createInMemoryEngine({
            capabilities: [...DEFAULT_CAPABILITIES, KNOWN_CAPABILITIES.decisions],
            seed: { decisions: [pending] },
        });
        const { user } = renderWithProviders({ path: '/decisions', engineApi: client, locale: 'en' });
        expect(await screen.findByRole('heading', { name: 'Decisions (1)' })).toBeDefined();
        expect(
            screen.getByRole<HTMLInputElement>('checkbox', { name: 'Apply this decision in the future' }).checked,
        ).toBe(true);
        await user.click(screen.getByText('More information', { exact: true }));
        expect(screen.getByText('Full context').closest('details')?.open).toBe(true);
        await user.click(screen.getByRole('radio', { name: /Wait/ }));
        await user.click(screen.getByRole('button', { name: 'Confirm decision' }));
        expect(await screen.findByRole('heading', { name: 'Decisions (0)' })).toBeDefined();
        await user.click(screen.getByRole('button', { name: 'History' }));
        expect(await screen.findByRole('heading', { name: 'Missing proof' })).toBeDefined();
        expect(screen.getByText(/answered/)).toBeDefined();
    });
    it('opens a specific decision from a work link, including in history', async () => {
        const { client } = createInMemoryEngine({
            capabilities: [...DEFAULT_CAPABILITIES, KNOWN_CAPABILITIES.decisions],
            seed: { decisions: [pending, { ...pending, name: 'Previous decision', status: 'answered' }] },
        });
        const { user } = renderWithProviders({
            path: '/decisions?name=Previous%20decision',
            engineApi: client,
            locale: 'en',
        });
        expect(await screen.findByRole('heading', { name: 'Previous decision' })).toBeDefined();
        expect(screen.queryByRole('heading', { name: 'Missing proof' })).toBeNull();
        await user.click(screen.getByRole('link', { name: 'Pending decisions' }));
        expect(await screen.findByRole('heading', { name: 'Missing proof' })).toBeDefined();
    });
    it('takes a custom answer with a rule, then revokes, reopens, comments on, defers and archives it', async () => {
        const { client } = createInMemoryEngine({ capabilities, seed: { decisions: [pending] } });
        const { user } = renderWithProviders({ path: PENDING_PATH, engineApi: client, locale: 'en' });
        await user.type(await screen.findByRole('textbox', { name: 'Other answer' }), 'Ask the bank');
        await user.type(screen.getByRole('textbox', { name: 'Optional explicit future rule' }), 'Always ask first');
        await user.click(screen.getByRole('button', { name: 'Confirm decision' }));

        await user.click(await screen.findByRole('button', { name: 'Revoke' }));
        expect(screen.getByText('Ask the bank')).toBeDefined();
        expect(screen.getByText('Always ask first')).toBeDefined();
        await user.click(await screen.findByRole('button', { name: 'Reopen' }));

        await user.type(await screen.findByRole('textbox', { name: 'Comment' }), 'Waiting for the statement');
        await user.click(screen.getByRole('button', { name: 'Comment' }));
        expect(await screen.findByText('Waiting for the statement', { selector: 'div' })).toBeDefined();
        await user.click(screen.getByRole('button', { name: 'Defer' }));
        expect(await screen.findByText(/· defer$/)).toBeDefined();

        await user.click(screen.getByRole('checkbox', { name: 'Apply this decision in the future' }));
        expect(screen.queryByRole('textbox', { name: 'Optional explicit future rule' })).toBeNull();
        await user.click(screen.getByRole('radio', { name: /Wait/ }));
        await user.click(screen.getByRole('button', { name: 'Confirm decision' }));
        await user.click(await screen.findByRole('button', { name: 'Archive' }));

        // An archived decision offers nothing but reopening.
        await user.click(await screen.findByRole('button', { name: 'Reopen' }));
        expect(await screen.findByRole('heading', { name: 'Decisions (1)' })).toBeDefined();
        const saved = await client.decisions.list(AbortSignal.timeout(1000));
        const history = saved.kind === 'ok' ? (saved.data.items[0]?.history ?? []) : [];
        expect(history.map(({ kind }) => kind)).toEqual([
            'answer',
            'revoke',
            'reopen',
            'comment',
            'defer',
            'answer',
            'archive',
            'reopen',
        ]);
        expect(history[5]?.future).toBe(false);
    });
    it('toggles several choices and shows the recommendation and linked work', async () => {
        const { client } = createInMemoryEngine({
            capabilities,
            seed: {
                decisions: [
                    {
                        ...pending,
                        multiple: true,
                        impact: null,
                        recommendation: 'Take both',
                        chats: ['chat-1'],
                        activities: ['Bank transfer'],
                        options: [...pending.options, { key: 'send', label: 'Send', detail: 'Files it today' }],
                    },
                ],
            },
        });
        const { user } = renderWithProviders({ path: PENDING_PATH, engineApi: client, locale: 'en' });
        expect(await screen.findByText('Take both')).toBeDefined();
        expect(screen.getByText(/Impact: Unknown/)).toBeDefined();
        expect(screen.getByText(/Bank transfer/)).toBeDefined();
        expect(screen.getByRole('link', { name: 'chat-1' }).getAttribute('href')).toBe('/chats/chat-1');
        expect(screen.getByRole('link', { name: 'Filing' }).getAttribute('href')).toContain('/tasks?q=Filing');
        const wait = screen.getByRole<HTMLInputElement>('checkbox', { name: /Wait/ });
        await user.click(wait);
        await user.click(screen.getByRole('checkbox', { name: /Send/ }));
        await user.click(wait);
        expect(wait.checked).toBe(false);
        await user.click(wait);
        await user.click(screen.getByRole('button', { name: 'Confirm decision' }));
        expect(await screen.findByText('Send, Wait')).toBeDefined();
    });
    it('lets a member without chat write or task access read a decision, but not answer it', async () => {
        const { client } = createInMemoryEngine({
            capabilities,
            seed: { decisions: [pending] },
            member: {
                role: 'member',
                permissions: OWNER_PERMISSIONS.filter(
                    (permission) => permission !== 'chats.write' && permission !== 'tasks.read',
                ),
            },
        });
        renderWithProviders({ path: PENDING_PATH, engineApi: client, locale: 'en' });
        expect(await screen.findByText('Which route?')).toBeDefined();
        expect(screen.getByText('Filing')).toBeDefined();
        expect(screen.queryByRole('link', { name: 'Filing' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Confirm decision' })).toBeNull();
    });
    it('reports an answer that did not reach the engine', async () => {
        const { client } = createInMemoryEngine({ capabilities, seed: { decisions: [pending] } });
        const { user } = renderWithProviders({ path: PENDING_PATH, engineApi: client, locale: 'en' });
        await user.click(await screen.findByRole('radio', { name: /Wait/ }));
        vi.spyOn(client.decisions, 'mutate').mockRejectedValueOnce(new Error('connection lost'));
        await user.click(screen.getByRole('button', { name: 'Confirm decision' }));
        expect((await screen.findByRole('alert')).textContent).toContain('connection lost');
    });
    it('links a chat to its own decisions only', async () => {
        const { client } = createInMemoryEngine({
            capabilities,
            seed: {
                chats: [{ id: 'chat-1', title: 'Filing', createdAt: '2026-10-01T00:00:00.000Z', entries: [] }],
                decisions: [
                    { ...pending, chats: ['chat-1'] },
                    { ...pending, name: 'Unrelated', summary: 'Another question?' },
                ],
            },
        });
        renderWithProviders({ path: '/chats/chat-1', engineApi: client, locale: 'en' });
        const link = await screen.findByRole('link', { name: 'Which route?' });
        expect(link.getAttribute('href')).toMatch(/^\/decisions\?name=Missing/);
        expect(screen.queryByRole('link', { name: 'Another question?' })).toBeNull();
    });
});
