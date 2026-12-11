import { BrowserHelpRequestId, BrowserOrigin, BrowserTabId, LiveSessionId, WalletSignInTarget } from '@ptbk/engine-api';
import type { ProblemCode, ReadBrowserSession } from '@ptbk/engine-api';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { useCallback, useRef } from 'react';

import { unwrap } from '../../app/api-errors';
import type { ApiFailure } from '../../app/api-errors';
import { useBrowser } from '../../app/browser-context';
import { useEngineApi } from '../../app/engine-api-context';
import { useStepUpAwareMutation } from '../../app/mutations';
import { m } from '../../paraglide/messages';
import { browserKeys } from './browser-queries';
import { useLiveBrowserWindows } from './live-browser-window';
import type { LiveBrowserPopup } from './live-browser-window';
import { createAppLiveChannels, desktopLiveBrowserBridge } from './live-channel';
import { createLiveSession } from './live-session';
import { useLiveSessions } from './live-sessions';

/** Mutations are not cancelled by navigation, so they carry their own timeout instead of a component's signal. */
const MUTATION_TIMEOUT_MS = 30_000;
const signal = () => AbortSignal.timeout(MUTATION_TIMEOUT_MS);
const INVALIDATES = [browserKeys.tabs(), browserKeys.help()] as const;

/** Taking control needs a fresh passkey; these name what reruns by itself on return from a full-page step-up. */
export const CONTROL_TAB_ACTION = 'browser.control-tab';
export const TAKE_CONTROL_ACTION = 'browser.take-control';
export const SIGN_IN_ACTION = 'browser.sign-in';

const PROBLEM_MESSAGES: Partial<Record<ProblemCode, () => string>> = {
    'browser-tab-full': m.browser_error_tab_full,
    'browser-tab-controlled': m.browser_error_tab_controlled,
    'browser-help-resolved': m.browser_help_no_longer_available,
    'browser-busy': m.browser_error_busy,
    'wallet-sign-in-incomplete': m.browser_finish_sign_in,
    'browser-origin-refused': m.browser_error_origin_refused,
    'browser-session-ended': m.browser_error_session_ended,
    unavailable: m.browser_error_unavailable,
};

function problemMessage(failure: ApiFailure): string {
    const message = failure.kind === 'problem' ? PROBLEM_MESSAGES[failure.problem.code] : undefined;
    return message?.() ?? m.error_mutation_failed();
}

/** Saved input is untrusted: only a well-formed value comes back from storage. */
function parsed<Value>(schema: { safeParse: (value: unknown) => { data?: Value } }, data: unknown, key: string) {
    if (typeof data !== 'object' || data === null) return undefined;
    return schema.safeParse((data as Record<string, unknown>)[key]).data;
}

/** The inputs an automatic rerun after a full-page step-up takes back from storage, or `undefined` to drop it. */
export const RERUN = {
    controlTab: (data: unknown) => {
        const tabId = parsed(BrowserTabId, data, 'tabId');
        if (tabId === undefined || typeof data !== 'object' || data === null) return undefined;
        if (!('expectedRequestId' in data)) return { tabId };
        const expectedRequestId = parsed(BrowserHelpRequestId, data, 'expectedRequestId');
        return expectedRequestId === undefined ? undefined : { tabId, expectedRequestId };
    },
    takeControl: (data: unknown) => {
        const sessionId = parsed(LiveSessionId, data, 'sessionId');
        return sessionId === undefined ? undefined : { sessionId };
    },
    signIn: (data: unknown) => {
        const origin = parsed(BrowserOrigin, data, 'origin');
        if (origin === undefined || typeof data !== 'object' || data === null) return undefined;
        if (!('wallet' in data)) return { origin };
        const wallet = WalletSignInTarget.safeParse(data.wallet);
        return wallet.success ? { origin, wallet: wallet.data } : undefined;
    },
};

/** The popup owns its channel. Only the full-window fallback opens a channel in this app instance. */
function useShowSession(): (opened: ReadBrowserSession, reserved?: LiveBrowserPopup | null) => void {
    const engineApi = useEngineApi();
    const browser = useBrowser();
    const windows = useLiveBrowserWindows();
    const sessions = useLiveSessions();
    const navigate = useNavigate();
    const alreadyInWindow = useLocation({ select: (location) => location.search['window'] === '1' });
    return useCallback(
        (opened, reserved) => {
            const endOpened = () => {
                void engineApi.browser.end(opened.id, signal()).catch(() => undefined);
            };
            // A close while the request was in flight is a cancellation, not a reason to reopen the session.
            if (reserved?.closed === true) {
                if (opened.kind === 'sign-in') endOpened();
                return;
            }
            const popup = alreadyInWindow ? null : reserved === undefined ? windows?.open(opened.id) : reserved;
            if (popup != null) {
                if (reserved !== undefined) popup.show(opened.id);
                // Closing an ordinary viewer detaches its channel. Only the explicit End action gives up control.
                if (opened.kind === 'sign-in') popup.onClose(endOpened);
                return;
            }
            const current = sessions.current();
            if (current?.id === opened.id) {
                current.update(opened);
            } else if (desktopLiveBrowserBridge(browser) === undefined) {
                // On desktop, wait for the viewer route: native IPC checks the sender's exact session path.
                const openChannel = createAppLiveChannels(browser);
                sessions.show(createLiveSession({ engineApi, openChannel }, opened), {
                    end: current?.getView().session.kind === 'sign-in',
                });
            }
            void navigate({
                to: '/browser/$sessionId',
                params: { sessionId: opened.id },
                search: alreadyInWindow ? { window: '1' } : {},
            });
        },
        [engineApi, browser, windows, sessions, navigate, alreadyInWindow],
    );
}

