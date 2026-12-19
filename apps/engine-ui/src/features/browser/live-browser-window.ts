import { useMemo } from 'react';

import { useBrowser } from '../../app/browser-context';

export interface LiveBrowserPopup {
    readonly closed: boolean;
    show(sessionId: string): void;
    close(): void;
    onClose(callback: () => void): void;
}

export interface LiveBrowserWindows {
    /** Reserves an empty window while user activation is available, or opens a known viewer directly. */
    open(sessionId?: string): LiveBrowserPopup | null;
}

const FEATURES = 'popup,width=1200,height=800,resizable=yes';
const POLL_MS = 400;

export function liveBrowserWindowPath(sessionId: string): string {
    return `/browser/${encodeURIComponent(sessionId)}?window=1`;
}

export function createLiveBrowserWindows(scope: Window): LiveBrowserWindows {
    return {
        open: (sessionId) => {
            // Same-origin, and the isolated remote site only ever appears as pixels in this trusted window.
            const name = `ptbk-live-browser-${crypto.randomUUID()}`;
            const target = scope.open(
                sessionId === undefined ? 'about:blank' : liveBrowserWindowPath(sessionId),
                name,
                FEATURES,
            );
            if (target === null || target.closed) return null;
            return {
                get closed() {
                    return target.closed;
                },
                show: (id) => {
                    target.location.replace(liveBrowserWindowPath(id));
                },
                close: () => {
                    target.close();
                },
                onClose: (callback) => {
                    const check = () => {
                        if (!target.closed) return;
                        scope.clearInterval(poll);
                        callback();
                    };
                    const poll = scope.setInterval(check, POLL_MS);
                    check();
                },
            };
        },
    };
}
export function useLiveBrowserWindows(): LiveBrowserWindows | undefined {
    const { liveBrowserWindows, windowScope } = useBrowser();
    return useMemo(
        () => liveBrowserWindows ?? (windowScope === undefined ? undefined : createLiveBrowserWindows(windowScope)),
        [liveBrowserWindows, windowScope],
    );
}
