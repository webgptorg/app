import { KNOWN_CAPABILITIES } from '@ptbk/engine-api';
import { createDemoSeed, DEFAULT_CAPABILITIES } from '@ptbk/engine-api/in-memory';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { createFakePopups } from '../../testing/fake-popups';
import { createMemoryStorage } from '../../testing/memory-storage';
import { createLiveBrowserTestEngine, createManualDrawer, flushLive } from '../../testing/live-browser-engine';
import type { LiveBrowserTestEngine } from '../../testing/live-browser-engine';
import { renderWithProviders } from '../../testing/render-with-providers';
import type { RenderWithProvidersOptions } from '../../testing/render-with-providers';
import { problemResponse } from '../../testing/test-engine-api';

const SITE = 'https://shop.example';
const OTHER = 'https://elsewhere.example';
const SECRET_TYPING = ['h', 'u', 'n', 't', 'e', 'r', '2'] as const;
const AT = '2026-09-30T10:00:00Z';

function engineWithHelp(options: Parameters<typeof createLiveBrowserTestEngine>[0] = {}) {
    const engine = createLiveBrowserTestEngine(options);
    const tab = engine.controller.openAgentTab({ agentId: 'ada', origin: SITE });
    const help = engine.controller.requestBrowserHelp(tab.id, {
        reason: 'login',
        message: '<img src=x onerror=alert(1)> I hit a login wall at checkout.',
    });
    return { engine, tab, help };
}

function render(engine: LiveBrowserTestEngine, options: RenderWithProvidersOptions = {}) {
    const drawer = createManualDrawer();
    const rendered = renderWithProviders({
        engineApi: engine.client,
        openLiveChannel: engine.openLiveChannel,
        frameDrawer: () => drawer,
        ...options,
    });
    return { ...rendered, drawer };
}

const inputs = (engine: LiveBrowserTestEngine) => engine.sent.filter((message) => message.type === 'input');
const canvas = () =>
    screen.queryByRole('application', { name: /^Live view of the tab/ }) ??
    screen.getByRole('img', { name: /^Live view of the tab/ });

async function takeOverFromHome(engine: LiveBrowserTestEngine, options: RenderWithProvidersOptions = {}) {
    const rendered = render(engine, options);
    const needsYou = await screen.findByRole('region', { name: /^Needs you/ });
    const item = (await within(needsYou).findByText('Ada needs you to sign in')).closest('li');
    if (item === null) throw new Error('no help item');
    await rendered.user.click(within(item).getByRole('button', { name: 'Take over' }));
    await screen.findByRole('heading', { level: 1, name: "Ada's browser" });
    await screen.findByText("You're in control");
    return rendered;
}

