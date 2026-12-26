import { Toaster, UiProvider } from '@ptbk/ui';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useSyncExternalStore } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { BrowserProvider } from '../../app/browser-context';
import { createUiMessages } from '../../app/ui-messages';
import { createFakeLocation } from '../../testing/fake-location';
import { createFakeMatchMedia } from '../../testing/fake-match-media';
import { createLiveBrowserTestEngine, createManualDrawer, flushLive } from '../../testing/live-browser-engine';
import type { DesktopLiveBrowserBridge } from './live-channel';
import { LiveScreen } from './live-screen';
import { createLiveSession } from './live-session';
import type { LiveSession } from './live-session';

function Viewer({ session }: { readonly session: LiveSession }) {
    const view = useSyncExternalStore(session.subscribe, session.getView);
    return <LiveScreen session={session} view={view} label="Remote page" hintId="remote-hint" />;
}

async function open(options: Parameters<typeof createLiveBrowserTestEngine>[0], origin = 'https://engine.localhost') {
    const engine = createLiveBrowserTestEngine(options);
    const tab = engine.controller.openAgentTab({ agentId: 'ada', origin: 'https://shop.example' });
    const response = await engine.client.browser.control(tab.id, new AbortController().signal);
    if (response.kind !== 'ok') throw new Error('could not take control');
    const session = createLiveSession({ engineApi: engine.client, openChannel: engine.openLiveChannel }, response.data);
    await flushLive();
    const drawer = createManualDrawer();
    userEvent.setup();
    const rendered = render(
        <BrowserProvider
            browser={{
                storage: undefined,
                matchMedia: createFakeMatchMedia().matchMedia,
                location: createFakeLocation('/', origin),
                fetch: globalThis.fetch,
                timeZone: 'UTC',
                windowScope: window,
                frameDrawer: () => drawer,
            }}
        >
            <UiProvider messages={createUiMessages()} locale="en">
                <input aria-label="Local address" />
                <Viewer session={session} />
                <Toaster />
            </UiProvider>
        </BrowserProvider>,
    );
    await act(async () => {
        await flushLive();
        drawer.release();
        await flushLive();
    });
    const canvas = screen.getByRole('application', { name: 'Remote page' });
    expect(session.getView().hasFrame).toBe(true);
    return {
        canvas,
        sent: () => engine.sent.filter((message) => message.type === 'clipboard'),
        close: () => {
            rendered.unmount();
            session.dispose();
        },
    };
}

