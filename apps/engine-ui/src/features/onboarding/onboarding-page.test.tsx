import { KNOWN_CAPABILITIES } from '@ptbk/engine-api';
import { CHECK_MS, CREATE_MS, INSTALL_MS, createInMemoryEngine } from '@ptbk/engine-api/in-memory';
import type { InMemoryEngineApiOptions } from '@ptbk/engine-api/in-memory';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { expectNoAxeViolations } from '../../testing/axe';
import { renderWithProviders } from '../../testing/render-with-providers';
import { spoken } from '../../testing/spoken';
import { TEST_NOW } from '../../testing/test-engine-api';

const TIMEOUT_MS = 20_000;

function pendingEngine(options: InMemoryEngineApiOptions = {}) {
    let now = TEST_NOW.getTime();
    const engine = createInMemoryEngine({
        clock: { now: () => new Date(now) },
        seed: {
            engine: { name: 'Test engine', hostname: 'engine.localhost', dashboardUrl: null, mode: 'local' },
            onboarding: 'pending',
            agents: [{ id: 'builtin-chatter', source: 'Chatter\nPERSONA Talks with you first.', origin: 'core' }],
        },
        capabilities: [KNOWN_CAPABILITIES.files, KNOWN_CAPABILITIES.onboarding],
        ...options,
    });
    const advance = (ms: number) => {
        now += ms;
    };
    return { ...engine, advance };
}

const continueButton = () => screen.getByRole('button', { name: 'Continue' });
const timeline = () => within(screen.getByRole('list', { name: 'Setup steps' }));
/** The robot guiding setup is decoration; its pose is the one thing about it worth checking. */
const robotPose = () => document.querySelector('svg[data-pose]')?.getAttribute('data-pose');

