import { KNOWN_CAPABILITIES } from '@ptbk/engine-api';
import { DEFAULT_CAPABILITIES } from '@ptbk/engine-api/in-memory';
import { screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { createHomeEngine } from '../../testing/home-engine';
import { renderWithProviders } from '../../testing/render-with-providers';

const empty = { agents: [], chats: [], runs: [], tasks: [] };

describe('Home scheduler status', () => {
    it('shows the automatic next enquiry without any control to start it', async () => {
        const nextGoalAt = new Date(Date.now() + 120_000).toISOString();
        const engine = createHomeEngine({
            seed: { ...empty, schedulerStatus: { state: 'waiting-for-goals', nextGoalAt, nextTaskAt: null } },
        });
        renderWithProviders({ path: '/', engineApi: engine.client });
        const section = within(await screen.findByRole('region', { name: 'Working now' }));
        expect(await section.findByText('The engine is waiting for the next automatic goal enquiry.')).toBeDefined();
        expect(section.getByText('Next goal enquiry:')).toBeDefined();
        expect(section.queryAllByRole('button')).toHaveLength(0);
        expect(section.getByText(/in 2 minutes/).getAttribute('datetime')).toBe(nextGoalAt);
    });

    it('does not request the endpoint from an older engine', async () => {
        const engine = createHomeEngine({
            seed: empty,
            capabilities: DEFAULT_CAPABILITIES.filter(
                (capability) => capability !== KNOWN_CAPABILITIES.schedulerStatus,
            ),
        });
        const get = vi.fn((signal: AbortSignal) => engine.client.schedulerStatus.get(signal));
        renderWithProviders({ path: '/', engineApi: { ...engine.client, schedulerStatus: { get } } });
        const section = within(await screen.findByRole('region', { name: 'Working now' }));
        expect(await section.findByText('Nothing is running right now.')).toBeDefined();
        expect(get).not.toHaveBeenCalled();
    });
});
