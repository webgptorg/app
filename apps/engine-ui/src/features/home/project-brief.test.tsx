import { KNOWN_CAPABILITIES, PERMISSIONS } from '@ptbk/engine-api';
import { createDemoSeed, DEFAULT_CAPABILITIES } from '@ptbk/engine-api/in-memory';
import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { createHomeEngine } from '../../testing/home-engine';
import { renderWithProviders } from '../../testing/render-with-providers';
import { problemResponse, TEST_NOW } from '../../testing/test-engine-api';
import { homeKeys } from './home-keys';

const at = '2026-10-01T13:39:00+02:00';
const text = [
    '**Ready for review.**',
    '',
    '- {Ada} and {Research Lead} are on it.',
    '- {Ship billing v2 — 2026-10-30 09:00:00} and {Review the billing PR}.',
    '- {Unresolved}.',
    '',
    '| Work | State |',
    '| --- | --- |',
    '| Review | Open |',
].join('\n');
const brief = { at, text };
const demo = createDemoSeed(TEST_NOW);

function seed() {
    return {
        ...demo,
        agents: [
            ...(demo.agents ?? []),
            { id: 'agent-research-lead', source: 'Research Lead\nPERSONA Leads research' },
        ],
        projectBrief: { brief, generating: false },
    };
}

async function bubble() {
    return within(await screen.findByRole('region', { name: 'Project brief' }));
}

