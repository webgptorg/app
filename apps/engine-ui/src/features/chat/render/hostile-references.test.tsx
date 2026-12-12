import { TaskId } from '@ptbk/engine-api';
import type { ReadAgent, ReadChat } from '@ptbk/engine-api';
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from '@tanstack/react-router';
import { screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { renderUi, TEST_ORIGIN } from '../../../testing/render-ui';
import { buildThreadReferences, ThreadReferencesProvider } from '../references/thread-references';
import { Markdown } from './markdown';
import { PlainText } from './plain-text';

const HOSTILE_NAME = '<img src=x onerror=alert(1)>"Evil"';
const LONG_NAME = 'W'.repeat(256);
const RTL_NAME = '‮טקסט';
const HOSTILE_TASK = '<script>alert(1)</script>';

type ChatTask = ReadChat['tasks'][number];

function task(name: string, overrides: Partial<ChatTask> = {}): ChatTask {
    return {
        name,
        taskId: null,
        detail: null,
        agentId: null,
        commit: null,
        reopened: false,
        startedAt: null,
        endedAt: null,
        state: 'running',
        ...overrides,
    };
}

const CHAT: Pick<ReadChat, 'members' | 'tasks' | 'working'> = {
    members: [
        { kind: 'user', key: 'user', name: 'User' },
        { kind: 'agent', key: 'agent-copy', name: 'Copywriter' },
        { kind: 'agent', key: 'agent-evil', name: HOSTILE_NAME },
        { kind: 'agent', key: 'agent-long', name: LONG_NAME },
        { kind: 'agent', key: 'agent-rtl', name: RTL_NAME },
    ],
    tasks: [
        task('Napsat text na web', { state: 'completed', taskId: TaskId.parse('task-web') }),
        task(HOSTILE_TASK, { taskId: TaskId.parse('task-hostile') }),
        task('Unresolved task'),
    ],
    working: [],
};

const PROJECT_AGENT = {
    id: 'agent-copy',
    name: 'Copywriter',
    profile: { fullname: '', description: 'Writes copy', avatarUrl: null, color: '#123abc', initialMessage: null },
} as unknown as ReadAgent;

function inThread(
    ui: ReactNode,
    {
        canOpenTasks = true,
        canOpenAgents = true,
    }: { readonly canOpenTasks?: boolean; readonly canOpenAgents?: boolean } = {},
) {
    const value = buildThreadReferences({
        chat: CHAT,
        agents: [PROJECT_AGENT],
        canOpenTasks,
        canOpenAgents,
        onMention: vi.fn(),
    });
    const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory() });
    return renderUi(
        <RouterContextProvider router={router}>
            <ThreadReferencesProvider value={value}>{ui}</ThreadReferencesProvider>
        </RouterContextProvider>,
    ).container;
}

/** Nothing loads or runs, and the only inline styles are the tint custom properties a chip sets through the CSSOM. */
function expectInert(container: HTMLElement) {
    expect(
        container.querySelector('img, script, iframe, object, embed, style, form, a[href^="javascript"]'),
    ).toBeNull();
    for (const element of container.querySelectorAll<HTMLElement>('[style]')) {
        const properties = Array.from({ length: element.style.length }, (_, index) => element.style.item(index));
        expect(properties.sort()).toEqual(['--tint', '--tint-text-dark', '--tint-text-light']);
        expect(element.style.getPropertyValue('--tint')).toMatch(/^(#[0-9a-f]{6}|var\(--color-agent-[1-8]\))$/i);
        for (const label of ['--tint-text-light', '--tint-text-dark']) {
            expect(element.style.getPropertyValue(label)).toMatch(/^(#[0-9a-f]{6}|initial)$/i);
        }
    }
}

describe('references in agent output', () => {
    it('turns known names into chips and keeps every character of the text', () => {
        const source = '+@Copywriter finished {Napsat text na web}. +@User does it read well? Ask @Nobody.';
        const container = inThread(<Markdown source={source} origin={TEST_ORIGIN} />);
        expectInert(container);
        const agent = screen.getByRole('link', { name: '@Copywriter' });
        expect(agent.getAttribute('href')).toBe('/agents/agent-copy');
        expect(screen.getByRole('link', { name: 'Napsat text na web' }).getAttribute('href')).toBe('/tasks/task-web');
        expect(screen.getByText('asks you')).toBeTruthy();
        expect(container.textContent).toContain('Ask @Nobody.');
        expect(agent.style.getPropertyValue('--tint')).toBe('#123abc');
    });

    it('renders names with markup, huge names and bidi controls as text in a chip', () => {
        const source = `@${HOSTILE_NAME} @${LONG_NAME} @${RTL_NAME} {${HOSTILE_TASK}}`;
        const container = inThread(<PlainText text={source} />);
        expectInert(container);
        const hostileAgent = screen.getByRole('link', { name: `@${HOSTILE_NAME}` });
        expect(hostileAgent.textContent).toBe(`@${HOSTILE_NAME}`);
        expect(hostileAgent.getAttribute('href')).toBe('/agents/agent-evil');
        const long = screen.getByRole('link', { name: `@${LONG_NAME}` });
        expect(long.className).toContain('[overflow-wrap:anywhere]');
        expect(screen.getByRole('link', { name: `@${RTL_NAME}` }).textContent).toBe(`@${RTL_NAME}`);
        const hostileTask = screen.getByRole('link', { name: HOSTILE_TASK });
        expect(hostileTask.textContent).toBe(HOSTILE_TASK);
        expect(hostileTask.getAttribute('href')).toBe('/tasks/task-hostile');
        expect(container.textContent).toBe(source.replaceAll('{', '').replaceAll('}', ''));
    });

    it('leaves a { without its } and unknown tasks as the text they are', () => {
        const source = 'if (a) { @Copywriter {Unknown task} {Napsat text';
        const container = inThread(<PlainText text={source} />);
        expect(container.textContent).toBe(source);
        expect(screen.getAllByRole('link')).toHaveLength(1);
    });

    it('never puts a chip in code or in an existing link', () => {
        const source = [
            '`@Copywriter {Napsat text na web}`',
            '',
            '```',
            '+@Copywriter {Napsat text na web}',
            '```',
            '',
            '[@Copywriter](https://example.com/x)',
        ].join('\n');
        const container = inThread(<Markdown source={source} origin={TEST_ORIGIN} />);
        expectInert(container);
        expect(container.querySelector('code')?.textContent).toBe('@Copywriter {Napsat text na web}');
        const links = screen.getAllByRole('link');
        expect(links).toHaveLength(1);
        expect(links[0]?.getAttribute('href')).toBe('https://example.com/x');
    });

    it('leaves recognized references non-interactive when their destinations are not allowed', () => {
        const container = inThread(<PlainText text="Ask @Copywriter about {Napsat text na web}." />, {
            canOpenTasks: false,
            canOpenAgents: false,
        });
        expect(container.textContent).toBe('Ask @Copywriter about Napsat text na web.');
        expect(container.querySelector('a, button')).toBeNull();
    });

    it('leaves a known task without an ID non-interactive', () => {
        const container = inThread(<PlainText text="Look at {Unresolved task}." />);
        expect(container.textContent).toBe('Look at Unresolved task.');
        expect(container.querySelector('a, button')).toBeNull();
    });

    it('is the plain text outside a thread', () => {
        const { container } = renderUi(<PlainText text="@Copywriter {Napsat text na web} +@User" />);
        expect(container.querySelector('a, button')).toBeNull();
        expect(container.textContent).toBe('@Copywriter {Napsat text na web} +@User');
    });
});
