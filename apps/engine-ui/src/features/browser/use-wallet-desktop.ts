import { KNOWN_CAPABILITIES, LiveSessionId } from '@ptbk/engine-api';
import type { WalletDesktopStatus } from '@ptbk/engine-api';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import { unwrap } from '../../app/api-errors';
import type { ApiFailure } from '../../app/api-errors';
import { useEngineApi } from '../../app/engine-api-context';
import { useStepUpAwareMutation } from '../../app/mutations';
import { useAllows } from '../../app/registry/use-visible-features';
import { m } from '../../paraglide/messages';
import type { LiveView } from './live-session';

const DESKTOP_ACTION = 'wallet.take-desktop';
const apiTimeout = () => AbortSignal.timeout(15_000);

function problemMessage(failure: ApiFailure): string {
    if (failure.kind !== 'problem') return m.error_mutation_failed();
    const { code } = failure.problem;
    if (code === 'unavailable') return m.wallet_desktop_unavailable();
    if (code === 'browser-busy') return m.wallet_desktop_busy();
    if (code === 'browser-session-ended') return m.browser_error_session_ended();
    return m.error_mutation_failed();
}

/** A lease changes only how the owner reaches a pending Wallet browser session; its hand-back is separate. */
export function useWalletDesktop(view: LiveView) {
    const engineApi = useEngineApi();
    const queryClient = useQueryClient();
    const { id, kind } = view.session;
    const canControl = useAllows({ capability: KNOWN_CAPABILITIES.walletDesktop, permission: 'browser.control' });
    const canManageWallet = useAllows({ permission: 'wallet.manage' });
    const relevant = canControl && canManageWallet && kind === 'sign-in' && view.endReason === null;
    const available = relevant && view.connection === 'open';
    const cacheKey = ['wallet-desktop', id] as const;
    const check = useQuery({
        queryKey: cacheKey,
        queryFn: async ({ signal }) => unwrap(await engineApi.walletDesktop.status(id, signal)),
        enabled: available,
        gcTime: 0,
        retry: false,
        // A second tab or project may release the desktop while this viewer remains open.
        refetchInterval: (query) => (query.state.data?.reason === 'busy' ? 3_000 : false),
    });
    const refresh = useCallback(async () => {
        await queryClient.invalidateQueries({ queryKey: ['wallet-desktop', id] });
    }, [queryClient, id]);
    const status = relevant ? check.data : undefined;
    const start = useStepUpAwareMutation({
        mutationFn: async ({ sessionId }: { readonly sessionId: LiveSessionId }) =>
            unwrap(await engineApi.walletDesktop.start(sessionId, apiTimeout())),
        invalidates: [cacheKey],
        errorMessage: problemMessage,
        onSuccess: (opened) => {
            queryClient.setQueryData<WalletDesktopStatus>(cacheKey, opened);
        },
        resumeAs: {
            action: DESKTOP_ACTION,
            data: ({ sessionId }) => ({ sessionId }),
            // A full reload must wait for the tab WebSocket to reattach. Restore the confirmation, not a lease.
        },
    });
    const end = useStepUpAwareMutation({
        mutationFn: async ({ leaseId }: { readonly leaseId: string }) => {
            const result = await engineApi.walletDesktop.end(id, leaseId, apiTimeout());
            // It can expire while the owner presses Return; still reconcile through the same tab, never hand back.
            if (result.kind === 'problem' && result.problem.code === 'not-found') return null;
            return unwrap(result);
        },
        invalidates: [cacheKey],
        errorMessage: problemMessage,
        onSuccess: (closed) => {
            if (closed === null) return;
            queryClient.setQueryData<WalletDesktopStatus>(cacheKey, closed);
        },
    });
    const mine = start.data?.state === 'active' && start.data.leaseId === status?.leaseId;
    return { status, start, end, refresh, mine, available };
}

export { DESKTOP_ACTION };

export function parseDesktopIntent(data: unknown): LiveSessionId | undefined {
    return typeof data === 'object' && data !== null && 'sessionId' in data
        ? LiveSessionId.safeParse(data.sessionId).data
        : undefined;
}
