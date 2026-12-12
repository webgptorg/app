import { ChatId } from '@ptbk/engine-api';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { OWNER_ID } from '../../testing/agents-engine';
import { createChatEngine, seededConversation } from '../../testing/chat-engine';
import { renderWithProviders } from '../../testing/render-with-providers';

const chatId = ChatId.parse('Weekly review — 2026-10-01');
const questionText = 'Should I include the archived invoices?';
const originalScrollTo = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollTo');

afterEach(() => {
    if (originalScrollTo === undefined) Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo');
    else Object.defineProperty(HTMLElement.prototype, 'scrollTo', originalScrollTo);
    vi.restoreAllMocks();
});

async function olderQuestion(messageCount: number) {
    const seed = seededConversation(chatId, messageCount, OWNER_ID);
    const engine = createChatEngine({
        chats: [
            {
                ...seed,
                entries: seed.entries.map((entry) =>
                    entry.type === 'message' && entry.content === 'Answer 2'
                        ? { ...entry, content: `+@User ${questionText}` }
                        : entry,
                ),
            },
        ],
    });
    const result = await engine.real.get(chatId, AbortSignal.timeout(1000));
    const question = result.kind === 'ok' ? result.data.questions[0] : undefined;
    if (question === undefined) throw new Error('Missing older question');
    return { engine, messageId: question.messageId };
}

describe('chat question deep links', { timeout: 20_000 }, () => {
    it.each([70, 220])('reaches the exact older question in a conversation with %i messages', async (count) => {
        vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(600);
        vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
        // jsdom does not implement the element scrolling used by the virtual conversation.
        Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
            configurable: true,
            value(this: HTMLElement, options: ScrollToOptions) {
                this.scrollTop = options.top ?? 0;
            },
        });
        const { engine, messageId } = await olderQuestion(count);
        const path = `/chats/${encodeURIComponent(chatId)}?message=${encodeURIComponent(messageId)}`;
        renderWithProviders({ path, engineApi: engine.client });

        const region = await screen.findByRole('region', { name: 'Messages' });
        await waitFor(() => {
            expect(engine.spies.listEntries).toHaveBeenCalledTimes(Math.ceil(count / 50));
        });
        await waitFor(() => {
            fireEvent.scroll(region);
            expect(within(region).getByText(questionText)).toBeDefined();
        });
        expect(
            within(region).getByText(questionText).closest('[data-message-id]')?.getAttribute('data-message-id'),
        ).toBe(messageId);
        expect(engine.spies.sendMessage).not.toHaveBeenCalled();
    });

    it('does not paginate just because an unknown message ID was supplied', async () => {
        const { engine } = await olderQuestion(70);
        const path = `/chats/${encodeURIComponent(chatId)}?message=unknown-message`;
        renderWithProviders({ path, engineApi: engine.client });
        const region = await screen.findByRole('region', { name: 'Messages' });
        expect(await within(region).findByText('Answer 70')).toBeDefined();
        expect(engine.spies.listEntries).toHaveBeenCalledTimes(1);
        expect(engine.spies.sendMessage).not.toHaveBeenCalled();
    });
});
