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
        expect(await screen.findByRole('heading', { level: 1, name: 'Aktivita' })).toBeDefined();
    });
    it('drills into groups, renders details as text and returns to the selected scope', async () => {
        const { client } = createInMemoryEngine({ capabilities, seed: { externalActions: [record] } });
        const { user, router } = renderWithProviders({ path: '/activity', engineApi: client });
        await screen.findByRole('heading', { level: 1, name: 'Activity' });
        await user.selectOptions(screen.getByLabelText('View'), 'task');
        await user.click(await screen.findByRole('link', { name: /letter/ }));
        await user.click(await screen.findByRole('link', { name: /Send email/ }));
        expect(await screen.findByText(record.content)).toBeDefined();
        expect(document.querySelector('img[src="x"]')).toBeNull();
        await user.click(screen.getByRole('link', { name: 'Back to activity' }));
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
        expect(screen.queryByRole('link', { name: 'Activity' })).toBeNull();
    });
});
