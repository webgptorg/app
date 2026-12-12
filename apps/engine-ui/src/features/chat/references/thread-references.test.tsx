import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { expectNoAxeViolations } from '../../../testing/axe';
import { OWNER_ID } from '../../../testing/agents-engine';
import { CHAT_AGENT_ID, createChatEngine } from '../../../testing/chat-engine';
import { renderWithProviders } from '../../../testing/render-with-providers';
import { TEST_NOW } from '../../../testing/test-engine-api';

const TIMEOUT_MS = 20_000;
const CHAT_ID = 'chat-references';
const TASK = 'Write the launch post';
const USER = { kind: 'user', key: 'user' } as const;
const ADA = { kind: 'agent', key: CHAT_AGENT_ID } as const;
const at = (minutesAgo: number) => new Date(TEST_NOW.getTime() - minutesAgo * 60_000).toISOString();

function referencesEngine(working = false) {
    return createChatEngine({
        chats: [
            {
                id: CHAT_ID,
                createdAt: at(10),
                entries: [
                    { type: 'joined', participant: USER },
                    { type: 'joined', participant: ADA },
                    { type: 'message', author: USER, createdBy: OWNER_ID, content: 'Write it', at: at(9) },
                    {
                        type: 'linked',
                        at: at(8),
                        task: {
                            name: TASK,
                            taskId: 'task-launch',
                            state: 'completed',
                            detail: 'Saved to docs/launch.md',
                            agentId: CHAT_AGENT_ID,
                            commit: '67b252ca91',
                            startedAt: at(8),
                            endedAt: new Date(Date.parse(at(8)) + 21_000).toISOString(),
                        },
                    },
                    {
                        type: 'message',
                        author: ADA,
                        content: `Completed {${TASK}}. Ask @Ada again, +@User is it good?`,
                        at: at(7),
                    },
                ],
                ...(working
                    ? {
                          working: [
                              {
                                  author: ADA,
                                  startedAt: at(1),
                                  steps: [{ kind: 'tool', tool: 'Read', text: 'docs/launch.md' }],
                              },
                          ],
                      }
                    : {}),
                readBy: [OWNER_ID],
            },
        ],
    });
}

async function renderThread(working = false) {
    const engine = referencesEngine(working);
    const app = renderWithProviders({ path: `/chats/${CHAT_ID}`, engineApi: engine.client });
    const history = await screen.findByRole('region', { name: 'Messages' });
    return { engine, app, history };
}

/** A chip of the finished reply once it renders as markdown: the plain-text fallback before it swaps out once. */
function replyChip(history: HTMLElement, name: string) {
    return waitFor(() => {
        const reply = within(history).getByText(
            (_content, element) =>
                element?.tagName === 'P' &&
                element.closest('div.gap-3') !== null &&
                element.textContent.startsWith('Completed '),
        );
        return within(reply).getByRole('link', { name });
    });
}