describe('the live browser', () => {
    it('places an offered tab exactly once inside the running chat and makes its history read-only after hand-back', async () => {
        const chatId = 'chat-review';
        const engine = createLiveBrowserTestEngine({
            seed: {
                agents: [{ id: 'ada', source: 'Ada\nPERSONA Research' }],
                chats: [
                    {
                        id: chatId,
                        title: 'Review form',
                        createdAt: AT,
                        entries: [
                            { type: 'message', author: { kind: 'agent', key: 'ada' }, content: 'I opened the form.' },
                        ],
                    },
                ],
            },
        });
        const tab = engine.controller.openAgentTab({ chatId, agentId: 'ada', origin: SITE });
        const control = vi.spyOn(engine.client.browser, 'control');
        const { router, user } = render(engine, { path: `/chats/${chatId}` });
        const history = await screen.findByRole('region', { name: 'Messages' });
        expect(within(history).getByText('I opened the form.')).toBeDefined();
        const request = engine.controller.requestBrowserHelp(tab.id, {
            reason: 'confirmation',
            message: 'Please review this unsent form.',
        });
        await within(history).findByText('Please review this unsent form.');
        const take = await within(history).findByRole('button', { name: 'Take over' });
        expect(screen.getAllByRole('button', { name: 'Take over' })).toHaveLength(1);
        expect(control).not.toHaveBeenCalled();
        await user.click(take);
        expect(control).toHaveBeenCalledWith(tab.id, expect.anything(), { expectedRequestId: request.id });
        await user.click(await screen.findByRole('button', { name: 'Hand back to agent' }));
        await router.navigate({ to: '/chats/$chatId', params: { chatId } });
        const reopened = await screen.findByRole('region', { name: 'Messages' });
        expect(await within(reopened).findByText('Handed back to the agent')).toBeDefined();
        expect(within(reopened).queryByRole('button', { name: 'Take over' })).toBeNull();
    });

    it('lets the owner initiate takeover of a running tab directly in the task detail', async () => {
        const engine = createLiveBrowserTestEngine({ seed: createDemoSeed(new Date(AT)) });
        const tab = engine.controller.openAgentTab({ taskId: 'task-weekly-report', origin: SITE });
        engine.controller.openAgentTab({ taskId: 'task-other', origin: OTHER });
        const control = vi.spyOn(engine.client.browser, 'control');
        const { user } = render(engine, { path: '/tasks/task-weekly-report' });
        const tabs = await screen.findByRole('list', { name: "Agent's browser" });
        expect(within(tabs).getByText('on shop.example')).toBeDefined();
        expect(within(tabs).queryByText('on elsewhere.example')).toBeNull();
        expect(control).not.toHaveBeenCalled();
        await user.click(within(tabs).getByRole('button', { name: 'Take over' }));
        expect(await screen.findByText("You're in control")).toBeDefined();
        expect(engine.controller.getBrowserTab(tab.id)?.agentState).toBe('paused');
    });

    it('opens a dedicated window without starting a second channel or binding close to giving up', async () => {
        const { engine, tab } = engineWithHelp();
        let closeWindow: (() => void) | undefined;
        const popup = {
            closed: false,
            show: vi.fn(),
            close: vi.fn(),
            onClose: vi.fn((close: () => void) => {
                closeWindow = close;
            }),
        };
        const open = vi.fn(() => popup);
        const { router, user } = render(engine, { liveBrowserWindows: { open } });
        const needsYou = await screen.findByRole('region', { name: /^Needs you/ });
        await user.click(await within(needsYou).findByRole('button', { name: 'Take over' }));
        expect(open).toHaveBeenCalledWith();
        await waitFor(() => {
            expect(popup.show).toHaveBeenCalledOnce();
        });
        expect(router.state.location.pathname).toBe('/');
        expect(engine.channels()).toBe(0);
        expect(engine.controller.getBrowserTab(tab.id)?.agentState).toBe('paused');
        expect(closeWindow).toBeUndefined();
    });

    it('does not open a stale window or give up a control session if its reserved window closes before the response', async () => {
        const { engine, tab } = engineWithHelp();
        const original = engine.client.browser.control.bind(engine.client.browser);
        const opened = Promise.withResolvers<null>();
        vi.spyOn(engine.client.browser, 'control').mockImplementationOnce(async (...args) => {
            await opened.promise;
            return original(...args);
        });
        const closeSession = vi.spyOn(engine.client.browser, 'end');
        const popup = { closed: false, show: vi.fn(), close: vi.fn(), onClose: vi.fn() };
        const { router, user } = render(engine, { liveBrowserWindows: { open: () => popup } });
        const needsYou = await screen.findByRole('region', { name: /^Needs you/ });
        await user.click(await within(needsYou).findByRole('button', { name: 'Take over' }));
        popup.closed = true;
        opened.resolve(null);
        await waitFor(() => {
            expect(engine.controller.getBrowserTab(tab.id)?.agentState).toBe('paused');
        });
        expect(closeSession).not.toHaveBeenCalled();
        expect(popup.show).not.toHaveBeenCalled();
        expect(engine.channels()).toBe(0);
        expect(router.state.location.pathname).toBe('/');
    });

    it('keeps a standalone viewer in the current window when a popup is blocked', async () => {
        const { engine } = engineWithHelp();
        const { router } = await takeOverFromHome(engine, { liveBrowserWindows: { open: vi.fn(() => null) } });
        expect(router.state.location.pathname).toMatch(/^\/browser\//);
        expect(screen.getByRole('button', { name: 'Open in a new window' })).toBeDefined();
        expect(screen.queryByRole('link', { name: 'Home' })).toBeNull();
    });

    it('drives the v2 address bar and history only within the session policy', async () => {
        const { engine } = engineWithHelp({ channelVersion: 2 });
        const { user, drawer } = await takeOverFromHome(engine);
        const address = screen.getByRole('textbox', { name: 'Remote browser address' });
        await waitFor(() => {
            expect(address).toHaveProperty('readOnly', false);
        });
        expect(address).toHaveProperty('value', SITE);
        expect(screen.getByRole('button', { name: 'Go back' })).toHaveProperty('disabled', true);
        await user.clear(address);
        await user.type(address, 'shop.example/account{Enter}');
        expect(engine.sent).toContainEqual({ type: 'navigate', action: 'go', url: `${SITE}/account` });
        const back = screen.getByRole('button', { name: 'Go back' });
        await waitFor(() => {
            expect(back).toHaveProperty('disabled', false);
        });
        await user.click(back);
        expect(engine.sent).toContainEqual({ type: 'navigate', action: 'back' });
        const forward = screen.getByRole('button', { name: 'Go forward' });
        await waitFor(() => {
            expect(forward).toHaveProperty('disabled', false);
        });
        await user.click(forward);
        expect(engine.sent).toContainEqual({ type: 'navigate', action: 'forward' });
        await user.click(screen.getByRole('button', { name: 'Reload the remote page' }));
        expect(engine.sent).toContainEqual({ type: 'navigate', action: 'reload' });
        await user.clear(address);
        await user.type(address, 'elsewhere.example{Enter}');
        expect((await screen.findByRole('alert')).textContent).toBe('This session can’t open that site.');
        const screenElement = canvas();
        fireEvent.keyDown(screenElement, { key: 'a' });
        expect(inputs(engine)).toEqual([]);
        await waitFor(() => {
            expect(drawer.waiting()).toBeGreaterThan(0);
        });
        await waitFor(() => {
            drawer.release();
            fireEvent.keyDown(screenElement, { key: 'a' });
            expect(inputs(engine).some((message) => 'frame' in message && message.frame > 0)).toBe(true);
        });
    });

    it('shows nothing of it on an engine without browser-tab@1', async () => {
        const engine = createLiveBrowserTestEngine({ capabilities: DEFAULT_CAPABILITIES });
        const listHelp = vi.spyOn(engine.client.browser, 'listHelpRequests');
        const listTabs = vi.spyOn(engine.client.browser, 'listTabs');
        render(engine);
        await screen.findByRole('region', { name: /^Needs you/ });
        await flushLive();
        expect(screen.queryByText(/needs you to sign in/)).toBeNull();
        expect(screen.queryByRole('status', { name: /browser/ })).toBeNull();
        expect(listHelp).not.toHaveBeenCalled();
        expect(listTabs).not.toHaveBeenCalled();
    });

    it('answers a help request in one click after the passkey, then hands the tab back', async () => {
        const { engine, help } = engineWithHelp();
        const control = vi
            .spyOn(engine.client.browser, 'control')
            .mockImplementationOnce(() => problemResponse('step-up-required'));
        const popups = createFakePopups();
        const rendered = render(engine, { popups });
        const needsYou = await screen.findByRole('region', { name: /^Needs you/ });
        const item = (await within(needsYou).findByText('Ada needs you to sign in')).closest('li');
        if (item === null) throw new Error('no help item');
        // The agent's message is model output: text, never markup.
        expect(within(item).getByText(/I hit a login wall at checkout/).textContent).toContain('<img src=x');
        expect(item.querySelector('img')).toBeNull();

        await rendered.user.click(within(item).getByRole('button', { name: 'Take over' }));
        const stepUp = await screen.findByRole('dialog', { name: 'Confirm it is you' });
        await rendered.user.click(within(stepUp).getByRole('button', { name: 'Continue with passkey' }));
        popups.confirm();
        await waitFor(() => {
            expect(control).toHaveBeenCalledTimes(2);
        });
        await screen.findByRole('heading', { level: 1, name: "Ada's browser" });
        expect(await screen.findByText("You're in control")).toBeDefined();
        expect(screen.getByText('on shop.example', { selector: 'span' })).toBeDefined();
        expect(engine.controller.getBrowserTab(help.tabId)?.agentState).toBe('paused');

        fireEvent.keyDown(canvas(), { key: 'Enter' });
        fireEvent.keyUp(canvas(), { key: 'Enter' });
        expect(inputs(engine).map(({ event }) => event)).toEqual([
            { kind: 'key', action: 'down', key: 'Enter', shift: false },
            { kind: 'key', action: 'up', key: 'Enter', shift: false },
        ]);

        await rendered.router.navigate({ to: '/' });
        const bar = (await screen.findByText("You're controlling the agent's browser on shop.example")).closest(
            '[role="status"]',
        );
        if (!(bar instanceof HTMLElement)) throw new Error('no indicator');
        await rendered.user.click(within(bar).getByRole('link', { name: 'Open' }));
        await rendered.user.click(await screen.findByRole('button', { name: 'Hand back to agent' }));
        expect(await screen.findByText('Watching')).toBeDefined();
        expect(engine.controller.getBrowserTab(help.tabId)?.agentState).toBe('working');
        const resolved = await engine.client.browser.getHelpRequest(help.id, AbortSignal.timeout(1_000));
        expect(resolved.kind === 'ok' && resolved.data.resolution?.outcome).toBe('handed-back');
        fireEvent.keyDown(canvas(), { key: 'a' });
        expect(inputs(engine)).toHaveLength(2);
    });

    it('watches a run’s tab read-only and sends no input', async () => {
        const engine = createLiveBrowserTestEngine({
            seed: {
                agents: [{ id: 'ada', source: 'Ada\nPERSONA Research' }],
                runs: [
                    {
                        id: 'run-shop',
                        agentId: 'ada',
                        source: 'member',
                        status: 'running',
                        chatId: null,
                        messageId: null,
                        triggerId: null,
                        retryOf: null,
                        createdBy: 'member-owner',
                        queuedAt: AT,
                        startedAt: AT,
                        completedAt: null,
                        cancelRequestedAt: null,
                        attemptCount: 1,
                        runner: 'claude-code',
                        model: null,
                        progress: { title: 'Buy the parts', now: 'Comparing prices', next: null, items: [] },
                        usage: null,
                        error: null,
                        preview: null,
                        toolCalls: [],
                        outputs: { messages: [], files: [], projectChanges: [] },
                        report: { touchedProjects: [], externalSources: [] },
                    },
                ],
            },
        });
        engine.controller.openAgentTab({ agentId: 'ada', runId: 'run-shop', origin: SITE });
        const { user, drawer } = render(engine, { path: '/runs/run-shop' });
        const tabs = await screen.findByRole('list', { name: "Agent's browser" });
        expect(within(tabs).getByText('Working')).toBeDefined();
        await user.click(within(tabs).getByRole('button', { name: 'Watch' }));
        expect(await screen.findByText('Watching')).toBeDefined();
        expect(await screen.findByText('Now: Comparing prices')).toBeDefined();
        expect(screen.getByRole('img', { name: 'Live view of the tab on shop.example' })).toBeDefined();
        expect(screen.getByText(/Nothing you do here reaches the tab/)).toBeDefined();

        await waitFor(() => {
            expect(drawer.waiting()).toBe(1);
        });
        drawer.release();
        await waitFor(() => {
            expect(engine.sent.some((message) => message.type === 'frame-ack' && message.seq === 2)).toBe(true);
        });
        expect(drawer.drawn).toEqual([2]);

        fireEvent.keyDown(canvas(), { key: 'a' });
        fireEvent.pointerDown(canvas(), { button: 0, clientX: 10, clientY: 10 });
        fireEvent.wheel(canvas(), { deltaY: 100 });
        await flushLive();
        expect(inputs(engine)).toEqual([]);
    });

    it('sends canvas clipboard gestures but leaves the virtual address field local', async () => {
        const text = 'Příliš žluťoučký\nDruhý řádek';
        const { engine } = engineWithHelp({ channelVersion: 3, clipboardText: text });
        const { drawer } = await takeOverFromHome(engine);
        await flushLive();
        drawer.release();
        await flushLive();
        const read = vi.spyOn(navigator.clipboard, 'readText').mockResolvedValue(text);
        const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
        try {
            canvas().focus();
            fireEvent.keyDown(canvas(), { key: 'v', ctrlKey: true });
            const displayed = drawer.drawn.at(-1);
            expect(displayed).toBeDefined();
            expect(engine.sent).toContainEqual({ type: 'frame-ack', seq: displayed });
            await waitFor(() => {
                expect(engine.sent).toContainEqual({
                    type: 'clipboard',
                    action: 'paste',
                    id: 1,
                    frame: displayed,
                    text,
                });
            });
            await flushLive();
            fireEvent.keyDown(canvas(), { key: 'c', metaKey: true });
            await waitFor(() => {
                expect(write).toHaveBeenCalledWith(text);
            });
            const count = engine.sent.filter((message) => message.type === 'clipboard').length;
            const address = screen.getByRole('textbox', { name: 'Remote browser address' });
            address.focus();
            fireEvent.keyDown(address, { key: 'c', ctrlKey: true });
            fireEvent.keyDown(address, { key: 'v', metaKey: true });
            expect(engine.sent.filter((message) => message.type === 'clipboard')).toHaveLength(count);
            expect(read).toHaveBeenCalledTimes(1);

            canvas().focus();
            read.mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'));
            fireEvent.keyDown(canvas(), { key: 'v', ctrlKey: true });
            expect(
                await screen.findByText('Could not read the local clipboard. Allow clipboard access and try again.'),
            ).toBeDefined();
            expect(engine.sent.filter((message) => message.type === 'clipboard')).toHaveLength(count);

            write.mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'));
            fireEvent.keyDown(canvas(), { key: 'c', metaKey: true });
            expect(
                await screen.findByText(
                    'Could not write to the local clipboard. Allow clipboard access and try again.',
                ),
            ).toBeDefined();
        } finally {
            read.mockRestore();
            write.mockRestore();
        }
    });

    it('forwards pointer, wheel and keys in tab coordinates, never arbitrary shortcuts, and keeps no typed text', async () => {
        const { engine } = engineWithHelp();
        const rendered = await takeOverFromHome(engine);
        const screenBox = { left: 100, top: 50, width: 640, height: 400, right: 740, bottom: 450, x: 100, y: 50 };
        vi.spyOn(canvas(), 'getBoundingClientRect').mockReturnValue({ ...screenBox, toJSON: () => screenBox });
        fireEvent.pointerDown(canvas(), { button: 0, buttons: 1, clientX: 420, clientY: 250, pointerId: 1 });
        fireEvent.pointerUp(canvas(), { button: 0, clientX: 420, clientY: 250, pointerId: 1 });
        fireEvent.pointerDown(canvas(), { button: 0, buttons: 1, clientX: 420, clientY: 250, pointerId: 1 });
        fireEvent.pointerDown(canvas(), { button: 3, clientX: 420, clientY: 250 });
        fireEvent.wheel(canvas(), { deltaY: 3, deltaMode: 1, clientX: 740, clientY: 450 });
        fireEvent.pointerMove(canvas(), { buttons: 1, clientX: 900, clientY: 10 });
        await waitFor(() => {
            expect(inputs(engine).some(({ event }) => event.kind === 'pointer' && event.action === 'move')).toBe(true);
        });
        canvas().focus();
        for (const key of SECRET_TYPING) fireEvent.keyDown(canvas(), { key });
        fireEvent.keyDown(canvas(), { key: 'v', metaKey: true });
        fireEvent.keyDown(canvas(), { key: 'c', ctrlKey: true });
        fireEvent.keyDown(canvas(), { key: 'F12' });
        fireEvent.keyDown(canvas(), { key: 'Shift', shiftKey: true });
        fireEvent.keyDown(canvas(), { key: 'A', shiftKey: true });
        fireEvent.contextMenu(canvas());

        const events = inputs(engine).map(({ event }) => event);
        expect(events.slice(0, 4)).toEqual([
            { kind: 'pointer', action: 'down', x: 640, y: 400, button: 'left', clicks: 1 },
            { kind: 'pointer', action: 'up', x: 640, y: 400, button: 'left', clicks: 1 },
            { kind: 'pointer', action: 'down', x: 640, y: 400, button: 'left', clicks: 2 },
            { kind: 'wheel', x: 1279.99, y: 799.99, deltaX: 0, deltaY: 48 },
        ]);
        expect(events).toContainEqual({ kind: 'pointer', action: 'move', x: 1279.99, y: 0, button: 'left', clicks: 0 });
        const keys = events.flatMap((event) => (event.kind === 'key' ? [event.key] : []));
        expect(keys).toEqual([...SECRET_TYPING, 'A']);

        // What the member typed lives in no query or mutation, nor in the engine's audit log.
        const cached = JSON.stringify([
            rendered.queryClient
                .getQueryCache()
                .getAll()
                .map((query) => query.state.data),
            rendered.queryClient
                .getMutationCache()
                .getAll()
                .map((mutation) => mutation.state.variables),
        ]);
        expect(cached).not.toContain('"key"');
        expect(cached).not.toMatch(/h.?u.?n.?t.?e.?r/);

        fireEvent.keyDown(canvas(), { key: 'Escape', shiftKey: true });
        expect(document.activeElement).not.toBe(canvas());
    });

    it('shows a blocked origin and sends nothing until the tab is back', async () => {
        const { engine, tab } = engineWithHelp();
        await takeOverFromHome(engine);
        engine.controller.navigateBrowserTab(tab.id, { kind: 'web', origin: OTHER });
        expect(await screen.findByText('Page hidden')).toBeDefined();
        expect(screen.getByText(/The tab went to elsewhere\.example, which this session can't show/)).toBeDefined();
        fireEvent.keyDown(canvas(), { key: 'a' });
        expect(inputs(engine)).toEqual([]);

        engine.controller.navigateBrowserTab(tab.id, { kind: 'secret-page' });
        expect(await screen.findByText(/a page with secrets, which is never shown/)).toBeDefined();
        engine.controller.navigateBrowserTab(tab.id, { kind: 'browser-page' });
        expect(await screen.findByText(/a page of the browser itself/)).toBeDefined();

        engine.controller.navigateBrowserTab(tab.id, { kind: 'web', origin: SITE });
        expect(await screen.findByText("You're in control")).toBeDefined();
        fireEvent.keyDown(canvas(), { key: 'a' });
        expect(inputs(engine)).toHaveLength(1);
    });

    it.each([
        ['expired', 'The session reached its 10-minute limit.'],
        ['idle', 'The session ended after 2 minutes without input.'],
    ] as const)('says why the session ended: %s', async (what, text) => {
        const { engine } = engineWithHelp();
        const { router } = await takeOverFromHome(engine);
        const sessionId = router.state.location.pathname.split('/').at(-1) ?? '';
        expect(engine.controller.elapseBrowserSession(sessionId, what)).toBe(true);
        expect(await screen.findByText(text)).toBeDefined();
        expect(screen.getByText('Ended')).toBeDefined();
        expect(screen.queryByText(/You're controlling the agent's browser/)).toBeNull();
        expect(screen.queryByRole('button', { name: 'Hand back to agent' })).toBeNull();
    });

    it('says when the agent closed the tab, and watches again on request', async () => {
        const { engine, tab } = engineWithHelp();
        const { user } = await takeOverFromHome(engine);
        engine.controller.closeAgentTab(tab.id);
        expect(await screen.findByText('The agent closed the tab.')).toBeDefined();
        const again = vi
            .spyOn(engine.client.browser, 'watch')
            .mockImplementationOnce(() => problemResponse('browser-tab-full'));
        await user.click(screen.getByRole('button', { name: 'Watch again' }));
        expect(await screen.findByText(/Too many people are in this tab/)).toBeDefined();
        expect(again).toHaveBeenCalledOnce();
    });

    it('keeps an indicator in the shell while the session is live, and ends it from there', async () => {
        const { engine, tab } = engineWithHelp();
        const { router, user } = await takeOverFromHome(engine);
        await router.navigate({ to: '/' });
        const bar = (await screen.findByText("You're controlling the agent's browser on shop.example")).closest(
            '[role="status"]',
        );
        if (!(bar instanceof HTMLElement)) throw new Error('no indicator');
        // Away from the viewer, frames pause.
        await waitFor(() => {
            expect(engine.sent.at(-1)).toMatchObject({ type: 'view', visible: false });
        });
        await user.click(within(bar).getByRole('link', { name: 'Open' }));
        await screen.findByRole('heading', { level: 1, name: "Ada's browser" });
        await router.navigate({ to: '/' });
        const again = (await screen.findByText(/You're controlling the agent's browser/)).closest('[role="status"]');
        if (!(again instanceof HTMLElement)) throw new Error('no indicator');
        await user.click(within(again).getByRole('button', { name: 'Give up control' }));
        await waitFor(() => {
            expect(screen.queryByText(/You're controlling the agent's browser/)).toBeNull();
        });
        expect(engine.controller.getBrowserTab(tab.id)?.agentState).toBe('working');
    });

    it('ends the session from the overflow menu', async () => {
        const { engine, tab, help } = engineWithHelp();
        const { user } = await takeOverFromHome(engine);
        await user.click(screen.getByRole('button', { name: 'More browser actions' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Give up control' }));
        expect(await screen.findByText('The session ended.')).toBeDefined();
        expect(engine.controller.getBrowserTab(tab.id)?.participants).toBe(0);
        const outcome = await engine.client.browser.getHelpRequest(help.id, AbortSignal.timeout(1_000));
        expect(outcome).toMatchObject({ kind: 'ok', data: { resolution: { outcome: 'ended' } } });
    });

    it('can take back the same waiting handoff after its previous viewer goes idle', async () => {
        const { engine, tab, help } = engineWithHelp();
        const { router, user } = await takeOverFromHome(engine);
        const sessionId = router.state.location.pathname.split('/').at(-1);
        if (sessionId === undefined) throw new Error('no controlling session');
        expect(engine.controller.elapseBrowserSession(sessionId, 'idle')).toBe(true);
        const take = await screen.findByRole('button', { name: 'Take control' });
        expect(engine.controller.getBrowserTab(tab.id)).toMatchObject({
            agentState: 'waiting',
            helpRequestId: help.id,
        });
        await user.click(take);
        expect(await screen.findByText("You're in control")).toBeDefined();
        expect(router.state.location.pathname).not.toContain(sessionId);
        expect(engine.controller.getBrowserTab(tab.id)).toMatchObject({ agentState: 'paused', helpRequestId: help.id });
    });

    it('does not report a give-up when the engine refuses to return control', async () => {
        const { engine, tab } = engineWithHelp();
        vi.spyOn(engine.client.browser, 'end').mockImplementationOnce(() => problemResponse('browser-busy'));
        const { user } = await takeOverFromHome(engine);
        await user.click(screen.getByRole('button', { name: 'More browser actions' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Give up control' }));
        expect(await screen.findByText(/Could not confirm that control was returned/)).toBeDefined();
        expect(screen.getByText("You're in control")).toBeDefined();
        expect(engine.controller.getBrowserTab(tab.id)?.agentState).toBe('paused');
    });

    it('reattaches to a session after a reload and takes control after the passkey', async () => {
        const engine = createLiveBrowserTestEngine();
        const tab = engine.controller.openAgentTab({ agentId: 'ada', origin: SITE });
        const take = vi
            .spyOn(engine.client.browser, 'takeControl')
            .mockImplementationOnce(() => problemResponse('step-up-required'));
        const opened = await engine.client.browser.watch(tab.id, AbortSignal.timeout(1_000));
        if (opened.kind !== 'ok') throw new Error('not opened');
        const popups = createFakePopups();
        const { user } = render(engine, { path: `/browser/${opened.data.id}`, popups });
        expect(await screen.findByText('Watching')).toBeDefined();
        await user.click(await screen.findByRole('button', { name: 'Take control' }));
        const stepUp = await screen.findByRole('dialog', { name: 'Confirm it is you' });
        await user.click(within(stepUp).getByRole('button', { name: 'Continue with passkey' }));
        popups.confirm();
        await waitFor(() => {
            expect(take).toHaveBeenCalledTimes(2);
        });
        expect(await screen.findByText("You're in control")).toBeDefined();
        expect(engine.controller.getBrowserTab(tab.id)?.agentState).toBe('paused');
    });

    it('shows an ended session read after a reload without making it current', async () => {
        const engine = createLiveBrowserTestEngine();
        const tab = engine.controller.openAgentTab({ agentId: 'ada', origin: SITE });
        const opened = await engine.client.browser.watch(tab.id, AbortSignal.timeout(1_000));
        if (opened.kind !== 'ok') throw new Error('not opened');
        engine.controller.elapseBrowserSession(opened.data.id, 'expired');
        render(engine, { path: `/browser/${opened.data.id}` });
        expect(await screen.findByText('The session reached its 10-minute limit.')).toBeDefined();
        expect(engine.channels()).toBe(0);
    });

    it('says when a session is not this sign-in’s', async () => {
        const engine = createLiveBrowserTestEngine();
        render(engine, { path: '/browser/live-missing' });
        expect(await screen.findByText(/This browser session isn't available/)).toBeDefined();
    });

    it('names each kind of help an agent asks for', async () => {
        const engine = createLiveBrowserTestEngine();
        for (const reason of ['captcha', 'confirmation', 'blocked', 'other'] as const) {
            const tab = engine.controller.openAgentTab({ agentId: 'ada', origin: SITE });
            engine.controller.requestBrowserHelp(tab.id, { reason, message: '' });
        }
        render(engine);
        const needsYou = await screen.findByRole('region', { name: /^Needs you/ });
        for (const title of [
            'Ada needs you to solve a check',
            'Ada needs you to confirm a step',
            'Ada is stuck on a page',
            'Ada needs your help in the browser',
        ]) {
            expect(await within(needsYou).findByText(title)).toBeDefined();
        }
    });

    it('takes over by itself on return from a full-page passkey check', async () => {
        const { engine } = engineWithHelp();
        const storage = createMemoryStorage();
        const control = vi
            .spyOn(engine.client.browser, 'control')
            .mockImplementationOnce(() => problemResponse('step-up-required'));
        const first = render(engine, { storage, popups: createFakePopups({ blocked: true }) });
        const needsYou = await screen.findByRole('region', { name: /^Needs you/ });
        const item = (await within(needsYou).findByText('Ada needs you to sign in')).closest('li');
        if (item === null) throw new Error('no help item');
        await first.user.click(within(item).getByRole('button', { name: 'Take over' }));
        const stepUp = await screen.findByRole('dialog', { name: 'Confirm it is you' });
        await first.user.click(within(stepUp).getByRole('button', { name: 'Continue with passkey' }));
        expect(first.location.assign).toHaveBeenCalledOnce();
        first.unmount();

        render(engine, { storage });
        expect(await screen.findByText("You're in control")).toBeDefined();
        expect(control).toHaveBeenCalledTimes(2);
    });

    it('says when someone else already controls the tab', async () => {
        const { engine } = engineWithHelp();
        vi.spyOn(engine.client.browser, 'control').mockImplementationOnce(() =>
            problemResponse('browser-tab-controlled'),
        );
        const { user } = render(engine);
        const needsYou = await screen.findByRole('region', { name: /^Needs you/ });
        const item = (await within(needsYou).findByText('Ada needs you to sign in')).closest('li');
        if (item === null) throw new Error('no help item');
        await user.click(within(item).getByRole('button', { name: 'Take over' }));
        expect(await screen.findByText('Someone else is controlling this tab.')).toBeDefined();
    });

    it('dismisses a help request from its overflow menu', async () => {
        const { engine, help } = engineWithHelp();
        const { user } = render(engine);
        const needsYou = await screen.findByRole('region', { name: /^Needs you/ });
        await within(needsYou).findByText('Ada needs you to sign in');
        await user.click(within(needsYou).getByRole('button', { name: 'Help request actions' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Dismiss' }));
        expect(await screen.findByText(/Dismissed\. The agent goes on without your help/)).toBeDefined();
        await waitFor(() => {
            expect(screen.queryByText('Ada needs you to sign in')).toBeNull();
        });
        const resolved = await engine.client.browser.getHelpRequest(help.id, AbortSignal.timeout(1_000));
        expect(resolved.kind === 'ok' && resolved.data.resolution?.outcome).toBe('dismissed');
    });

    it('lets a member without control watch a help request but not take it over', async () => {
        const { engine } = engineWithHelp({
            member: {
                permissions: ['browser.watch', 'agents.read', 'chats.read', 'runs.read', 'tasks.read'],
                role: 'member',
            },
        });
        const { user } = render(engine);
        const needsYou = await screen.findByRole('region', { name: /^Needs you/ });
        const item = (await within(needsYou).findByText('Ada needs you to sign in')).closest('li');
        if (item === null) throw new Error('no help item');
        expect(within(item).queryByRole('button', { name: 'Take over' })).toBeNull();
        expect(within(item).queryByRole('button', { name: 'Help request actions' })).toBeNull();
        await user.click(within(item).getByRole('button', { name: 'Watch' }));
        expect(await screen.findByText('Agent waiting for help')).toBeDefined();
        expect(screen.queryByRole('button', { name: 'Take control' })).toBeNull();
    });

    it('opens a sign-in tab from a Wallet login and ends it when done', async () => {
        const engine = createLiveBrowserTestEngine({
            seed: {
                wallet: {
                    records: [
                        {
                            id: 'login-github',
                            label: 'github.com',
                            origin: 'https://github.com',
                            username: 'ada@example.com',
                            fields: [],
                            updatedAt: AT,
                            lastUse: null,
                            verification: null,
                        },
                    ],
                },
            },
        });
        const { user, router } = render(engine, { path: '/wallet' });
        const logins = await screen.findByRole('region', { name: 'Saved logins' });
        await user.click(await within(logins).findByRole('button', { name: 'Sign in manually' }));
        expect(await screen.findByRole('heading', { level: 1, name: 'Sign in on github.com' })).toBeDefined();
        expect(await screen.findByText(/Your clicks and keys go to the site/)).toBeDefined();
        await router.navigate({ to: '/wallet' });
        expect(await screen.findByText("You're signing in on github.com in the project's browser")).toBeDefined();
        router.history.back();
        await user.click(await screen.findByRole('button', { name: 'Done' }));
        expect(await screen.findByText('The session ended.')).toBeDefined();
        expect(screen.queryByRole('button', { name: 'Watch again' })).toBeNull();
    });

    it('opens the current request through a Wallet-only engine without offering desktop access', async () => {
        const engine = createLiveBrowserTestEngine({
            capabilities: [...DEFAULT_CAPABILITIES, KNOWN_CAPABILITIES.walletSignIn],
        });
        const request = engine.controller.requestWalletLogin({
            origin: SITE,
            account: 'ada@example.test',
            problem: 'rejected',
            fields: [],
            recordId: null,
            reason: 'Complete sign-in.',
            tasks: ['Publish'],
            agents: ['Ada'],
        });
        const open = vi.spyOn(engine.client.browser, 'openSignIn');
        const { user } = render(engine, { path: '/wallet' });
        const requests = await screen.findByRole('region', { name: 'Agents are waiting' });
        await user.click(within(requests).getByRole('button', { name: 'Sign in manually' }));
        expect(await screen.findByRole('heading', { name: 'Sign in on shop.example' })).toBeDefined();
        expect(open.mock.calls[0]?.[0]).toMatchObject({
            browser: null,
            origin: SITE,
            wallet: { kind: 'request', id: request.id, step: request.step },
        });
        expect(screen.queryByRole('link', { name: 'Control the whole computer' })).toBeNull();
    });

    it.each([
        { origin: SITE, capabilities: [] },
        { origin: 'http://intranet.example', capabilities: [KNOWN_CAPABILITIES.walletSignIn] },
    ])('offers no manual sign-in when a sign-in tab cannot open for $origin', async ({ origin, capabilities }) => {
        const engine = createLiveBrowserTestEngine({ capabilities: [...DEFAULT_CAPABILITIES, ...capabilities] });
        engine.controller.requestWalletLogin({
            origin,
            account: 'ada@example.test',
            problem: 'rejected',
            fields: [],
            recordId: null,
            reason: 'Complete sign-in.',
            tasks: ['Publish'],
            agents: ['Ada'],
        });
        render(engine, { path: '/wallet' });
        const requests = await screen.findByRole('region', { name: 'Agents are waiting' });
        expect(within(requests).queryByRole('button', { name: 'Sign in manually' })).toBeNull();
        expect(within(requests).queryByRole('link', { name: 'Control the whole computer' })).toBeNull();
    });

    it('reconnects within the session after the channel drops', async () => {
        const { engine } = engineWithHelp();
        await takeOverFromHome(engine);
        engine.drop();
        expect(await screen.findByText('Reconnecting')).toBeDefined();
        expect(await screen.findByText("You're in control", {}, { timeout: 3_000 })).toBeDefined();
        expect(engine.channels()).toBe(2);
    });
});

describe('the standalone project browser', () => {
    it('does not open a manual tab when browser profiles cannot be loaded', async () => {
        const engine = createLiveBrowserTestEngine({
            capabilities: [...DEFAULT_CAPABILITIES, KNOWN_CAPABILITIES.browserTab, KNOWN_CAPABILITIES.manualBrowser],
        });
        vi.spyOn(engine.client.browser, 'manualTools').mockImplementation(() => problemResponse('forbidden'));
        const open = vi.spyOn(engine.client.browser, 'openManual');
        render(engine, { path: '/browser' });
        expect(await screen.findByText('Could not load browser profiles.', {}, { timeout: 5000 })).toBeDefined();
        expect(screen.getByText('No agent tabs are open.')).toBeDefined();
        expect(screen.getByRole('button', { name: 'Open tab' })).toHaveProperty('disabled', true);
        expect(open).not.toHaveBeenCalled();
    });

    it('opens the project profile, keeps agent tabs separate and closes only manual tabs on exit', async () => {
        const engine = createLiveBrowserTestEngine({
            capabilities: [...DEFAULT_CAPABILITIES, KNOWN_CAPABILITIES.browserTab, KNOWN_CAPABILITIES.manualBrowser],
            channelVersion: 3,
        });
        engine.controller.openAgentTab({ agentId: 'ada', origin: SITE });
        const open = vi.spyOn(engine.client.browser, 'openManual');
        const end = vi.spyOn(engine.client.browser, 'end');
        const { user, router } = render(engine, { path: '/browser' });
        await screen.findByRole('heading', { name: 'My tabs' });
        await screen.findByRole('heading', { name: 'Agent tabs' });
        const address = screen.getByRole('textbox', { name: 'Website (HTTPS)' });
        expect(address).toHaveProperty('placeholder', 'github.com');
        await user.type(address, 'http://github.com');
        await user.click(screen.getByRole('button', { name: 'Open tab' }));
        expect(await screen.findByText('Enter a valid HTTPS address.')).toBeDefined();
        expect(open).not.toHaveBeenCalled();
        await user.clear(address);
        await user.type(address, 'https://localhost');
        await user.click(screen.getByRole('button', { name: 'Open tab' }));
        expect(open).not.toHaveBeenCalled();
        await user.clear(address);
        await user.type(address, 'github.com/login');
        await user.click(screen.getByRole('button', { name: 'Open tab' }));
        await screen.findByRole('button', { name: 'https://github.com · default' });
        expect(open).toHaveBeenCalledWith(
            { browser: 'default', origin: 'https://github.com', url: 'https://github.com/login' },
            expect.anything(),
        );
        await router.navigate({ to: '/' });
        await waitFor(() => {
            expect(end).toHaveBeenCalledTimes(1);
        });
    });
});
