import { KNOWN_CAPABILITIES, type Decision } from '@ptbk/engine-api';
import { createInMemoryEngine, DEFAULT_CAPABILITIES } from '@ptbk/engine-api/in-memory';
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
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
describe('decision board', () => {
    it('shows the pending count, expandable evidence and future preference, and moves an answer to history', async () => {
        const { client } = createInMemoryEngine({
            capabilities: [...DEFAULT_CAPABILITIES, KNOWN_CAPABILITIES.decisions],
            seed: { decisions: [pending] },
        });
        const { user } = renderWithProviders({ path: '/decisions', engineApi: client, locale: 'en' });
        expect(await screen.findByRole('heading', { name: 'Decisions (1)' })).toBeDefined();
        expect(
            (screen.getByRole('checkbox', { name: 'Apply this decision in the future' }) as HTMLInputElement).checked,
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
});