describe('clipboard feedback on the controlled live screen', () => {
    it('reports an empty remote selection and an oversized paste without overwriting either clipboard', async () => {
        const { canvas, sent, close } = await open({ channelVersion: 3, clipboardText: '' });
        const read = vi.spyOn(navigator.clipboard, 'readText').mockResolvedValue('😀'.repeat(4096));
        const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
        try {
            canvas.focus();
            fireEvent.keyDown(canvas, { key: 'c', ctrlKey: true });
            expect(await screen.findByText('Select text on the remote page before copying.')).toBeDefined();
            expect(write).not.toHaveBeenCalled();

            fireEvent.keyDown(canvas, { key: 'v', metaKey: true });
            expect(
                await screen.findByText(
                    'This text is too large for a clipboard transfer (4 KiB including message overhead).',
                ),
            ).toBeDefined();
            expect(read).toHaveBeenCalledOnce();
            expect(sent()).toHaveLength(1);
        } finally {
            read.mockRestore();
            write.mockRestore();
            close();
        }
    });

    it('reports refused remote transfers and ignores repeats, releases and an unfocused viewer', async () => {
        const { canvas, sent, close } = await open({ channelVersion: 3 });
        const read = vi.spyOn(navigator.clipboard, 'readText').mockResolvedValue('local text');
        const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
        const failure = 'Clipboard transfer failed. Check that you still control the displayed page and try again.';
        try {
            fireEvent.keyDown(canvas, { key: 'c', metaKey: true });
            canvas.focus();
            fireEvent.keyDown(canvas, { key: 'c', metaKey: true, repeat: true });
            fireEvent.keyUp(canvas, { key: 'v', ctrlKey: true });
            expect(sent()).toEqual([]);

            fireEvent.keyDown(canvas, { key: 'c', metaKey: true });
            expect(await screen.findByText(failure)).toBeDefined();
            expect(write).not.toHaveBeenCalled();

            fireEvent.keyDown(canvas, { key: 'v', ctrlKey: true });
            await waitFor(() => {
                expect(sent()).toHaveLength(2);
                expect(screen.getAllByText(failure)).toHaveLength(2);
            });
            expect(read).toHaveBeenCalledOnce();
        } finally {
            read.mockRestore();
            write.mockRestore();
            close();
        }
    });

    it('does not attempt clipboard access when the engine lacks clipboard support', async () => {
        const { canvas, sent, close } = await open({ channelVersion: 2 });
        const read = vi.spyOn(navigator.clipboard, 'readText');
        try {
            canvas.focus();
            fireEvent.keyDown(canvas, { key: 'v', metaKey: true });
            expect(await screen.findByText('Clipboard transfer requires an updated Promptbook engine.')).toBeDefined();
            expect(read).not.toHaveBeenCalled();
            expect(sent()).toEqual([]);
        } finally {
            read.mockRestore();
            close();
        }
    });

    it('starts a promise-backed clipboard write in the original keyboard gesture', async () => {
        const text = 'Příliš žluťoučký\nDruhý řádek';
        const { canvas, sent, close } = await open({ channelVersion: 3, clipboardText: text });
        class PromiseClipboardItem {
            private readonly data: Record<string, Promise<Blob>>;
            constructor(data: Record<string, Promise<Blob>>) {
                this.data = data;
            }
            getType(type: string): Promise<Blob> {
                const value = this.data[type];
                return value ?? Promise.reject(new Error('unsupported clipboard type'));
            }
        }
        vi.stubGlobal('ClipboardItem', PromiseClipboardItem);
        const copied = vi.fn<(value: string | ArrayBuffer | null) => void>();
        const write = vi.spyOn(navigator.clipboard, 'write').mockImplementation(async (items) => {
            const item = items[0];
            if (item === undefined) throw new Error('missing clipboard item');
            const blob = await item.getType('text/plain');
            const reader = new FileReader();
            await new Promise<void>((resolve, reject) => {
                reader.onload = () => {
                    copied(reader.result);
                    resolve();
                };
                reader.onerror = () => {
                    reject(new Error('could not read clipboard blob'));
                };
                reader.readAsText(blob);
            });
        });
        try {
            canvas.focus();
            fireEvent.keyDown(canvas, { key: 'c', metaKey: true });
            expect(write).toHaveBeenCalledOnce();
            expect(copied).not.toHaveBeenCalled();
            expect(sent()[0]).toMatchObject({ action: 'copy' });
            await waitFor(() => {
                expect(copied).toHaveBeenCalledWith(text);
            });
        } finally {
            write.mockRestore();
            close();
            vi.unstubAllGlobals();
        }
    });

    it('uses the desktop clipboard bridge only for focused gestures and cancels a late read when focus moves', async () => {
        const text = 'Příliš žluťoučký\nDruhý řádek';
        const read = vi.fn(() => Promise.resolve(text));
        const write = vi.fn(() => Promise.resolve());
        const focus = vi.fn<(focused: boolean) => void>();
        const bridge: DesktopLiveBrowserBridge = {
            open: () => ({ send: () => undefined, close: () => undefined }),
            setClipboardFocus: focus,
            readClipboard: read,
            writeClipboard: write,
        };
        vi.stubGlobal('ptbkDesktopLiveBrowser', bridge);
        const { canvas, sent, close } = await open(
            { channelVersion: 3, clipboardText: text },
            'https://desktop.localhost',
        );
        const browserRead = vi.spyOn(navigator.clipboard, 'readText');
        const browserWrite = vi.spyOn(navigator.clipboard, 'writeText');
        try {
            canvas.focus();
            expect(focus).toHaveBeenLastCalledWith(true);
            fireEvent.keyDown(canvas, { key: 'v', ctrlKey: true });
            await waitFor(() => {
                expect(sent()[0]).toMatchObject({ action: 'paste', text });
            });
            await act(() => flushLive());
            fireEvent.keyDown(canvas, { key: 'c', metaKey: true });
            await waitFor(() => {
                expect(write).toHaveBeenCalledWith(text);
            });

            read.mockRejectedValueOnce(new Error('clipboard-too-large'));
            fireEvent.keyDown(canvas, { key: 'v', ctrlKey: true });
            expect(
                await screen.findByText(
                    'This text is too large for a clipboard transfer (4 KiB including message overhead).',
                ),
            ).toBeDefined();

            const pending = Promise.withResolvers<string>();
            read.mockReturnValueOnce(pending.promise);
            fireEvent.keyDown(canvas, { key: 'v', metaKey: true });
            const address = screen.getByRole('textbox', { name: 'Local address' });
            address.focus();
            expect(focus).toHaveBeenLastCalledWith(false);
            fireEvent.keyDown(address, { key: 'v', ctrlKey: true });
            await act(async () => {
                pending.resolve('must not leave the window');
                await flushLive();
            });
            expect(sent()).toHaveLength(2);
            expect(browserRead).not.toHaveBeenCalled();
            expect(browserWrite).not.toHaveBeenCalled();
        } finally {
            browserRead.mockRestore();
            browserWrite.mockRestore();
            close();
            vi.unstubAllGlobals();
        }
    });
});