describe('references in a thread', { timeout: TIMEOUT_MS }, () => {
    it('shows an agent hovercard on hover, with what it is doing, and Mention addresses it', async () => {
        const { engine, app, history } = await renderThread(true);
        const chip = await replyChip(history, '@Ada');
        expect(within(history).getByText('asks you')).toBeDefined();
        fireEvent.pointerEnter(chip, { pointerType: 'mouse' });
        const card = await screen.findByRole('dialog', { name: 'Ada' });
        expect(chip.getAttribute('aria-expanded')).toBe('true');
        // The agent's card from everywhere else, with what it does in this thread.
        expect(await within(card).findByText('Research')).toBeDefined();
        expect(within(card).getByText('Status')).toBeDefined();
        expect(within(card).getByText('Working')).toBeDefined();
        expect(within(card).getByText(/^Working · 1:00$/)).toBeDefined();
        expect(within(card).getByText('Reading a file')).toBeDefined();
        expect(within(card).queryByText('docs/launch.md', { exact: false })).toBeNull();
        expect(within(card).getByRole('link', { name: 'Open agent' }).getAttribute('href')).toBe(
            `/agents/${CHAT_AGENT_ID}`,
        );
        await expectNoAxeViolations(document.body);

        fireEvent.click(within(card).getByRole('button', { name: 'Mention' }));
        expect(screen.queryByRole('dialog', { name: 'Ada' })).toBeNull();
        const composer = screen.getByRole('textbox', { name: 'Message' });
        expect(composer.getAttribute('placeholder')).toBe('Message Ada…');
        expect(screen.getByRole('button', { name: 'Stop addressing Ada' })).toBeDefined();
        expect(document.activeElement).toBe(composer);
        await app.user.keyboard('Shorter, please{Enter}');
        await waitFor(() => {
            expect(engine.spies.sendMessage).toHaveBeenCalledOnce();
        });
        expect(engine.spies.sendMessage.mock.calls[0]?.[1].content).toBe('+@Ada Shorter, please');
        const sent = await within(history).findByText(
            (_content, element) => element?.tagName === 'P' && element.textContent === '@Ada Shorter, please',
        );
        expect(within(sent).getByRole('link', { name: '@Ada' })).toBeDefined();
    });

    it('opens the same agent card from the author of a turn, on hover and on keyboard focus, and Esc closes it', async () => {
        const { app, history } = await renderThread();
        const author = within(history).getByRole('link', { name: 'Ada' });
        expect(author.getAttribute('href')).toBe(`/agents/${CHAT_AGENT_ID}`);
        expect(author.getAttribute('aria-haspopup')).toBe('dialog');

        await app.user.hover(author);
        const card = await screen.findByRole('dialog', { name: 'Ada' });
        expect(await within(card).findByText('Research')).toBeDefined();
        expect(within(card).getByText('Agent')).toBeDefined();
        expect(within(card).getByText('Not working in this thread right now')).toBeDefined();
        expect(within(card).getByRole('link', { name: 'Open agent' }).getAttribute('href')).toBe(
            `/agents/${CHAT_AGENT_ID}`,
        );
        expect(within(card).getByRole('button', { name: 'Mention' })).toBeDefined();
        await expectNoAxeViolations(document.body);
        await app.user.keyboard('{Escape}');
        expect(screen.queryByRole('dialog', { name: 'Ada' })).toBeNull();
        await app.user.unhover(author);

        for (let step = 0; step < 40 && document.activeElement !== author; step += 1) await app.user.tab();
        expect(document.activeElement).toBe(author);
        expect(await screen.findByRole('dialog', { name: 'Ada' })).toBeDefined();
        await app.user.keyboard('{Escape}');
        expect(screen.queryByRole('dialog', { name: 'Ada' })).toBeNull();
        expect(document.activeElement).toBe(author);
    });

    it('keeps task and agent as separate links in the task card', async () => {
        const { app, history } = await renderThread();
        const task = within(history).getByRole('region', { name: TASK });
        const taskLink = within(task).getByRole('link', { name: TASK });
        const agentLink = within(task).getByRole('link', { name: '@Ada' });
        expect(taskLink.getAttribute('href')).toBe('/tasks/task-launch');
        expect(agentLink.getAttribute('href')).toBe(`/agents/${CHAT_AGENT_ID}`);
        expect(taskLink.contains(agentLink)).toBe(false);
        await app.user.hover(agentLink);
        const card = await screen.findByRole('dialog', { name: 'Ada' });
        expect(await within(card).findByText('Research')).toBeDefined();
        await app.user.click(agentLink);
        await waitFor(() => {
            expect(app.router.state.location.pathname).toBe(`/agents/${CHAT_AGENT_ID}`);
        });
    });

    it('opens the agent when a mention in a sent reply is clicked', async () => {
        const { app, history } = await renderThread();
        await app.user.click(await replyChip(history, '@Ada'));
        await waitFor(() => {
            expect(app.router.state.location.pathname).toBe(`/agents/${CHAT_AGENT_ID}`);
        });
    });

    it('previews the task on keyboard focus and opens it directly with Enter', async () => {
        const { app, history } = await renderThread();
        const chip = await replyChip(history, TASK);
        for (let step = 0; step < 40 && document.activeElement !== chip; step += 1) await app.user.tab();
        expect(document.activeElement).toBe(chip);
        const card = await screen.findByRole('dialog', { name: TASK });
        expect(within(card).getByText('Completed')).toBeDefined();
        expect(within(card).getByText('@Ada')).toBeDefined();
        expect(within(card).getByText('Saved to docs/launch.md')).toBeDefined();
        expect(within(card).getByText('Took 0:21')).toBeDefined();
        expect(within(card).getByText('67b252c')).toBeDefined();
        const open = within(card).getByRole('link', { name: 'Open task' });
        expect(open.getAttribute('href')).toBe('/tasks/task-launch');
        // The peek card's footer action, which Enter anywhere in the card also opens.
        expect(open.getAttribute('aria-keyshortcuts')).toBe('Enter');
        await expectNoAxeViolations(document.body);

        await app.user.keyboard('{Escape}');
        expect(screen.queryByRole('dialog', { name: TASK })).toBeNull();
        await app.user.keyboard('{Enter}');
        await waitFor(() => {
            expect(app.router.state.location.pathname).toBe('/tasks/task-launch');
        });
    });
});
