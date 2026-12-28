import { ManualBrowserOrigin } from '@ptbk/engine-api';
import type { LiveSessionId, ManualWalletAction, ReadBrowserSession } from '@ptbk/engine-api';
import { Button, IconButton, StatusPill } from '@ptbk/ui';
import { useQuery } from '@tanstack/react-query';
import { getRouteApi, useNavigate } from '@tanstack/react-router';
import { X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

import { unwrap } from '../../app/api-errors';
import { useBrowser } from '../../app/browser-context';
import { useEngineApi } from '../../app/engine-api-context';
import { useStepUpAwareMutation } from '../../app/mutations';
import { m } from '../../paraglide/messages';
import { Page } from '../shell/page';
import { useBrowserTabs } from './browser-queries';
import { viewState } from './browser-labels';
import { browserAddress, BrowserToolbar } from './browser-toolbar';
import { LinkedBrowserTabs } from './linked-browser-tabs';
import { createAppLiveChannels } from './live-channel';
import { createLiveSession } from './live-session';
import type { LiveSession, LiveView } from './live-session';
import { LiveScreen } from './live-screen';
import { useLiveView } from './use-live-view';

const route = getRouteApi('/browser/');

function WalletChoices({ session, view }: { readonly session: LiveSession; readonly view: LiveView }) {
    const api = useEngineApi();
    const origin = view.blocked === null && view.connection === 'open' && view.endReason === null ? view.origin : null;
    const key = ['manual-browser', 'wallet', session.id, origin] as const;
    const wallet = useQuery({
        queryKey: key,
        queryFn: async ({ signal }) => unwrap(await api.browser.manualWallet(session.id, signal)),
        enabled: origin !== null,
        gcTime: 0,
        refetchInterval: 2000,
        retry: false,
    });
    const mounted = useRef(false);
    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);
    const action = useStepUpAwareMutation({
        mutationFn: async (body: ManualWalletAction) => {
            if (!mounted.current) throw new Error('Manual tab is no longer active');
            return unwrap(await api.browser.actManualWallet(session.id, body, AbortSignal.timeout(15_000)));
        },
        invalidates: [key],
        successMessage: (_data, body) =>
            body.kind === 'fill' ? m.manual_browser_fill_done() : m.manual_browser_wallet_done(),
    });
    const state = wallet.data;
    if (origin === null || state?.origin !== origin || (state.accounts.length === 0 && state.offer === null))
        return null;
    const offer = state.offer;
    return (
        <section
            className="flex flex-wrap items-center gap-2 border-b border-divider px-3 py-2"
            aria-label={m.manual_browser_wallet()}
        >
            <span className="text-sm font-medium">{m.manual_browser_wallet()}</span>
            {state.accounts.map((account) => (
                <Button
                    key={account.id}
                    size="sm"
                    disabled={action.isPending}
                    onClick={() => {
                        action.mutate({ kind: 'fill', origin, recordId: account.id });
                    }}
                >
                    {m.manual_browser_fill({ account: account.account })}
                </Button>
            ))}
            {offer === null ? null : (
                <>
                    <span className="text-sm">{m.manual_browser_offer({ account: offer.account })}</span>
                    <Button
                        size="sm"
                        variant="primary"
                        disabled={action.isPending}
                        onClick={() => {
                            action.mutate({ kind: 'answer', offerId: offer.id, answer: 'yes' });
                        }}
                    >
                        {m.manual_browser_save()}
                    </Button>
                    <Button
                        size="sm"
                        disabled={action.isPending}
                        onClick={() => {
                            action.mutate({ kind: 'answer', offerId: offer.id, answer: 'no' });
                        }}
                    >
                        {m.manual_browser_decline()}
                    </Button>
                </>
            )}
        </section>
    );
}