describe('onboarding', { timeout: TIMEOUT_MS }, () => {
    it('opens a new engine on its setup, and renders whatever the engine asks, with its progress', async () => {
        const engine = pendingEngine();
        const { router, user, container } = renderWithProviders({ engineApi: engine.client });
        await waitFor(() => {
            expect(router.state.location.pathname).toBe('/onboarding');
        });
        expect(await screen.findByRole('heading', { level: 1, name: 'About your project' })).toBeDefined();
        expect(timeline().getAllByRole('listitem')).toHaveLength(6);
        expect(spoken(timeline().getByRole('listitem', { current: 'step' }))).toBe('About your project');
        expect(screen.getByText(/A few words are enough/)).toBeDefined();
        expect(robotPose()).toBe('thinking');
        await expectNoAxeViolations(container);

        await user.type(
            screen.getByRole('textbox', { name: 'What would you like Promptbook to help you with?' }),
            'Books for my bakery',
        );
        await user.click(continueButton());
        expect(await screen.findByRole('heading', { level: 1, name: 'AI tools' })).toBeDefined();
        // The member's own answer took the form away; focus lands on the next step rather than on the page.
        await waitFor(() => {
            expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
        });
        expect(screen.getByRole<HTMLInputElement>('checkbox', { name: /OpenAI Codex/ }).checked).toBe(true);
        await user.click(screen.getByRole('checkbox', { name: /OpenAI Codex/ }));
        await user.click(screen.getByRole('checkbox', { name: /Claude Code/ }));
        await user.click(continueButton());

        expect(await screen.findByRole('heading', { level: 1, name: 'Sign in to Claude Code' })).toBeDefined();
        expect(screen.getByText(/Sign in to your AI tool/)).toBeDefined();
        const link = screen.getByRole('link', { name: /Open the Claude Code sign-in page/ });
        expect(link.getAttribute('href')).toBe('https://claude.ai/oauth/authorize');
        expect(link.getAttribute('rel')).toBe('noopener noreferrer');
        await user.type(screen.getByRole('textbox', { name: 'Code from Claude Code' }), 'abc');
        await user.click(continueButton());
        expect(await screen.findByText(/does not look complete/)).toBeDefined();
        await user.clear(screen.getByRole('textbox', { name: 'Code from Claude Code' }));
        await user.type(screen.getByRole('textbox', { name: 'Code from Claude Code' }), 'a1B2c3D4e5');
        await user.click(continueButton());

        // The engine checks the tool, then creates the project; the page polls and lists its work meanwhile.
        expect(await screen.findByText('Check Claude Code')).toBeDefined();
        engine.advance(CHECK_MS);
        expect(
            await screen.findByRole('heading', { level: 1, name: 'Project name' }, { timeout: 5_000 }),
        ).toBeDefined();
        await user.click(continueButton());
        expect(await screen.findByRole('heading', { level: 1, name: 'Project folder' })).toBeDefined();
        await user.click(continueButton());
        expect(await screen.findByRole('heading', { level: 1, name: 'Review your project setup' })).toBeDefined();
        // Each step this visit saw keeps the title it was last asked under; the engine's count stays the engine's.
        expect(timeline().getAllByRole('listitem').map(spoken)).toEqual([
            'About your project(done)',
            'AI tools(done)',
            'Sign in to Claude Code(done)',
            'Project name(done)',
            'Project folder(done)',
            'Review your project setup',
        ]);
        expect(screen.getAllByRole('term').map((term) => term.textContent)).toContain('Folder');
        expect(screen.queryByRole('button', { name: 'Edit folder' })).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Back' }));
        expect(await screen.findByRole('heading', { level: 1, name: 'Project folder' })).toBeDefined();
        await user.click(continueButton());
        await user.click(await screen.findByRole('button', { name: 'Create and start project' }));
        const work = await screen.findByRole('list', { name: 'What the project is doing' });
        expect(within(work).getByText(/^Create /)).toBeDefined();
        engine.advance(CREATE_MS);
        expect(
            await screen.findByRole('heading', { level: 1, name: 'Your project is set up' }, { timeout: 5_000 }),
        ).toBeDefined();
        expect(screen.getByText('Done. Your agents can get to work.')).toBeDefined();
        expect(robotPose()).toBe('finished');
        expect(screen.queryByRole('button', { name: 'Skip for now' })).toBeNull();
    });

    it('shows a device code to type at the provider, and a failed sign-in with its reason and a way to start again', async () => {
        const engine = pendingEngine();
        const { user } = renderWithProviders({ path: '/onboarding', engineApi: engine.client });
        await user.click(await screen.findByRole('button', { name: 'Continue' }));
        await user.click(await screen.findByRole('button', { name: 'Continue' }));
        expect(await screen.findByText('Install OpenAI Codex')).toBeDefined();
        engine.advance(INSTALL_MS);
        expect(
            await screen.findByRole('heading', { level: 1, name: 'Sign in to OpenAI Codex' }, { timeout: 5_000 }),
        ).toBeDefined();
        expect(screen.getByText('K7QF-3MRP')).toBeDefined();
        expect(screen.getByText('Waiting for you to finish signing in…')).toBeDefined();

        // The page polls while a sign-in waits, so the engine's verdict arrives without a click.
        engine.controller.settleHarnessLogin('denied', 'Device-code sign-in is off for this workspace.');
        expect(
            await screen.findByText('Device-code sign-in is off for this workspace.', {}, { timeout: 5_000 }),
        ).toBeDefined();
        await user.click(screen.getByRole('button', { name: 'Start again' }));
        expect(await screen.findByText('H2WD-8XNL')).toBeDefined();
    });

    it('goes back with the draft kept', async () => {
        const { user } = renderWithProviders({ path: '/onboarding', engineApi: pendingEngine().client });
        const name = 'What would you like Promptbook to help you with?';
        await user.type(await screen.findByRole('textbox', { name }), 'My agenda');
        await user.click(continueButton());
        await user.click(await screen.findByRole('button', { name: 'Back' }));
        expect((await screen.findByRole<HTMLTextAreaElement>('textbox', { name })).value).toBe('My agenda');
        expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    });

    it('skips for now to a chat with Chatter, and Home offers the setup again', async () => {
        const engine = pendingEngine();
        const { router, user } = renderWithProviders({ path: '/onboarding', engineApi: engine.client });
        await user.click(await screen.findByRole('button', { name: 'Skip for now' }));
        await waitFor(() => {
            expect(router.state.location.pathname).toBe('/agents/builtin-chatter/chat');
        });
        await router.navigate({ to: '/' });
        const notice = await screen.findByText('Your project is not set up yet');
        const banner = notice.closest('[role]') ?? document.body;
        expect(
            within(banner as HTMLElement)
                .getByRole('link', { name: 'Continue setup' })
                .getAttribute('href'),
        ).toBe('/onboarding');
        expect(router.state.location.pathname).toBe('/');
    });

    it('leaves Home alone on a set-up engine', async () => {
        const engine = pendingEngine({
            seed: {
                engine: { name: 'Test engine', hostname: 'engine.localhost', dashboardUrl: null, mode: 'local' },
                onboarding: 'completed',
            },
        });
        const { router } = renderWithProviders({ engineApi: engine.client });
        expect(await screen.findByRole('heading', { level: 1, name: /Good/ })).toBeDefined();
        expect(router.state.location.pathname).toBe('/');
        expect(screen.queryByText('Your project is not set up yet')).toBeNull();
    });
});
