import { KNOWN_CAPABILITIES, LiveSessionId } from '@ptbk/engine-api';
import type { ChatId, ReadBrowserTab, RunId, TaskId } from '@ptbk/engine-api';
import { ActionMenu, BrandMark, Button, EmptyState, IconButton, Skeleton, StatusPill, useToast } from '@ptbk/ui';
import { useQuery } from '@tanstack/react-query';
import { getRouteApi, useNavigate } from '@tanstack/react-router';
import { ExternalLink, MonitorX, X } from 'lucide-react';
import { useEffect, useId, useMemo } from 'react';

import { unwrap } from '../../app/api-errors';
import { useBrowser } from '../../app/browser-context';
import { useEngineApi } from '../../app/engine-api-context';
import { ButtonLink } from '../../app/link';
import { useAllows } from '../../app/registry/use-visible-features';
import { m } from '../../paraglide/messages';
import { chatName } from '../chat/chat-name';
import { chatQueryOptions } from '../chat/chat-queries';
import { EntityChip } from '../entities/entity-chip';
import { runTitle } from '../runs/run-format';
import { RunStatusPill } from '../runs/run-status';
import { runQueryOptions } from '../runs/runs-queries';
import { Page } from '../shell/page';
import { taskDisplayName } from '../tasks/task-copy';
import { taskQueryOptions } from '../tasks/tasks-queries';
import { siteName } from '../wallet/wallet-origin';
import { browserKeys, CONTROL_REQUIREMENT, useBrowserTab } from './browser-queries';
import { viewState, whereLabel } from './browser-labels';
import { BrowserToolbar } from './browser-toolbar';
import { useLiveBrowserWindows } from './live-browser-window';
import { createAppLiveChannels } from './live-channel';
import { createLiveSession } from './live-session';
import type { LiveSession, LiveView } from './live-session';
import { LiveScreen } from './live-screen';
import { useCurrentLiveSession, useLiveSessions } from './live-sessions';
import { useControlTab, useHandBack, useTakeControl, useWatchTab } from './use-browser-actions';
import { useAgentName } from './use-agent-name';
import { useLiveView } from './use-live-view';
import { useWalletDesktop } from './use-wallet-desktop';
import { WalletDesktopControl } from './wallet-desktop-control';
import { WalletDesktopScreen } from './wallet-desktop-screen';

const route = getRouteApi('/browser/$sessionId');

/** The member's current session when it is this one; otherwise this one read from the engine, e.g. after a reload. */
function useViewerSession(sessionId: LiveSessionId | undefined): LiveSession | null | 'missing' {
    const engineApi = useEngineApi();
    const browser = useBrowser();
    const sessions = useLiveSessions();
    const current = useCurrentLiveSession();
    const shown = current !== null && current.id === sessionId ? current : null;
    const lookup = useQuery({
        queryKey: [...browserKeys.all, 'session', sessionId],
        queryFn: async ({ signal }) => unwrap(await engineApi.browser.getSession(sessionId as LiveSessionId, signal)),
        enabled: sessionId !== undefined && shown === null,
        // Read once to reattach; from then on the session's own channel and calls keep it current.
        staleTime: Infinity,
        gcTime: 0,
        retry: false,
    });
    const found = lookup.data?.id === sessionId ? lookup.data : undefined;
    const deps = useMemo(
        () => ({
            engineApi,
            openChannel: createAppLiveChannels(browser),
        }),
        [engineApi, browser],
    );
    // Only a live session becomes the member's current one; an ended one is shown here and replaces nothing.
    const ended = useMemo(
        () => (found?.status === 'open' || found === undefined ? null : createLiveSession(deps, found)),
        [found, deps],
    );
    useEffect(() => {
        if (shown === null && found?.status === 'open') sessions.show(createLiveSession(deps, found), { end: false });
    }, [shown, found, sessions, deps]);
    if (shown !== null) return shown;
    if (ended !== null) return ended;
    return sessionId === undefined || lookup.isError ? 'missing' : null;
}