function ManualScreen({ session }: { readonly session: LiveSession }) {
    const view = useLiveView(session);
    const status = viewState(view);
    const hint = useId();
    return (
        <div className="flex h-[min(70vh,760px)] min-h-80 flex-col overflow-hidden rounded-medium border border-divider bg-surface">
            <div className="flex items-center justify-between px-3 py-2">
                <StatusPill tone={status.tone}>{status.label}</StatusPill>
            </div>
            <BrowserToolbar session={session} view={view} />
            <WalletChoices session={session} view={view} />
            <LiveScreen
                session={session}
                view={view}
                hintId={hint}
                label={
                    view.origin === null
                        ? m.browser_canvas_label_hidden()
                        : m.browser_canvas_label({ where: view.origin })
                }
                endAction={null}
            />
            <p id={hint} className="shrink-0 border-t border-divider px-3 py-1 text-xs text-text-muted">
                {m.manual_browser_hint()}
            </p>
        </div>
    );
}

/** Only an active tab has a live channel. Switching tabs detaches; leaving the page ends owned sessions. */
function ManualViewer({ opened }: { readonly opened: ReadBrowserSession }) {
    const engineApi = useEngineApi();
    const browser = useBrowser();
    const [session, setSession] = useState<LiveSession | null>(null);
    useEffect(() => {
        const attached = createLiveSession({ engineApi, openChannel: createAppLiveChannels(browser) }, opened);
        // Keep creation and disposal paired even under StrictMode's effect replay.
        let disposed = false;
        queueMicrotask(() => {
            if (!disposed) setSession(attached);
        });
        return () => {
            disposed = true;
            attached.dispose();
        };
    }, [engineApi, browser, opened]);
    return session === null ? <p role="status">{m.browser_connecting_body()}</p> : <ManualScreen session={session} />;
}

