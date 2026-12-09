import { LiveSessionId } from '@ptbk/engine-api';
import { describe, expect, it, vi } from 'vitest';

import {
    createAppLiveChannels,
    createDesktopLiveChannels,
    createWebSocketLiveChannels,
    desktopLiveBrowserBridge,
    liveChannelUrl,
} from './live-channel';

const SESSION = LiveSessionId.parse('live-1');
const locationFor = (origin: string) => ({
    origin,
    pathname: `/browser/${SESSION}`,
    search: '',
    hash: '',
    assign: vi.fn(),
});

const channelHandlers = () => ({ onOpen: vi.fn(), onMessage: vi.fn(), onClose: vi.fn() });

class FakeSocket extends EventTarget {
    static readonly OPEN = 1;
    static last: FakeSocket | null = null;
    readyState = 0;
    binaryType = 'blob';
    readonly sent: string[] = [];
    readonly close = vi.fn();
    readonly url: URL;
    readonly protocol: string;
    constructor(url: URL, protocol: string) {
        super();
        this.url = url;
        this.protocol = protocol;
        FakeSocket.last = this;
    }
    send(text: string) {
        this.sent.push(text);
    }
}

describe('the live channel over a WebSocket', () => {
    it('attaches on the engine origin with the ptbk-live subprotocol and nothing secret in the URL', () => {
        expect(liveChannelUrl('https://engine.example', SESSION).href).toBe(
            'wss://engine.example/api/v1/live-sessions/live-1/channel',
        );
        expect(liveChannelUrl('http://127.0.0.1:4173', SESSION).href).toBe(
            'ws://127.0.0.1:4173/api/v1/live-sessions/live-1/channel',
        );
    });

    it('passes text and media through, sends only while open and closes cleanly', () => {
        const open = createWebSocketLiveChannels('https://engine.example', FakeSocket as unknown as typeof WebSocket);
        const handlers = { onOpen: vi.fn(), onMessage: vi.fn(), onClose: vi.fn() };
        const channel = open(SESSION, handlers);
        const socket = FakeSocket.last;
        if (socket === null) throw new Error('no socket');
        expect(socket.protocol).toBe('ptbk-live');
        expect(socket.binaryType).toBe('arraybuffer');
        channel.send('early');
        expect(socket.sent).toEqual([]);

        socket.readyState = FakeSocket.OPEN;
        socket.dispatchEvent(new Event('open'));
        expect(handlers.onOpen).toHaveBeenCalledOnce();
        channel.send('{"type":"end"}');
        expect(socket.sent).toEqual(['{"type":"end"}']);

        socket.dispatchEvent(new MessageEvent('message', { data: '{"type":"hello","version":1}' }));
        socket.dispatchEvent(new MessageEvent('message', { data: new Uint8Array([1, 2]).buffer }));
        socket.dispatchEvent(new MessageEvent('message', { data: 42 }));
        expect(handlers.onMessage.mock.calls).toEqual([['{"type":"hello","version":1}'], [new Uint8Array([1, 2])]]);

        channel.close();
        expect(socket.close).toHaveBeenCalledWith(1000);
        socket.dispatchEvent(new Event('close'));
        expect(handlers.onClose).toHaveBeenCalledOnce();
    });
});

