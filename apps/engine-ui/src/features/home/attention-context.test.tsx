import { ChatId, PERMISSIONS } from '@ptbk/engine-api';
import { createDemoSeed, createInMemoryEngineApiClient } from '@ptbk/engine-api/in-memory';
import { screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '../../testing/render-with-providers';
import { TEST_NOW } from '../../testing/test-engine-api';

const seed = createDemoSeed(TEST_NOW);
const chatId = ChatId.parse('chat-iris-question');

function taskFixture() {
    const task = seed.tasks?.[0]?.task;
    if (task === undefined) throw new Error('Missing demo task');
    return { ...task, id: 'task-action', name: 'Publish the report', stateReason: null, next: null, progress: null };
}

function demoEngine() {
    return createInMemoryEngineApiClient({ clock: { now: () => TEST_NOW }, seed });
}

describe('waiting task context', { timeout: 20_000 }, () => {
    it('offers one reply for two waiting tasks when their chat is outside the Home page', async () => {
        const chat = await demoEngine().chats.get(chatId, AbortSignal.timeout(1000));
        const question = chat.kind === 'ok' ? chat.data.questions[0] : undefined;
        if (question === undefined) throw new Error('Missing demo question');
        const template = taskFixture();
        const waitingFor = {
            kind: 'chat-question' as const,
            chatId,
            questionId: question.id,
            messageId: question.messageId,
        };
        const engineApi = createInMemoryEngineApiClient({
            clock: { now: () => TEST_NOW },
            seed: {
                ...seed,
                tasks: [
                    { task: { ...template, state: 'awaiting-user', waitingFor } },
                    {
                        task: {
                            ...template,
                            id: 'task-other',
                            name: 'Notify the team',
                            state: 'awaiting-user',
                            waitingFor,
                        },
                    },
                ],
            },
        });
        const listAll = engineApi.chats.listAll.bind(engineApi.chats);
        vi.spyOn(engineApi.chats, 'listAll').mockImplementation(async (...args) => {
            const result = await listAll(...args);
            return result.kind === 'ok'
                ? { ...result, data: { ...result.data, items: result.data.items.filter(({ id }) => id !== chatId) } }
                : result;
        });
        const { user, router } = renderWithProviders({ path: '/', engineApi });

        const region = await screen.findByRole('region', { name: /^Needs you/ });
        const reply = await within(region).findByRole('link', { name: 'Reply' });
        expect(reply.getAttribute('href')).toBe(`/chats/${chatId}?message=${encodeURIComponent(question.messageId)}`);
        expect(within(region).getAllByRole('link', { name: 'Reply' })).toHaveLength(1);
        await user.click(reply);
        expect(await screen.findByText('Should the weekly report include the three open support cases?')).toBeDefined();
        expect(router.state.location.search).toMatchObject({ message: question.messageId });
    });

    it.each([
        [
            { kind: 'wallet', requestId: 'walletreq-contract' },
            'wallet.read',
            'Open Wallet request',
            '/wallet?request=walletreq-contract',
        ],
        [
            { kind: 'chat-question', chatId, questionId: 'question-contract', messageId: `${chatId}#2` },
            'chats.read',
            'Reply',
            `/chats/${chatId}?message=${encodeURIComponent(`${chatId}#2`)}`,
        ],
    ] as const)(
        'links a waiting task only if its action is readable (%s)',
        async (waitingFor, permission, label, href) => {
            const task = { ...taskFixture(), state: 'awaiting-user' as const, waitingFor };
            const visible = createInMemoryEngineApiClient({
                clock: { now: () => TEST_NOW },
                seed: { ...seed, tasks: [{ task }] },
            });
            const path = `/tasks/${task.id}`;
            const { unmount } = renderWithProviders({ path, engineApi: visible });
            expect((await screen.findByRole('link', { name: label })).getAttribute('href')).toBe(href);
            unmount();

            const hidden = createInMemoryEngineApiClient({
                clock: { now: () => TEST_NOW },
                member: { permissions: PERMISSIONS.filter((entry) => entry !== permission) },
                seed: { ...seed, tasks: [{ task }] },
            });
            renderWithProviders({ path, engineApi: hidden });
            await screen.findByRole('heading', { level: 1, name: /^Publish the report/ });
            expect(screen.queryByRole('link', { name: label })).toBeNull();
        },
    );

    it('keeps task context as text on legacy Wallet responses without task IDs', async () => {
        const request = seed.wallet?.pending?.[0];
        if (request === undefined) throw new Error('Missing demo Wallet request');
        const engineApi = createInMemoryEngineApiClient({
            clock: { now: () => TEST_NOW },
            seed: {
                ...seed,
                wallet: { ...seed.wallet, pending: [{ ...request, account: null, tasks: ['Publish the report'] }] },
            },
        });
        renderWithProviders({ path: '/', engineApi });
        const region = await screen.findByRole('region', { name: /^Needs you/ });
        const requestLink = await within(region).findByRole('link', { name: 'Open Wallet request' });
        const item = requestLink.closest('li');
        if (item === null) throw new Error('Missing Wallet request row');
        expect(within(item).getByText('For: Publish the report')).toBeDefined();
        expect(within(item).queryByRole('link', { name: 'Publish the report' })).toBeNull();
    });
});