export function ManualBrowserPage() {
    const api = useEngineApi();
    const navigate = useNavigate({ from: '/browser/' });
    const { session: selected } = route.useSearch();
    const tools = useQuery({
        queryKey: ['manual-browser', 'tools'],
        queryFn: async ({ signal }) => unwrap(await api.browser.manualTools(signal)),
    });
    const [profile, setProfile] = useState<string | null>(null);
    const [address, setAddress] = useState('');
    const [invalid, setInvalid] = useState(false);
    const [tabs, setTabs] = useState<readonly ReadBrowserSession[]>([]);
    const owned = useRef(new Map<LiveSessionId, ReadBrowserSession>());
    const mounted = useRef(false);
    const available = tools.data?.items ?? [];
    const chosen = profile !== null && available.includes(profile) ? profile : available[0];
    const agentTabs = useBrowserTabs({});
    const active = tabs.find((tab) => tab.id === selected);
    const select = (session: LiveSessionId | undefined) => {
        void navigate({ to: '/browser', search: session === undefined ? {} : { session }, replace: true });
    };
    useEffect(() => {
        mounted.current = true;
        const endAll = () => {
            mounted.current = false;
            for (const id of owned.current.keys())
                void api.browser.end(id, AbortSignal.timeout(15_000)).catch(() => undefined);
            owned.current.clear();
        };
        // Detached tabs expire unless this page renews the lease. A crash or failed close is bounded at the engine.
        const interval = window.setInterval(() => {
            for (const id of owned.current.keys()) {
                void api.browser
                    .getSession(id, AbortSignal.timeout(10_000))
                    .then((result) => {
                        if (result.kind === 'ok' && result.data.status === 'ended' && owned.current.delete(id)) {
                            setTabs([...owned.current.values()]);
                        }
                    })
                    .catch(() => undefined);
            }
        }, 10_000);
        const restore = () => {
            mounted.current = true;
            setTabs([...owned.current.values()]);
        };
        window.addEventListener('pagehide', endAll);
        window.addEventListener('pageshow', restore);
        return () => {
            window.removeEventListener('pagehide', endAll);
            window.removeEventListener('pageshow', restore);
            window.clearInterval(interval);
            endAll();
        };
    }, [api]);
    const open = useStepUpAwareMutation({
        mutationFn: async (body: { browser: string; origin: string; url: string }) => {
            if (!mounted.current) throw new Error('Manual browser page is closed');
            return unwrap(await api.browser.openManual(body, AbortSignal.timeout(30_000)));
        },
        onSuccess: (opened) => {
            if (!mounted.current) {
                void api.browser.end(opened.id, AbortSignal.timeout(15_000)).catch(() => undefined);
                return;
            }
            owned.current.set(opened.id, opened);
            setTabs([...owned.current.values()]);
            setAddress('');
            select(opened.id);
        },
    });
    const close = useStepUpAwareMutation({
        mutationFn: async (id: LiveSessionId) => unwrap(await api.browser.end(id, AbortSignal.timeout(15_000))),
        onSuccess: (_data, id) => {
            owned.current.delete(id);
            setTabs([...owned.current.values()]);
            if (selected === id) select([...owned.current.keys()].at(-1));
        },
    });

    return (
        <Page title={m.nav_browser()} description={m.manual_browser_description()}>
            <form
                className="flex flex-wrap items-end gap-3"
                onSubmit={(event) => {
                    event.preventDefault();
                    const url = browserAddress(address);
                    if (url === null || !ManualBrowserOrigin.safeParse(url.origin).success) {
                        setInvalid(true);
                        return;
                    }
                    if (chosen !== undefined) open.mutate({ browser: chosen, origin: url.origin, url: url.href });
                }}
            >
                <label className="flex flex-col gap-1 text-sm">
                    {m.manual_browser_profile()}
                    <select
                        className="rounded-small border border-divider bg-surface px-3 py-2"
                        value={chosen ?? ''}
                        disabled={available.length === 0}
                        onChange={(event) => {
                            setProfile(available.find((tool) => tool === event.target.value) ?? null);
                        }}
                    >
                        {available.map((tool) => (
                            <option key={tool} value={tool}>
                                {tool}
                            </option>
                        ))}
                    </select>
                </label>
                <label className="flex min-w-48 flex-1 flex-col gap-1 text-sm">
                    {m.manual_browser_address()}
                    <input
                        className="rounded-small border border-divider bg-surface px-3 py-2"
                        placeholder="https://github.com"
                        value={address}
                        aria-invalid={invalid}
                        onChange={(event) => {
                            setAddress(event.target.value);
                            setInvalid(false);
                        }}
                    />
                </label>
                <Button type="submit" variant="primary" loading={open.isPending} disabled={chosen === undefined}>
                    {m.manual_browser_open()}
                </Button>
            </form>
            {invalid ? (
                <p role="alert" className="text-sm text-text-muted">
                    {m.browser_address_invalid()}
                </p>
            ) : null}
            {tools.isError ? (
                <p role="alert">{m.manual_browser_tools_error()}</p>
            ) : tools.isSuccess && available.length === 0 ? (
                <p>{m.manual_browser_no_tools()}</p>
            ) : null}
            <section className="flex flex-col gap-3">
                <h2 className="font-semibold">{m.manual_browser_own()}</h2>
                <div className="flex flex-wrap gap-2">
                    {tabs.map((tab) => (
                        <div key={tab.id} className="flex items-center gap-1 rounded-small border border-divider px-1">
                            <button
                                type="button"
                                className="max-w-56 truncate px-2 py-2 text-sm"
                                aria-pressed={tab.id === selected}
                                onClick={() => {
                                    select(tab.id);
                                }}
                            >
                                {tab.origin ?? m.browser_hidden_site()} · {tab.browser}
                            </button>
                            <IconButton
                                size="sm"
                                variant="ghost"
                                label={m.manual_browser_close()}
                                icon={<X aria-hidden />}
                                disabled={close.isPending}
                                onClick={() => {
                                    close.mutate(tab.id);
                                }}
                            />
                        </div>
                    ))}
                </div>
                {active === undefined ? (
                    <p className="text-sm text-text-muted">{m.manual_browser_empty()}</p>
                ) : (
                    <ManualViewer key={active.id} opened={active} />
                )}
            </section>
            <section className="flex flex-col gap-3">
                <h2 className="font-semibold">{m.manual_browser_agents()}</h2>
                {agentTabs.length === 0 ? (
                    <p className="text-sm text-text-muted">{m.manual_browser_no_agents()}</p>
                ) : (
                    <LinkedBrowserTabs filter={{}} />
                )}
            </section>
        </Page>
    );
}
