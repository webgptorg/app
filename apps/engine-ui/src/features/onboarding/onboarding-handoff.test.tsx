import { EngineApiContractError, KNOWN_CAPABILITIES } from '@ptbk/engine-api';
import type { EngineApiClient, ReadOnboardingPrompt, ReadOnboardingState } from '@ptbk/engine-api';
import { createInMemoryEngine } from '@ptbk/engine-api/in-memory';
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { createManualTicker } from '../../testing/manual-ticker';
import { renderWithProviders } from '../../testing/render-with-providers';
import { TEST_NOW } from '../../testing/test-engine-api';
import { onboardingKeys } from './onboarding-queries';

const REVIEW_PROMPT = {
    id: 'review',
    kind: 'confirm',
    title: 'Review your project setup',
    question: 'Promptbook will create your project, save what you shared, and give the Expert agent its first task.',
    confirmLabel: 'Create and start project',
    declineLabel: 'Edit folder',
    canGoBack: true,
    hint: null,
    error: null,
    details: [
        { label: 'Project', text: 'Bakery' },
        { label: 'Folder', text: 'bakery' },
    ],
    alternatives: [],
} satisfies ReadOnboardingPrompt;

const WORKING: ReadOnboardingState = {
    status: 'working',
    deferred: false,
    canDefer: false,
    progress: null,
    activity: [],
    prompt: null,
};
const REVIEW: ReadOnboardingState = { ...WORKING, status: 'pending', prompt: REVIEW_PROMPT };
const COMPLETED: ReadOnboardingState = { ...WORKING, status: 'completed', canDefer: true };
const RETRY: ReadOnboardingState = {
    ...REVIEW,
    prompt: {
        ...REVIEW_PROMPT,
        id: 'retry',
        title: 'Finish setup',
        question: 'Retry finishing the project setup?',
        confirmLabel: 'Retry',
        declineLabel: 'Later',
        canGoBack: false,
        details: [],
        error: 'The project folder is on a busy drive.',
    },
};

function setupEngine() {
    const engine = createInMemoryEngine({
        clock: { now: () => TEST_NOW },
        capabilities: [KNOWN_CAPABILITIES.files, KNOWN_CAPABILITIES.onboarding],
    });
    let state = REVIEW;
    let disconnect = false;
    let shellUnavailable = false;
    const getEngine = vi.fn<EngineApiClient['engine']['get']>((signal) => {
        if (shellUnavailable) {
            return Promise.reject(
                new EngineApiContractError(
                    'getEngine',
                    'status 502 with content type text/html, expected application/problem+json',
                ),
            );
        }
        return engine.client.engine.get(signal);
    });
    const get = vi.fn<EngineApiClient['onboarding']['get']>(() => {
        // A temporary HTML gateway response cannot be read as an engine API response.
        if (disconnect) {
            return Promise.reject(
                new EngineApiContractError(
                    'getOnboarding',
                    'status 502 with content type text/html, expected application/problem+json',
                ),
            );
        }
        return Promise.resolve({ kind: 'ok', data: state });
    });
    const answer = vi.fn<EngineApiClient['onboarding']['answer']>(() => {
        state = WORKING;
        return Promise.resolve({ kind: 'ok', data: state });
    });
    return {
        client: {
            ...engine.client,
            engine: { get: getEngine },
            onboarding: { ...engine.client.onboarding, get, answer },
        },
        setDisconnect(value: boolean) {
            disconnect = value;
        },
        setShellUnavailable(value: boolean) {
            shellUnavailable = value;
        },
        setState(value: ReadOnboardingState) {
            state = value;
        },
        get,
        answer,
    };
}

const finishing = { level: 1, name: 'Finishing project setup…' };

