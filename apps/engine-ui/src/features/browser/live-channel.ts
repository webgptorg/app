import { ENGINE_API_PREFIX, LIVE_CHANNEL_PATH, LIVE_CHANNEL_SUBPROTOCOL } from '@ptbk/engine-api';
import type { LiveSessionId } from '@ptbk/engine-api';

import type { AppBrowser } from '../../app/browser-context';
import { isDesktopOrigin } from '../../app/desktop-origin';

/** What a live session's channel reports: text messages as strings, media as bytes, then one `onClose`. */
export interface LiveChannelHandlers {
    readonly onOpen: () => void;
    readonly onMessage: (data: string | Uint8Array) => void;
    readonly onClose: () => void;
}

export interface LiveChannelConnection {
    /** Dropped once the channel is closed or not yet open. */
    readonly send: (text: string) => void;
    readonly close: () => void;
}

/**
 * Opens a live session's channel. In the app a WebSocket on the engine origin; tests bind the in-memory engine. A
 * refused upgrade only closes: the session's own state (`GET /browser-sessions/{id}`) says why.
 */
export type OpenLiveChannel = (sessionId: LiveSessionId, handlers: LiveChannelHandlers) => LiveChannelConnection;

export interface DesktopLiveBrowserBridge {
    readonly open: (sessionId: string, receive: (event: unknown) => void) => LiveChannelConnection;
    readonly setClipboardFocus?: (focused: boolean) => void;
    readonly readClipboard?: () => Promise<string>;
    readonly writeClipboard?: (text: string) => Promise<void>;
}

declare global {
    interface Window {
        readonly ptbkDesktopLiveBrowser?: DesktopLiveBrowserBridge;
    }
}

export function desktopLiveBrowserBridge(
    browser: Pick<AppBrowser, 'location' | 'windowScope'>,
): DesktopLiveBrowserBridge | undefined {
    // The Electron project origin is virtual: its HTTP adapter cannot upgrade a native WebSocket.
    if (!isDesktopOrigin(browser.location.origin)) return undefined;
    const bridge = browser.windowScope?.ptbkDesktopLiveBrowser;
    return typeof bridge?.open === 'function' ? bridge : undefined;
}

export function createAppLiveChannels(
    browser: Pick<AppBrowser, 'location' | 'windowScope' | 'openLiveChannel'>,
): OpenLiveChannel {
    const bridge = desktopLiveBrowserBridge(browser);
    return (
        browser.openLiveChannel ??
        (bridge === undefined
            ? createWebSocketLiveChannels(browser.location.origin)
            : createDesktopLiveChannels(bridge))
    );
}

/** Preserve WebSocket ordering even if the preload reports failure or opens synchronously. */
export function createDesktopLiveChannels(bridge: DesktopLiveBrowserBridge): OpenLiveChannel {
    return (sessionId, handlers) => {
        let state: 'connecting' | 'open' | 'closed' = 'connecting';
        let channel: LiveChannelConnection | undefined;
        const close = () => {
            if (state === 'closed') return;
            state = 'closed';
            try {
                channel?.close();
            } catch {
                // The native view can disappear before its IPC acknowledges the detach.
            }
            queueMicrotask(handlers.onClose);
        };
        const receive = (event: unknown) => {
            queueMicrotask(() => {
                if (state === 'closed' || typeof event !== 'object' || event === null || !('type' in event)) return;
                if (event.type === 'close') {
                    state = 'closed';
                    handlers.onClose();
                } else if (event.type === 'open' && state === 'connecting') {
                    state = 'open';
                    handlers.onOpen();
                } else if (event.type === 'message' && state === 'open' && 'data' in event) {
                    if (typeof event.data === 'string' || event.data instanceof Uint8Array)
                        handlers.onMessage(event.data);
                    else if (event.data instanceof ArrayBuffer) handlers.onMessage(new Uint8Array(event.data));
                }
            });
        };
        try {
            channel = bridge.open(sessionId, receive);
        } catch {
            close();
        }
        return {
            send: (text) => {
                if (state !== 'open') return;
                try {
                    channel?.send(text);
                } catch {
                    close();
                }
            },
            close,
        };
    };
}

export function liveChannelUrl(origin: string, sessionId: LiveSessionId): URL {
    const url = new URL(
        ENGINE_API_PREFIX + LIVE_CHANNEL_PATH.replace('{sessionId}', encodeURIComponent(sessionId)),
        origin,
    );
    url.protocol = url.protocol === 'http:' ? 'ws:' : 'wss:';
    return url;
}

/**
 * The channel as the engine serves it: a WebSocket to the engine's own origin, inside the same TLS as every request,
 * authenticated by the session cookie alone. Nothing secret goes in the URL or the subprotocol.
 */
export function createWebSocketLiveChannels(
    origin: string,
    WebSocketImpl: typeof WebSocket = WebSocket,
): OpenLiveChannel {
    return (sessionId, handlers) => {
        const socket = new WebSocketImpl(liveChannelUrl(origin, sessionId), LIVE_CHANNEL_SUBPROTOCOL);
        socket.binaryType = 'arraybuffer';
        socket.addEventListener('open', () => {
            handlers.onOpen();
        });
        socket.addEventListener('message', (event: MessageEvent<unknown>) => {
            if (typeof event.data === 'string') handlers.onMessage(event.data);
            else if (event.data instanceof ArrayBuffer) handlers.onMessage(new Uint8Array(event.data));
        });
        socket.addEventListener('close', () => {
            handlers.onClose();
        });
        return {
            send: (text) => {
                if (socket.readyState === WebSocketImpl.OPEN) socket.send(text);
            },
            close: () => {
                socket.close(1000);
            },
        };
    };
}