function LinkedRun({ runId }: { readonly runId: RunId }) {
    const allowed = useAllows({ capability: KNOWN_CAPABILITIES.runs, permission: 'runs.read' });
    const run = useQuery({ ...runQueryOptions(useEngineApi(), runId), enabled: allowed });
    if (run.data === undefined) return null;
    const now = run.data.progress?.now?.trim() ?? '';
    return (
        <>
            <span className="flex flex-wrap items-center gap-1.5">
                <EntityChip kind="run" id={runId} name={runTitle(run.data)} />
                <RunStatusPill status={run.data.status} />
            </span>
            {/* The agent's own words: text only. */}
            {now === '' ? null : (
                <p className="line-clamp-3 [overflow-wrap:anywhere] text-text-muted">
                    {m.browser_run_now({ step: now })}
                </p>
            )}
        </>
    );
}

function LinkedChat({ chatId }: { readonly chatId: ChatId }) {
    const allowed = useAllows({ permission: 'chats.read' });
    const chat = useQuery({ ...chatQueryOptions(useEngineApi(), chatId), enabled: allowed });
    return (
        <EntityChip kind="chat" id={chatId} name={chat.data === undefined ? m.browser_chat() : chatName(chat.data)} />
    );
}

function LinkedTask({ taskId }: { readonly taskId: TaskId }) {
    const allowed = useAllows({ capability: KNOWN_CAPABILITIES.tasks, permission: 'tasks.read' });
    const task = useQuery({ ...taskQueryOptions(useEngineApi(), taskId), enabled: allowed });
    return task.data === undefined ? null : <EntityChip kind="task" id={taskId} name={taskDisplayName(task.data)} />;
}

/**
 * Narration from what already exists (ADR 0019): the agent and linked chat, task and run, including the run's
 * own progress line, all kept current by their event streams. A narration channel of its own would slot in here.
 */
function LinkedWork({ tab, agentName }: { readonly tab: ReadBrowserTab; readonly agentName: string | null }) {
    if (tab.agentId === null && tab.chatId === null && tab.taskId === null && tab.runId === null) return null;
    return (
        <div className="flex flex-col gap-2">
            <h2 className="text-xs font-medium text-text-muted">{m.browser_working_on()}</h2>
            <span className="flex flex-wrap items-center gap-1.5">
                {tab.agentId === null ? null : (
                    <EntityChip kind="agent" id={tab.agentId} name={agentName ?? tab.agentId} />
                )}
                {tab.chatId === null ? null : <LinkedChat chatId={tab.chatId} />}
                {tab.taskId === null ? null : <LinkedTask taskId={tab.taskId} />}
            </span>
            {tab.runId === null ? null : <LinkedRun runId={tab.runId} />}
        </div>
    );
}

function ViewerActions({
    session,
    view,
    dedicated,
}: {
    readonly session: LiveSession;
    readonly view: LiveView;
    readonly dedicated: boolean;
}) {
    const canControl = useAllows(CONTROL_REQUIREMENT);
    const takeControl = useTakeControl();
    const handBack = useHandBack();
    const toast = useToast();
    if (view.endReason !== null) return null;
    const signIn = view.session.kind === 'sign-in';
    const controlling = view.mode === 'controlling';
    let primary = null;
    if (controlling) {
        primary = (
            <Button
                variant="primary"
                loading={handBack.isPending}
                onClick={() => {
                    handBack.mutate(
                        { sessionId: session.id },
                        {
                            onSuccess: () => {
                                if (signIn && dedicated) window.close();
                            },
                        },
                    );
                }}
            >
                {signIn ? m.browser_done_sign_in() : m.browser_hand_back()}
            </Button>
        );
    } else if (canControl && view.agent !== 'paused' && view.connection === 'open') {
        primary = (
            <Button
                variant="primary"
                loading={takeControl.isPending}
                onClick={() => {
                    takeControl.mutate({ sessionId: session.id });
                }}
            >
                {m.browser_take_control()}
            </Button>
        );
    }
    return (
        <div className="flex items-center gap-2">
            {primary}
            <ActionMenu
                label={m.browser_more_actions()}
                items={[
                    {
                        kind: 'item',
                        id: 'end',
                        label: controlling
                            ? signIn
                                ? m.browser_end()
                                : m.browser_give_up_control()
                            : m.browser_stop_watching(),
                        icon: <X />,
                        tone: 'danger',
                        onSelect: () => {
                            void session.end().then((ended) => {
                                if (!ended && controlling && !signIn) {
                                    toast.show({ tone: 'danger', title: m.browser_give_up_failed() });
                                }
                            });
                        },
                    },
                ]}
            />
        </div>
    );
}

