import {
    isManualBrowserOrigin,
    LIVE_NAVIGATION_CHANNEL_VERSION,
    MAX_LIVE_NAVIGATION_URL_LENGTH,
} from '@ptbk/engine-api';
import type { LiveNavigationCommand } from '@ptbk/engine-api';
import { IconButton } from '@ptbk/ui';
import { ArrowLeft, ArrowRight, Globe, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { m } from '../../paraglide/messages';
import type { LiveSession, LiveView } from './live-session';

/** Forward an address, never a search query, credential, or browser-internal URL. */
export function browserAddress(input: string): URL | null {
    const text = input.trim();
    if (text.length === 0 || text.length > MAX_LIVE_NAVIGATION_URL_LENGTH || /[\s\\]/u.test(text)) return null;
    try {
        // A bare host gets the HTTPS scheme. The URL parser supplies the authority separator.
        const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//iu.test(text) ? text : `https:${text}`);
        return url.protocol === 'https:' &&
            url.username === '' &&
            url.password === '' &&
            url.href.length <= MAX_LIVE_NAVIGATION_URL_LENGTH
            ? url
            : null;
    } catch {
        return null;
    }
}

export function BrowserToolbar({ session, view }: { readonly session: LiveSession; readonly view: LiveView }) {
    const actualOrigin = view.blocked === null ? view.origin : null;
    const [{ origin, value, invalid }, setDraft] = useState({
        origin: actualOrigin,
        value: null as string | null,
        invalid: false,
    });
    // Redirects or hidden pages must not keep showing another site's address.
    if (origin !== actualOrigin) setDraft({ origin: actualOrigin, value: null, invalid: false });
    const address = useRef<HTMLInputElement>(null);
    const editable =
        (view.version ?? 0) >= LIVE_NAVIGATION_CHANNEL_VERSION &&
        view.mode === 'controlling' &&
        view.connection === 'open' &&
        view.endReason === null;
    const displayed = origin === actualOrigin ? (value ?? actualOrigin ?? '') : (actualOrigin ?? '');

    function move(action: Exclude<LiveNavigationCommand['action'], 'go'>) {
        if (session.navigate({ type: 'navigate', action }))
            setDraft({ origin: actualOrigin, value: null, invalid: false });
    }

    useEffect(() => {
        if (!editable) return;
        const shortcut = (event: KeyboardEvent) => {
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'l') {
                event.preventDefault();
                address.current?.select();
                return;
            }
            const action =
                event.key === 'F5' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'r')
                    ? 'reload'
                    : event.altKey && event.key === 'ArrowLeft' && view.canGoBack
                      ? 'back'
                      : event.altKey && event.key === 'ArrowRight' && view.canGoForward
                        ? 'forward'
                        : null;
            if (action !== null && session.navigate({ type: 'navigate', action })) {
                event.preventDefault();
                setDraft({ origin: actualOrigin, value: null, invalid: false });
            }
        };
        window.addEventListener('keydown', shortcut);
        return () => {
            window.removeEventListener('keydown', shortcut);
        };
    }, [session, editable, actualOrigin, view.canGoBack, view.canGoForward]);

    let message: string | null = null;
    switch (invalid ? 'invalid-address' : view.navigationRefused) {
        case 'invalid-address':
            message = m.browser_address_invalid();
            break;
        case 'origin-not-allowed':
            message = m.browser_address_refused();
            break;
        case 'unavailable':
        case 'unknown':
            message = m.browser_navigation_unavailable();
            break;
        case null:
            break;
    }

    return (
        <>
            <form
                className="flex min-w-0 items-center gap-1 px-2 pb-2 sm:px-3"
                onSubmit={(event) => {
                    event.preventDefault();
                    if (!editable) return;
                    const url = browserAddress(displayed);
                    if (url === null || (view.session.kind === 'manual' && !isManualBrowserOrigin(url.origin))) {
                        setDraft({ origin: actualOrigin, value: displayed, invalid: true });
                        return;
                    }
                    if (session.navigate({ type: 'navigate', action: 'go', url: url.href })) {
                        setDraft({
                            origin: actualOrigin,
                            value: url.origin === actualOrigin ? url.href : null,
                            invalid: false,
                        });
                        address.current?.blur();
                    }
                }}
            >
                <IconButton
                    type="button"
                    variant="ghost"
                    size="sm"
                    label={m.browser_back()}
                    icon={<ArrowLeft aria-hidden />}
                    disabled={!editable || !view.canGoBack}
                    onClick={() => {
                        move('back');
                    }}
                />
                <IconButton
                    type="button"
                    variant="ghost"
                    size="sm"
                    label={m.browser_forward()}
                    icon={<ArrowRight aria-hidden />}
                    disabled={!editable || !view.canGoForward}
                    onClick={() => {
                        move('forward');
                    }}
                />
                <IconButton
                    type="button"
                    variant="ghost"
                    size="sm"
                    label={m.browser_reload()}
                    icon={<RefreshCw aria-hidden />}
                    disabled={!editable}
                    onClick={() => {
                        move('reload');
                    }}
                />
                <div
                    className="ms-1 flex min-w-0 flex-1 items-center gap-2 rounded-full border border-hairline bg-sunken px-3 focus-within:outline-2 focus-within:outline-focus"
                    title={actualOrigin ?? m.browser_hidden_site()}
                >
                    <Globe aria-hidden className="size-4 shrink-0 text-text-muted" />
                    <input
                        ref={address}
                        type="text"
                        inputMode="url"
                        autoComplete="off"
                        spellCheck={false}
                        aria-label={m.browser_address()}
                        aria-invalid={invalid || view.navigationRefused !== null}
                        className="h-9 w-full min-w-0 bg-transparent text-sm outline-none"
                        maxLength={MAX_LIVE_NAVIGATION_URL_LENGTH}
                        placeholder={actualOrigin === null ? m.browser_hidden_site() : undefined}
                        readOnly={!editable}
                        value={displayed}
                        onChange={(event) => {
                            setDraft({ origin: actualOrigin, value: event.target.value, invalid: false });
                        }}
                        onKeyDown={(event) => {
                            if (event.key === 'Escape') {
                                setDraft({ origin: actualOrigin, value: null, invalid: false });
                                address.current?.blur();
                            }
                        }}
                    />
                </div>
            </form>
            {message === null ? null : (
                <p className="border-t border-divider px-4 py-2 text-sm text-text" role="alert">
                    {message}
                </p>
            )}
        </>
    );
}