describe('Chatter project brief on Home', { timeout: 20_000 }, () => {
    it('replaces the guide with the saved Markdown and links only known Book entities', async () => {
        renderWithProviders({ engineApi: createHomeEngine({ seed: seed() }).client });
        const view = await bubble();
        expect((await view.findByText('Ready for review.')).tagName).toBe('STRONG');
        expect(view.getAllByRole('listitem')).toHaveLength(3);
        expect(view.getByRole('cell', { name: 'Open' })).toBeDefined();
        expect((await view.findByRole('link', { name: 'Ada' })).getAttribute('href')).toBe('/agents/agent-ada');
        expect((await view.findByRole('link', { name: 'Research Lead' })).getAttribute('href')).toBe(
            '/agents/agent-research-lead',
        );
        expect((await view.findByRole('link', { name: 'Ship billing v2' })).getAttribute('href')).toBe(
            '/tasks/task-ship-billing',
        );
        expect((await view.findByRole('link', { name: 'Review the billing PR' })).getAttribute('href')).toBe(
            '/chats/chat-ada-1',
        );
        expect(view.getByText('{Unresolved}.')).toBeDefined();
        expect(document.querySelector('[data-home-guide]')).toBeNull();
    });

    it('keeps the previous brief while Refresh runs and picks up the next saved brief without a reload', async () => {
        const engine = createHomeEngine({ seed: seed() });
        const refresh = vi.spyOn({ ...engine.client.projectBrief }, 'refresh');
        const { user } = renderWithProviders({
            engineApi: { ...engine.client, projectBrief: { ...engine.client.projectBrief, refresh } },
        });
        const view = await bubble();
        const button = view.getByRole<HTMLButtonElement>('button', { name: 'Refresh brief' });
        await user.click(button);
        expect(await view.findByText('Chatter is updating the brief…')).toBeDefined();
        expect(await view.findByText('Ready for review.')).toBeDefined();
        expect(button.disabled).toBe(true);
        expect(refresh).toHaveBeenCalledTimes(1);

        engine.controller.setProjectBrief({
            brief: { at: '2026-10-01T13:42:00+02:00', text: 'Ready to deploy.' },
            generating: false,
        });
        expect(await view.findByText('Ready to deploy.')).toBeDefined();
        expect(button.disabled).toBe(false);
    });

    it('acknowledges a queued refresh without clearing the current brief', async () => {
        const engine = createHomeEngine({ seed: seed() });
        const { user } = renderWithProviders({
            engineApi: {
                ...engine.client,
                projectBrief: {
                    ...engine.client.projectBrief,
                    refresh: () => Promise.resolve({ kind: 'ok', data: { accepted: true } }),
                },
            },
        });
        const view = await bubble();
        await user.click(view.getByRole('button', { name: 'Refresh brief' }));
        expect(await screen.findByText('Brief refresh requested.')).toBeDefined();
        expect(await view.findByText('Ready for review.')).toBeDefined();
    });

    it('opens the chat the engine seeded from the exact timestamp that Home was showing', async () => {
        const engine = createHomeEngine({ seed: seed() });
        const discuss = vi.spyOn({ ...engine.client.projectBrief }, 'discuss');
        const { user, router } = renderWithProviders({
            engineApi: { ...engine.client, projectBrief: { ...engine.client.projectBrief, discuss } },
        });
        await user.click((await bubble()).getByRole('button', { name: 'Discuss with Chatter' }));
        expect(discuss).toHaveBeenCalledExactlyOnceWith({ at }, expect.any(AbortSignal));
        await waitFor(() => {
            expect(router.state.location.pathname).toMatch(/^\/chats\//);
        });
        expect(await screen.findByText('Ready for review.')).toBeDefined();
    });

    it.each(['capability', 'permission'] as const)(
        'leaves the guide in place without the %s or fetching a brief',
        async (missing) => {
            const engine = createHomeEngine({
                seed: { ...seed(), members: [], invites: [] },
                ...(missing === 'capability'
                    ? {
                          capabilities: DEFAULT_CAPABILITIES.filter(
                              (capability) => capability !== KNOWN_CAPABILITIES.projectBrief,
                          ),
                      }
                    : { permissions: PERMISSIONS.filter((permission) => permission !== 'settings.manage') }),
            });
            const get = vi.spyOn({ ...engine.client.projectBrief }, 'get');
            renderWithProviders({
                engineApi: { ...engine.client, projectBrief: { ...engine.client.projectBrief, get } },
            });
            expect(await screen.findByRole('link', { name: 'Invite a colleague' })).toBeDefined();
            expect(screen.queryByRole('region', { name: 'Project brief' })).toBeNull();
            expect(get).not.toHaveBeenCalled();
        },
    );

    it('keeps the guide before the first brief and still offers to request its generation', async () => {
        renderWithProviders({
            engineApi: createHomeEngine({ seed: { ...demo, members: [], invites: [] } }).client,
        });
        expect(await screen.findByRole('link', { name: 'Invite a colleague' })).toBeDefined();
        expect(screen.getByRole('button', { name: 'Refresh brief' })).toBeDefined();
        expect(screen.queryByRole('button', { name: 'Discuss with Chatter' })).toBeNull();
    });

    it('does not offer Discuss without chat write access', async () => {
        renderWithProviders({
            engineApi: createHomeEngine({
                seed: seed(),
                permissions: PERMISSIONS.filter((permission) => permission !== 'chats.write'),
            }).client,
        });
        const view = await bubble();
        expect(view.queryByRole('button', { name: 'Discuss with Chatter' })).toBeNull();
        expect(view.getByRole('button', { name: 'Refresh brief' })).toBeDefined();
    });

    it('keeps the last brief through a read failure, then hides it on explicit denial', async () => {
        const engine = createHomeEngine({ seed: seed() });
        const get = vi.spyOn({ ...engine.client.projectBrief }, 'get');
        const { queryClient } = renderWithProviders({
            engineApi: { ...engine.client, projectBrief: { ...engine.client.projectBrief, get } },
        });
        expect(await (await bubble()).findByText('Ready for review.')).toBeDefined();

        get.mockImplementation(() => problemResponse('rate-limited'));
        await act(() => queryClient.invalidateQueries({ queryKey: homeKeys.projectBrief() }));
        expect((await bubble()).getByText('Ready for review.')).toBeDefined();

        get.mockImplementation(() => problemResponse('forbidden'));
        await act(() => queryClient.invalidateQueries({ queryKey: homeKeys.projectBrief() }));
        await waitFor(() => {
            expect(screen.queryByRole('region', { name: 'Project brief' })).toBeNull();
        });
    });
});