describe('finishing a project setup', { timeout: 20_000 }, () => {
    it('keeps waiting through a failed status read, then opens Home without resubmitting setup', async () => {
        const engine = setupEngine();
        const clockStart = Date.now();
        const ticker = createManualTicker(clockStart);
        const { queryClient, router, user } = renderWithProviders({
            path: '/onboarding',
            engineApi: engine.client,
            ticker,
        });

        await user.click(await screen.findByRole('button', { name: 'Create and start project' }));
        expect(await screen.findByRole('heading', finishing)).toBeDefined();
        engine.setDisconnect(true);
        await waitFor(
            () => {
                expect(queryClient.getQueryState(onboardingKeys.state)?.status).toBe('error');
            },
            {
                timeout: 8_000,
            },
        );
        expect(screen.getByRole('heading', finishing)).toBeDefined();
        expect(screen.queryByText('The setup could not be loaded.')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Check status' })).toBeNull();

        ticker.advance(Date.now() - clockStart + 30_000);
        expect(
            screen.getByText('The project is still starting. It will open automatically when it’s ready.'),
        ).toBeDefined();

        ticker.advance(150_000);
        expect(screen.getByText('Starting the project is taking longer than usual.')).toBeDefined();
        const readsBeforeCheck = engine.get.mock.calls.length;
        await user.click(screen.getByRole('button', { name: 'Check status' }));
        expect(engine.get.mock.calls.length).toBeGreaterThan(readsBeforeCheck);
        expect(engine.answer).toHaveBeenCalledTimes(1);

        engine.setState(COMPLETED);
        engine.setDisconnect(false);
        await waitFor(
            () => {
                expect(router.state.location.pathname).toBe('/');
            },
            { timeout: 8_000 },
        );
        expect(engine.answer).toHaveBeenCalledTimes(1);
    });

    it('restores the finishing screen after a refresh while the setup status is unavailable', async () => {
        const engine = setupEngine();
        const first = renderWithProviders({ path: '/onboarding', engineApi: engine.client });
        await first.user.click(await screen.findByRole('button', { name: 'Create and start project' }));
        await screen.findByRole('heading', finishing);
        engine.setDisconnect(true);
        engine.setShellUnavailable(true);
        first.unmount();

        const { router } = renderWithProviders({
            path: '/onboarding',
            engineApi: engine.client,
            storage: first.storage,
        });
        expect(await screen.findByRole('heading', finishing)).toBeDefined();
        expect(screen.queryByText('The setup could not be loaded.')).toBeNull();

        engine.setState(COMPLETED);
        engine.setDisconnect(false);
        engine.setShellUnavailable(false);
        await waitFor(
            () => {
                expect(router.state.location.pathname).toBe('/');
            },
            { timeout: 8_000 },
        );
        expect(engine.answer).toHaveBeenCalledTimes(1);
    });

    it('checks status when the final answer was accepted but its reply was lost', async () => {
        const engine = setupEngine();
        engine.answer.mockImplementationOnce(() => {
            engine.setState(WORKING);
            engine.setDisconnect(true);
            return Promise.reject(new TypeError('Failed to fetch'));
        });
        const { router, user } = renderWithProviders({ path: '/onboarding', engineApi: engine.client });
        await user.click(await screen.findByRole('button', { name: 'Create and start project' }));
        expect(await screen.findByRole('heading', finishing)).toBeDefined();
        expect(screen.queryByText('The setup could not be loaded.')).toBeNull();

        engine.setState(COMPLETED);
        engine.setDisconnect(false);
        await waitFor(
            () => {
                expect(router.state.location.pathname).toBe('/');
            },
            { timeout: 8_000 },
        );
        expect(engine.answer).toHaveBeenCalledTimes(1);
    });

    it.each([
        {
            locale: 'en',
            create: 'Create and start project',
            retry: 'Retry',
            finishing: 'Finishing project setup…',
            loadFailed: 'The setup could not be loaded.',
        },
        {
            locale: 'cs',
            create: 'Vytvořit a spustit projekt',
            retry: 'Zkusit znovu',
            finishing: 'Dokončujeme nastavení projektu…',
            loadFailed: 'Nastavení se nepodařilo načíst.',
        },
    ] as const)(
        'allows the owner to retry a finishing failure in $locale and opens Home after reconnecting',
        async ({ locale, create, retry, finishing, loadFailed }) => {
            const engine = setupEngine();
            const { queryClient, router, user } = renderWithProviders({
                path: '/onboarding',
                engineApi: engine.client,
                locale,
            });
            const finishingHeading = { level: 1, name: finishing };

            await user.click(await screen.findByRole('button', { name: create }));
            await screen.findByRole('heading', finishingHeading);
            engine.setState(RETRY);

            expect(
                await screen.findByText('The project folder is on a busy drive.', {}, { timeout: 5_000 }),
            ).toBeDefined();
            expect(screen.queryByRole('heading', finishingHeading)).toBeNull();
            expect(router.state.location.pathname).toBe('/onboarding');
            expect(engine.answer).toHaveBeenCalledTimes(1);
            expect(engine.answer).toHaveBeenNthCalledWith(
                1,
                { promptId: 'review', action: 'answer', answer: { kind: 'confirm', confirmed: true } },
                expect.any(AbortSignal),
            );

            engine.answer.mockImplementationOnce(() => {
                engine.setState(WORKING);
                engine.setDisconnect(true);
                return Promise.reject(new TypeError('Failed to fetch'));
            });
            await user.click(screen.getByRole('button', { name: retry }));
            await screen.findByRole('heading', finishingHeading);
            await waitFor(
                () => {
                    expect(queryClient.getQueryState(onboardingKeys.state)?.status).toBe('error');
                },
                { timeout: 8_000 },
            );
            expect(screen.getByRole('heading', finishingHeading)).toBeDefined();
            expect(screen.queryByText(loadFailed)).toBeNull();
            expect(engine.answer).toHaveBeenNthCalledWith(
                2,
                { promptId: 'retry', action: 'answer', answer: { kind: 'confirm', confirmed: true } },
                expect.any(AbortSignal),
            );

            engine.setState(COMPLETED);
            engine.setDisconnect(false);
            await waitFor(
                () => {
                    expect(router.state.location.pathname).toBe('/');
                },
                { timeout: 8_000 },
            );
            expect(engine.answer).toHaveBeenCalledTimes(2);
        },
    );
});
