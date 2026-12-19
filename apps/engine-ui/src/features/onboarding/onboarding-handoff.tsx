import { Button, RobotGuide, Spinner } from '@ptbk/ui';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { unwrap } from '../../app/api-errors';
import { useBrowser } from '../../app/browser-context';
import { useEngineApi } from '../../app/engine-api-context';
import { RouteError } from '../../app/route-states';
import { useNow } from '../../app/ticker';
import { m } from '../../paraglide/messages';
import { isHandoffInterruption, readHandoffStart } from './onboarding-handoff-state';
import { ONBOARDING_POLL_MS } from './onboarding-queries';

const STARTING_MS = 30_000;
const LONG_WAIT_MS = 180_000;

export function OnboardingHandoffProgress({
    startedAt,
    checking,
    onCheck,
}: {
    readonly startedAt: number;
    readonly checking: boolean;
    readonly onCheck: () => void;
}) {
    const elapsed = useNow() - startedAt;
    const heading = useRef<HTMLHeadingElement>(null);
    useEffect(() => {
        heading.current?.focus();
    }, []);
    return (
        <div className="flex flex-col gap-6">
            <RobotGuide pose="assembling">{m.onboarding_guide_working()}</RobotGuide>
            <div className="flex flex-col gap-3">
                <h1 ref={heading} id="page-title" tabIndex={-1} className="text-2xl font-semibold tracking-display">
                    {m.onboarding_handoff_title()}
                </h1>
                <div className="flex items-center gap-3 text-sm text-text-muted" role="status">
                    <Spinner announce={false} />
                    {elapsed >= LONG_WAIT_MS ? (
                        m.onboarding_handoff_long()
                    ) : elapsed >= STARTING_MS ? (
                        m.onboarding_handoff_starting()
                    ) : (
                        <span className="sr-only">{m.onboarding_handoff_title()}</span>
                    )}
                </div>
            </div>
            {elapsed >= LONG_WAIT_MS ? (
                <div>
                    <Button variant="secondary" loading={checking} onClick={onCheck}>
                        {m.onboarding_handoff_check()}
                    </Button>
                </div>
            ) : null}
        </div>
    );
}

/** The document can reload before the shell's engine and session requests can reach the new service. */
export function OnboardingHandoffReconnect({
    error,
    reset,
    fallback,
}: {
    readonly error: unknown;
    readonly reset: () => void;
    readonly fallback: ReactNode;
}) {
    const { storage } = useBrowser();
    const [startedAt] = useState(() => readHandoffStart(storage));
    if (startedAt === null || !isHandoffInterruption(error)) return fallback;
    return <Reconnect startedAt={startedAt} reset={reset} />;
}

function Reconnect({ startedAt, reset }: { readonly startedAt: number; readonly reset: () => void }) {
    const engineApi = useEngineApi();
    const router = useRouter();
    const connection = useQuery({
        queryKey: ['onboarding', 'handoff-connection'],
        queryFn: async ({ signal }) => {
            const [engine, me] = await Promise.all([engineApi.engine.get(signal), engineApi.me.get(signal)]);
            unwrap(engine);
            unwrap(me);
            return true;
        },
        retry: false,
        gcTime: 0,
        refetchInterval: ({ state }) =>
            state.status === 'success' || (state.error !== null && !isHandoffInterruption(state.error))
                ? false
                : ONBOARDING_POLL_MS,
    });
    const ready = connection.isSuccess;
    useEffect(() => {
        if (!ready) return;
        reset();
        void router.invalidate();
    }, [ready, reset, router]);

    if (connection.isError && !isHandoffInterruption(connection.error)) {
        return <RouteError error={connection.error} reset={reset} />;
    }
    return (
        <OnboardingHandoffProgress
            startedAt={startedAt}
            checking={connection.isFetching}
            onCheck={() => {
                void connection.refetch({ cancelRefetch: false });
            }}
        />
    );
}