describe('the live channel in the desktop project viewer', () => {
    it('uses the preload bridge only on the exact desktop project origin', () => {
        const bridge = { open: vi.fn() };
        const windowScope = { ptbkDesktopLiveBrowser: bridge } as unknown as Window;
        const withOrigin = (origin: string) =>
            desktopLiveBrowserBridge({
                location: locationFor(origin),
                windowScope,
            });
        expect(withOrigin('https://desktop.localhost')).toBe(bridge);
        expect(withOrigin('http://desktop.localhost')).toBeUndefined();
        expect(withOrigin('https://desktop.localhost:443')).toBeUndefined();
        expect(withOrigin('https://desktop.localhost:444')).toBeUndefined();
        expect(withOrigin('https://user@desktop.localhost')).toBeUndefined();
        expect(withOrigin('https://desktop.localhost.example')).toBeUndefined();
        expect(withOrigin('null')).toBeUndefined();
    });

    it('prefers an injected channel and otherwise uses the native adapter on the desktop project origin', async () => {
        const native = {
            open: vi.fn((_id: string, receive: (event: unknown) => void) => {
                receive({ type: 'open' });
                return { send: vi.fn(), close: vi.fn() };
            }),
        };
        const browser = {
            location: locationFor('https://desktop.localhost'),
            windowScope: { ptbkDesktopLiveBrowser: native } as unknown as Window,
        };
        const injected = vi.fn();
        expect(createAppLiveChannels({ ...browser, openLiveChannel: injected })).toBe(injected);
        expect(native.open).not.toHaveBeenCalled();

        const handlers = channelHandlers();
        const channel = createAppLiveChannels(browser)(SESSION, handlers);
        expect(native.open).toHaveBeenCalledWith(SESSION, expect.any(Function));
        await Promise.resolve();
        expect(handlers.onOpen).toHaveBeenCalledOnce();
        channel.close();
    });

    it('uses the engine-origin WebSocket when no valid native channel is available', () => {
        vi.stubGlobal('WebSocket', FakeSocket);
        try {
            const incompleteScope = { ptbkDesktopLiveBrowser: { open: true } } as unknown as Window;
            for (const [origin, scope] of [
                ['https://desktop.localhost', undefined],
                ['https://desktop.localhost', incompleteScope],
                ['https://engine.example', { ptbkDesktopLiveBrowser: { open: vi.fn() } } as unknown as Window],
            ] as const) {
                const handlers = channelHandlers();
                const channel = createAppLiveChannels({ location: locationFor(origin), windowScope: scope })(
                    SESSION,
                    handlers,
                );
                const socket = FakeSocket.last;
                if (socket === null) throw new Error('no socket');
                expect(socket.url.href).toBe(liveChannelUrl(origin, SESSION).href);
                socket.dispatchEvent(new Event('open'));
                expect(handlers.onOpen).toHaveBeenCalledOnce();
                channel.close();
            }
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('relays one open, typed text and frames in order, and one close from the preload', async () => {
        const transport = { send: vi.fn(), close: vi.fn() };
        const handlers = { onOpen: vi.fn(), onMessage: vi.fn(), onClose: vi.fn() };
        let notify: (event: unknown) => void = () => undefined;
        const open = vi.fn((_id: string, receive: (event: unknown) => void) => {
            notify = receive;
            receive({ type: 'message', data: 'before the native socket opened' });
            receive({ type: 'open' });
            receive({ type: 'open' });
            return transport;
        });
        const channel = createDesktopLiveChannels({ open })(SESSION, handlers);
        channel.send('too early');
        expect(transport.send).not.toHaveBeenCalled();
        expect(handlers.onOpen).not.toHaveBeenCalled();
        expect(open).toHaveBeenCalledWith(SESSION, expect.any(Function));
        await Promise.resolve();
        expect(handlers.onOpen).toHaveBeenCalledOnce();
        channel.send('{"type":"view"}');
        expect(transport.send).toHaveBeenCalledWith('{"type":"view"}');

        notify({ type: 'message', data: 'state' });
        notify({ type: 'message', data: new Uint8Array([0, 1]) });
        notify({ type: 'message', data: new Uint8Array([2, 3]).buffer });
        notify({ type: 'message', data: 42 });
        notify({ type: 'close' });
        notify({ type: 'message', data: 'after close' });
        channel.send('while callback is queued');
        await Promise.resolve();
        expect(handlers.onMessage.mock.calls).toEqual([['state'], [new Uint8Array([0, 1])], [new Uint8Array([2, 3])]]);
        expect(handlers.onClose).toHaveBeenCalledOnce();
        channel.send('after close');
        channel.close();
        expect(transport.send).toHaveBeenCalledTimes(2);
        expect(transport.close).not.toHaveBeenCalled();
    });

    it('detaches once and reports a native setup failure like a closed WebSocket', async () => {
        const detach = vi.fn();
        const handlers = { onOpen: vi.fn(), onMessage: vi.fn(), onClose: vi.fn() };
        const ready = createDesktopLiveChannels({ open: () => ({ send: vi.fn(), close: detach }) });
        const channel = ready(SESSION, handlers);
        channel.close();
        channel.close();
        await Promise.resolve();
        expect(detach).toHaveBeenCalledOnce();
        expect(handlers.onClose).toHaveBeenCalledOnce();

        const refused = createDesktopLiveChannels({
            open: () => {
                throw new Error('native channel refused');
            },
        });
        refused(SESSION, handlers);
        expect(handlers.onClose).toHaveBeenCalledOnce();
        await Promise.resolve();
        expect(handlers.onClose).toHaveBeenCalledTimes(2);
    });

    it('ignores malformed native events before and after the channel opens', async () => {
        const handlers = channelHandlers();
        createDesktopLiveChannels({
            open: (_id, receive) => {
                for (const event of [false, null, {}, { type: 'not-a-channel-event' }]) receive(event);
                receive({ type: 'open' });
                receive({ type: 'message' });
                receive({ type: 'message', data: null });
                receive({ type: 'message', data: 'valid text' });
                return { send: vi.fn(), close: vi.fn() };
            },
        })(SESSION, handlers);
        await Promise.resolve();
        expect(handlers.onOpen).toHaveBeenCalledOnce();
        expect(handlers.onMessage.mock.calls).toEqual([['valid text']]);
        expect(handlers.onClose).not.toHaveBeenCalled();
    });

    it('closes after a native send throws, even if the native teardown also throws', async () => {
        const handlers = channelHandlers();
        const transport = {
            send: vi.fn(() => {
                throw new Error('native channel lost');
            }),
            close: vi.fn(() => {
                throw new Error('native view already gone');
            }),
        };
        const open = createDesktopLiveChannels({
            open: (_id, receive) => {
                receive({ type: 'open' });
                return transport;
            },
        });
        const channel = open(SESSION, handlers);
        await Promise.resolve();
        expect(handlers.onOpen).toHaveBeenCalledOnce();
        channel.send('input on vanished native view');
        channel.send('input after close');
        channel.close();
        await Promise.resolve();
        expect(transport.send.mock.calls).toEqual([['input on vanished native view']]);
        expect(transport.close).toHaveBeenCalledOnce();
        expect(handlers.onClose).toHaveBeenCalledOnce();
    });
});