/** Reserve inside the click, not when the network response arrives and the browser has lost activation. */
function useViewerLaunch<Input extends object>() {
    const windows = useLiveBrowserWindows();
    const show = useShowSession();
    const alreadyInWindow = useLocation({ select: (location) => location.search['window'] === '1' });
    const pending = useRef(new WeakMap<Input, LiveBrowserPopup | null>());
    return {
        reserve: (input: Input) => {
            if (!alreadyInWindow && windows !== undefined) {
                pending.current.set(input, windows.open());
            }
        },
        open: (opened: ReadBrowserSession, input: Input) => {
            const popup = pending.current.get(input);
            pending.current.delete(input);
            show(opened, popup);
        },
        request: async (input: Input, mutation: () => Promise<ReadBrowserSession>) => {
            try {
                return await mutation();
            } catch (error) {
                // Step-up owns its own popup and may rerun this request without a reservation.
                pending.current.get(input)?.close();
                pending.current.delete(input);
                throw error;
            }
        },
    };
}

interface TabInput {
    readonly tabId: BrowserTabId;
}

interface ControlTabInput extends TabInput {
    readonly expectedRequestId?: BrowserHelpRequestId;
}

interface SignInInput {
    readonly origin: string;
    readonly wallet?: WalletSignInTarget;
}

export function useWatchTab() {
    const engineApi = useEngineApi();
    const launch = useViewerLaunch<TabInput>();
    const mutation = useStepUpAwareMutation({
        mutationFn: (input: TabInput) =>
            launch.request(input, async () => unwrap(await engineApi.browser.watch(input.tabId, signal()))),
        invalidates: INVALIDATES,
        errorMessage: problemMessage,
        onSuccess: launch.open,
    });
    return {
        ...mutation,
        mutate: (input: TabInput) => {
            launch.reserve(input);
            mutation.mutate(input);
        },
    };
}

/** The one click on a help request: control of the tab (step-up), which answers its open help request. */
export function useControlTab() {
    const engineApi = useEngineApi();
    const launch = useViewerLaunch<ControlTabInput>();
    const mutation = useStepUpAwareMutation({
        mutationFn: (input: ControlTabInput) =>
            launch.request(input, async () =>
                unwrap(
                    await engineApi.browser.control(
                        input.tabId,
                        signal(),
                        input.expectedRequestId === undefined
                            ? undefined
                            : { expectedRequestId: input.expectedRequestId },
                    ),
                ),
            ),
        invalidates: INVALIDATES,
        errorMessage: problemMessage,
        onSuccess: launch.open,
        resumeAs: {
            action: CONTROL_TAB_ACTION,
            data: (input) => input,
            rerun: RERUN.controlTab,
        },
    });
    return {
        ...mutation,
        mutate: (input: ControlTabInput) => {
            launch.reserve(input);
            mutation.mutate(input);
        },
    };
}

/** In the viewer: a watching session takes control (step-up); the agent pauses. */
export function useTakeControl() {
    const engineApi = useEngineApi();
    const sessions = useLiveSessions();
    return useStepUpAwareMutation({
        mutationFn: async ({ sessionId }: { readonly sessionId: LiveSessionId }) =>
            unwrap(await engineApi.browser.takeControl(sessionId, signal())),
        invalidates: INVALIDATES,
        errorMessage: problemMessage,
        onSuccess: (session) => {
            sessions.current()?.update(session);
        },
        resumeAs: {
            action: TAKE_CONTROL_ACTION,
            data: ({ sessionId }) => ({ sessionId }),
            rerun: RERUN.takeControl,
        },
    });
}

/** Control goes back to the agent, which resumes; the session keeps watching. A sign-in session ends instead. */
export function useHandBack() {
    const engineApi = useEngineApi();
    const sessions = useLiveSessions();
    return useStepUpAwareMutation({
        mutationFn: async ({ sessionId }: { readonly sessionId: LiveSessionId }) =>
            unwrap(await engineApi.browser.handBack(sessionId, signal())),
        invalidates: INVALIDATES,
        errorMessage: (failure) =>
            failure.kind === 'problem' && failure.problem.code === 'browser-busy'
                ? m.browser_hand_back_busy()
                : problemMessage(failure),
        onSuccess: (session) => {
            sessions.current()?.update(session);
        },
    });
}

export function useDismissHelp() {
    const engineApi = useEngineApi();
    return useStepUpAwareMutation({
        mutationFn: async ({ requestId }: { readonly requestId: BrowserHelpRequestId }) =>
            unwrap(await engineApi.browser.dismissHelpRequest(requestId, signal())),
        invalidates: INVALIDATES,
        errorMessage: problemMessage,
        successMessage: () => m.browser_help_dismissed(),
    });
}

/** A fresh tab at a site the owner signs in to by hand (step-up); `null` when the origin is not one it may take. */
export function signInOrigin(origin: string): string | null {
    return BrowserOrigin.safeParse(origin).success ? origin : null;
}

export function useOpenSignIn() {
    const engineApi = useEngineApi();
    const launch = useViewerLaunch<SignInInput>();
    const mutation = useStepUpAwareMutation({
        mutationFn: (input: SignInInput) =>
            launch.request(input, async () =>
                unwrap(await engineApi.browser.openSignIn({ browser: null, ...input }, signal())),
            ),
        errorMessage: problemMessage,
        onSuccess: launch.open,
        resumeAs: {
            action: SIGN_IN_ACTION,
            data: (input) => ({ ...input }),
            rerun: RERUN.signIn,
        },
    });
    return {
        ...mutation,
        mutate: (input: SignInInput) => {
            launch.reserve(input);
            mutation.mutate(input);
        },
    };
}
