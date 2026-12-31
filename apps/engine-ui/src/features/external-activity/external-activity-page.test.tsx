import { KNOWN_CAPABILITIES, OWNER_PERMISSIONS } from '@ptbk/engine-api';
import { createInMemoryEngine, DEFAULT_CAPABILITIES } from '@ptbk/engine-api/in-memory';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { renderWithProviders } from '../../testing/render-with-providers';

const capabilities = [...DEFAULT_CAPABILITIES, KNOWN_CAPABILITIES.externalActivity];
const record = {
    summary: {
        path: 'actions/letter/sent.md',
        task: 'letter',
        taskName: 'Contact customer',
        operation: 'Send email',
        service: 'Mail',
        outcome: 'success',
        impact: 2,
        agent: 'Ada',
        at: '2026-12-23T12:00:00Z',
    },
    content: '<img src=x onerror=alert(1)>',
    links: {},
    methodology: [],
};

describe('external activity page', () => {
    it('links from the empty home preview and supports Czech navigation', async () => {
        const { client } = createInMemoryEngine({ capabilities });
        const { user } = renderWithProviders({ path: '/', engineApi: client, locale: 'cs' });
        const recent = await screen.findByRole('region', { name: 'Nedávná aktivita' });
        await within(recent).findByText('Zatím žádná zaznamenaná externí aktivita');
        await user.click(within(recent).getByRole('link', { name: 'Veškerá aktivita' }));
        expect(await screen.findByRole('heading', { level: 1, name: 'Externí aktivita' })).toBeDefined();
    });
    it('drills into groups, renders details as text and returns to the selected scope', async () => {
        const { client } = createInMemoryEngine({ capabilities, seed: { externalActions: [record] } });
        const { user, router } = renderWithProviders({ path: '/activity', engineApi: client });
        await screen.findByRole('heading', { level: 1, name: 'External Activity' });
        await user.selectOptions(screen.getByLabelText('View'), 'task');
        await user.click(await screen.findByRole('link', { name: /letter/ }));
        await user.click(await screen.findByRole('link', { name: /Send email/ }));
        expect(await screen.findByText(record.content)).toBeDefined();
        expect(document.querySelector('img[src="x"]')).toBeNull();
        await user.click(screen.getByRole('link', { name: 'Back to external activity' }));
        expect(await screen.findByRole('link', { name: /Send email/ })).toBeDefined();
        expect(router.state.location.search).toMatchObject({ grouping: 'task', task: 'letter' });
    });
    it('hides the page and blocks direct navigation without project management permission', async () => {
        const { client } = createInMemoryEngine({
            capabilities,
            member: { role: 'member', permissions: OWNER_PERMISSIONS.filter((p) => p !== 'settings.manage') },
        });
        renderWithProviders({ path: '/activity', engineApi: client });
        expect(await screen.findByRole('heading', { level: 1, name: /access/i })).toBeDefined();
        expect(screen.queryByRole('link', { name: 'External Activity' })).toBeNull();
    });
});

describe('planned external activity cards', () => {
    const cards = [...capabilities, KNOWN_CAPABILITIES.externalActivityCards];
    const planned = {
        ...record,
        summary: {
            ...record.summary,
            outcome: 'planned',
            impact: 0,
            account: 'sales@example.test',
            target: 'client@example.test',
            brief: 'Send a proposal from sales@example.test to client@example.test.',
        },
        brief: 'Send a proposal from sales@example.test to client@example.test.',
        intendedContent: 'Subject: Proposal\nHello client',
        execution: '',
    };
    it('shows low-impact plans, with immutable brief and no invented execution', async () => {
        const { client } = createInMemoryEngine({ capabilities: cards, seed: { externalActions: [planned] } });
        const { user } = renderWithProviders({ path: '/activity', engineApi: client });
        await user.selectOptions(await screen.findByLabelText('Status'), 'planned');
        await user.click(await screen.findByRole('link', { name: /Send email/ }));
        const intent = await screen.findByRole('region', { name: 'Intended effect' });
        expect(within(intent).getByText(planned.brief)).toBeDefined();
        expect(within(intent).getByText('sales@example.test')).toBeDefined();
        expect(within(intent).getByText('client@example.test')).toBeDefined();
        const execution = screen.getByRole('region', { name: 'Execution history' });
        expect(within(execution).getByText('No execution attempt has been recorded yet.')).toBeDefined();
        expect(screen.getByText('Planned')).toBeDefined();
    });
    it('shows the methods and observed attempts separately from the intended effect', async () => {
        const done = {
            ...planned,
            summary: { ...planned.summary, outcome: 'success', impact: 2 },
            execution: 'Attempt 1: connector failed\nAttempt 2: browser succeeded',
        };
        const { client } = createInMemoryEngine({ capabilities: cards, seed: { externalActions: [done] } });
        const { user } = renderWithProviders({ path: '/activity', engineApi: client });
        await user.click(await screen.findByRole('link', { name: /Send email/ }));
        const intent = await screen.findByRole('region', { name: 'Intended effect' });
        expect(within(intent).queryByText(/connector failed/)).toBeNull();
        expect(
            within(screen.getByRole('region', { name: 'Execution history' })).getByText(/connector failed/),
        ).toBeDefined();
    });
    it('does not send new status filters to an older engine', async () => {
        const { client } = createInMemoryEngine({ capabilities, seed: { externalActions: [record] } });
        renderWithProviders({ path: '/activity?outcome=planned', engineApi: client });
        expect(await screen.findByRole('link', { name: /Send email/ })).toBeDefined();
        expect(screen.queryByRole('option', { name: 'Planned' })).toBeNull();
    });
});