function Viewer({ session, dedicated }: { readonly session: LiveSession; readonly dedicated: boolean }) {
    const view = useLiveView(session);
    const engineApi = useEngineApi();
    const windows = useLiveBrowserWindows();
    const sessions = useLiveSessions();
    const navigate = useNavigate();
    const toast = useToast();
    const desktop = useWalletDesktop(view);
    const tab = useBrowserTab(session.tabId);
    const agentName = useAgentName(tab?.agentId ?? null);
    const watchAgain = useWatchTab();
    const controlAgain = useControlTab();
    const canControl = useAllows(CONTROL_REQUIREMENT);
    const hintId = useId();
    const state = viewState(view);
    const signIn = view.session.kind === 'sign-in';
    const site = view.origin === null ? m.browser_hidden_site() : siteName(view.origin);
    let title = m.browser_title_generic();
    if (signIn) title = m.browser_title_sign_in({ site });
    else if (agentName !== null) title = m.browser_title_agent({ agent: agentName });
    const ended = view.endReason !== null;
    const expectedRequestId = view.session.helpRequestId;
    const canControlAgain =
        canControl &&
        tab?.agentState === 'waiting' &&
        (expectedRequestId === null ? tab.helpRequestId === null : tab.helpRequestId === expectedRequestId);
    useEffect(() => {
        const previousTitle = document.title;
        document.title = `${title} · Promptbook`;
        return () => {
            document.title = previousTitle;
        };
    }, [title]);

    function openInWindow() {
        const popup = windows?.open(session.id);
        if (popup == null) {
            toast.show({ tone: 'warning', title: m.browser_popup_blocked() });
            return;
        }
        // The same engine attachment may have only one channel; release this one before the popup attaches.
        if (signIn) {
            popup.onClose(() => {
                void engineApi.browser.end(session.id, AbortSignal.timeout(15_000)).catch(() => undefined);
            });
        }
        sessions.detach(session.id);
        void navigate({ to: '/', replace: true });
    }

    const desktopStatus = desktop.status;
    if (desktopStatus?.state === 'active') {
        return (
            <main className="min-w-0 px-4 pb-4 md:px-8">
                <Page
                    title={desktop.mine ? m.wallet_desktop_active() : m.wallet_desktop_already_active()}
                    description={m.wallet_desktop_active_body()}
                    actions={
                        <Button
                            variant="primary"
                            className="min-h-11"
                            loading={desktop.end.isPending}
                            onClick={() => {
                                desktop.end.mutate({ leaseId: desktopStatus.leaseId });
                            }}
                        >
                            {m.wallet_desktop_return()}
                        </Button>
                    }
                >
                    {desktop.mine ? (
                        <WalletDesktopScreen
                            key={desktopStatus.leaseId}
                            sessionId={session.id}
                            leaseId={desktopStatus.leaseId}
                            enabled={desktop.available && !desktop.end.isPending}
                            refresh={desktop.refresh}
                        />
                    ) : null}
                </Page>
            </main>
        );
    }
    return (
        <main className="flex h-dvh min-w-0 flex-col overflow-hidden bg-surface">
            <header className="z-10 shrink-0 border-b border-divider bg-surface">
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-2 py-2 sm:px-3">
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                        <BrandMark decorative className="shrink-0 max-sm:hidden" />
                        <h1 className="min-w-0 truncate text-sm font-semibold" title={title}>
                            {title}
                        </h1>
                        <span className="flex shrink-0 items-center gap-2 text-xs text-text-muted" role="status">
                            <StatusPill tone={state.tone}>{state.label}</StatusPill>
                            {ended || signIn ? null : <span className="sr-only">{whereLabel(view.origin)}</span>}
                        </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                        {dedicated || windows === undefined || ended ? null : (
                            <IconButton
                                variant="ghost"
                                size="sm"
                                label={m.browser_open_window()}
                                icon={<ExternalLink aria-hidden />}
                                onClick={openInWindow}
                            />
                        )}
                        {dedicated ? null : (
                            <ButtonLink to="/" size="sm" variant="ghost" className="max-sm:hidden">
                                {m.browser_back_to_app()}
                            </ButtonLink>
                        )}
                        <ViewerActions session={session} view={view} dedicated={dedicated} />
                    </div>
                </div>
                <BrowserToolbar session={session} view={view} />
            </header>
            <LiveScreen
                session={session}
                view={view}
                hintId={hintId}
                label={
                    view.origin === null
                        ? m.browser_canvas_label_hidden()
                        : m.browser_canvas_label({ where: whereLabel(view.origin) })
                }
                endAction={
                    signIn ? null : canControlAgain ? (
                        <Button
                            loading={controlAgain.isPending}
                            onClick={() => {
                                controlAgain.mutate({
                                    tabId: session.tabId,
                                    ...(expectedRequestId === null ? {} : { expectedRequestId }),
                                });
                            }}
                        >
                            {m.browser_take_control()}
                        </Button>
                    ) : (
                        <Button
                            loading={watchAgain.isPending}
                            onClick={() => {
                                watchAgain.mutate({ tabId: session.tabId });
                            }}
                        >
                            {m.browser_watch_again()}
                        </Button>
                    )
                }
            />
            <footer className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-divider px-3 py-1.5 text-xs text-text-muted">
                <span id={hintId}>
                    {ended || view.blocked !== null
                        ? null
                        : view.mode === 'controlling'
                          ? signIn
                              ? m.browser_hint_controlling()
                              : m.browser_hint_agent_controlling()
                          : m.browser_hint_watching()}
                </span>
                <div className="flex items-center gap-3">
                    {view.others > 0 && !ended ? <span>{m.browser_others({ count: view.others })}</span> : null}
                    <span className="max-sm:hidden">{m.browser_trust()}</span>
                    {tab === undefined ||
                    signIn ||
                    (tab.agentId === null &&
                        tab.chatId === null &&
                        tab.taskId === null &&
                        tab.runId === null) ? null : (
                        <details className="relative">
                            <summary className="cursor-pointer font-medium">{m.browser_working_on()}</summary>
                            <div className="absolute right-0 bottom-full z-10 mb-2 w-72 rounded-surface border border-hairline bg-surface p-3 shadow-lg">
                                <LinkedWork tab={tab} agentName={agentName} />
                            </div>
                        </details>
                    )}
                </div>
                {desktop.available && desktopStatus !== undefined ? (
                    <WalletDesktopControl
                        sessionId={session.id}
                        status={desktopStatus}
                        starting={desktop.start.isPending}
                        onConfirm={() => {
                            desktop.start.mutate({ sessionId: session.id });
                        }}
                    />
                ) : null}
            </footer>
        </main>
    );
}

/** `/browser/$sessionId`: one live session on one tab, the member's own. Loads lazily with the route. */
export function BrowserViewerPage() {
    const sessionId = LiveSessionId.safeParse(route.useParams({ select: (params) => params.sessionId })).data;
    const dedicated = route.useSearch({ select: (search) => search.window === '1' });
    const session = useViewerSession(sessionId);
    if (session === 'missing') {
        return (
            <Page
                title={m.browser_title_generic()}
                actions={dedicated ? null : <ButtonLink to="/">{m.browser_back_to_app()}</ButtonLink>}
            >
                <EmptyState icon={<MonitorX aria-hidden />} title={m.browser_not_found()} />
            </Page>
        );
    }
    if (session === null) {
        return (
            <Page title={m.browser_title_generic()}>
                <Skeleton shape="block" className="aspect-[16/10] w-full" />
            </Page>
        );
    }
    return <Viewer key={session.id} session={session} dedicated={dedicated} />;
}
