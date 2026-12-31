import { Button } from '@ptbk/ui';
import { Clock } from 'lucide-react';
import { createContext, use, useId, useState } from 'react';
import type { ReactNode } from 'react';

import { ButtonLink } from '../../app/link';
import { availabilityLabel, AvailabilityRecheckTime } from '../../app/harness-availability';
import { useAllows } from '../../app/registry/use-visible-features';
import { useNow } from '../../app/ticker';
import { HARNESS_TOOLS_MANAGE } from '../ai-tools/ai-tools-queries';
import { m } from '../../paraglide/messages';
import { chatSystemCopy } from './chat-system-copy';
import type { RecheckView, WaitingView } from './message-views';
import { tintStyle } from './references/agent-color';
import { formatClock } from './references/elapsed';
import { StatusDot } from './references/task-status';
import { useReferenceAgent } from './references/thread-references';
import { Fold, FoldChevron } from './steps-card';
import { useShortTime } from './thread-time';
import type { RetryOutcome } from './use-chat-session';

/** After this long without a sign of the agent, "starting" becomes "still waiting". */
export const STILL_WAITING_MS = 20_000;
/** After this long, waiting becomes an error with Retry. */
export const NO_RESPONSE_MS = 120_000;

/** Asks the engine to attempt the thread's reply again, then refreshes the thread; resolves when that is done. */
export type RetryReply = () => Promise<RetryOutcome>;

const RetryReplyContext = createContext<RetryReply | null>(null);

/** The panel's way to retry a reply, for rows deep in the list; a list without it (a test chat) offers no Retry. */
export function RetryReplyProvider({ retry, children }: { readonly retry: RetryReply; readonly children: ReactNode }) {
    return <RetryReplyContext value={retry}>{children}</RetryReplyContext>;
}

interface RetryAction {
    readonly run: ((onDone?: (outcome: RetryOutcome) => void) => void) | null;
    readonly busy: boolean;
    /** Set once the engine turns out to have no retry route: Retry stays in place, inert, and the card says why. */
    readonly unavailable: boolean;
}

function useRetryAction(): RetryAction {
    const retry = use(RetryReplyContext);
    const [busy, setBusy] = useState(false);
    const [unavailable, setUnavailable] = useState(false);
    if (retry === null) return { run: null, busy, unavailable };
    return {
        busy,
        unavailable,
        run: (onDone) => {
            setBusy(true);
            void retry().then((outcome) => {
                setBusy(false);
                if (outcome === 'unavailable') setUnavailable(true);
                onDone?.(outcome);
            });
        },
    };
}

/** Visible for everyone; assistive technology hears it once, as the inert Retry's description. */
function RetryUnavailable({ shown }: { readonly shown: boolean }) {
    return shown ? (
        <p aria-hidden="true" className="text-sm text-text-muted">
            {m.chat_retry_unavailable()}
        </p>
    ) : null;
}

function Details({ children }: { readonly children: ReactNode }) {
    const [open, setOpen] = useState(false);
    const id = useId();
    return (
        <div className="flex flex-col gap-1">
            <button
                type="button"
                aria-expanded={open}
                aria-controls={id}
                onClick={() => {
                    setOpen(!open);
                }}
                className="-mx-1 flex w-fit items-center gap-1 rounded-small px-1 text-xs text-text-muted hover:text-text"
            >
                {m.chat_wait_details()}
                <FoldChevron open={open} />
            </button>
            <Fold id={id} open={open}>
                <p className="text-xs text-text-muted">{children}</p>
            </Fold>
        </div>
    );
}

const ERROR_SURFACE = 'flex w-full max-w-xl flex-col gap-2 px-3.5 py-2.5 soft-surface [--tint:var(--color-danger)]';
const RECHECK_SURFACE = 'flex w-full max-w-xl flex-col gap-2 px-3.5 py-2.5 soft-surface [--tint:var(--color-warning)]';

/**
 * The member's message is in and nobody has started on it. Quiet at first ("Chatter is starting…"), then "Still
 * waiting" after 20 s, and after 2 min an error with Retry. It disappears the moment the agent starts working.
 */
export function WaitingCard({ view }: { readonly view: WaitingView }) {
    const now = useNow();
    const retry = useRetryAction();
    const agent = useReferenceAgent(view.agent.key, view.agentName);
    // Retry restarts the wait: the engine gets another two minutes before this turns into an error again. When it had
    // nothing to retry, the message is still queued, and the quiet line says so instead of claiming a start.
    const [restart, setRestart] = useState<{ readonly at: number; readonly queued: boolean } | null>(null);
    const arrivedAt = useShortTime(view.since);
    const waited = now - (restart?.at ?? Date.parse(view.since));

    if (waited < NO_RESPONSE_MS) {
        const queued = restart?.queued === true;
        const still = queued || waited >= STILL_WAITING_MS;
        return (
            <p
                role="status"
                className="flex items-center gap-2 py-1 text-sm text-text-muted motion-safe:animate-fade-in"
                style={tintStyle(agent.color)}
            >
                {still ? (
                    <StatusDot tone="waiting" />
                ) : (
                    <span aria-hidden="true" className="size-2 rounded-full bg-tint motion-safe:animate-breathe" />
                )}
                {queued
                    ? m.chat_wait_queued({ name: agent.name })
                    : still
                      ? m.chat_wait_still({ name: agent.name })
                      : m.chat_wait_starting({ name: agent.name })}
            </p>
        );
    }
    return (
        <section role="alert" aria-label={m.chat_wait_failed({ name: agent.name })} className={ERROR_SURFACE}>
            <div className="flex flex-wrap items-center gap-2">
                <StatusDot tone="trouble" />
                <span className="text-sm font-medium">{m.chat_wait_failed({ name: agent.name })}</span>
                {retry.run === null ? null : (
                    <Button
                        size="sm"
                        className="ms-auto"
                        loading={retry.busy}
                        disabled={retry.unavailable}
                        disabledReason={m.chat_retry_unavailable()}
                        onClick={() => {
                            const clickedAt = now;
                            retry.run?.((outcome) => {
                                if (outcome === 'retried' || outcome === 'nothing') {
                                    setRestart({ at: clickedAt, queued: outcome === 'nothing' });
                                }
                            });
                        }}
                    >
                        {m.chat_reply_retry()}
                    </Button>
                )}
            </div>
            <RetryUnavailable shown={retry.unavailable} />
            <Details>{m.chat_wait_details_text({ time: arrivedAt })}</Details>
        </section>
    );
}

/**
 * The reply failed because an AI tool needs signing in again: the owner gets the way there, anyone else learns who can
 * fix it. Retrying before that would only fail the same way.
 */
function SignInAgain({ aiToolId }: { readonly aiToolId: string }) {
    const manages = useAllows(HARNESS_TOOLS_MANAGE);
    if (!manages) return <p className="text-sm text-text-muted">{m.chat_recheck_sign_in_owner()}</p>;
    return (
        <ButtonLink to="/settings/ai-tools" search={{ signIn: aiToolId }} size="sm" variant="primary" className="w-fit">
            {m.ai_tools_sign_in_again()}
        </ButtonLink>
    );
}

/**
 * A failed reply the engine will attempt again by itself: its cause, a live countdown to the next attempt and Retry
 * now. The cause is engine text: rendered as text only.
 */
export function RecheckCard({ view }: { readonly view: RecheckView }) {
    const now = useNow();
    const retry = useRetryAction();
    const left = Date.parse(view.nextAt) - now;
    // A real sign-in requirement takes precedence over inconsistent availability metadata.
    const availability = view.aiToolId === null ? view.availability : undefined;
    const title =
        availability !== undefined
            ? m.chat_recheck_waiting_tool()
            : view.agentName === null
              ? m.chat_recheck_title_unnamed()
              : m.chat_recheck_title({ name: view.agentName });
    return (
        // Not a live region: the countdown would be read out every second.
        <section aria-label={title} className={availability === undefined ? ERROR_SURFACE : RECHECK_SURFACE}>
            <div className="flex items-center gap-2">
                {availability === undefined ? (
                    <StatusDot tone="trouble" />
                ) : (
                    <Clock aria-hidden className="size-4 text-warning" />
                )}
                <span className="text-sm font-medium">{title}</span>
            </div>
            {availability === undefined ? (
                <p className="text-sm break-words text-text-muted">{chatSystemCopy(view.cause)}</p>
            ) : (
                <>
                    <p className="text-sm break-words text-text-muted">
                        {availability.toolName === undefined
                            ? availabilityLabel(availability.kind)
                            : m.chat_recheck_tool_reason({
                                  name: availability.toolName,
                                  reason: availabilityLabel(availability.kind),
                              })}
                    </p>
                    <p className="text-sm text-text-muted">{m.chat_recheck_waiting_saved()}</p>
                    {availability.kind === 'budget' ? (
                        <p className="text-sm text-text-muted">{m.harness_availability_budget_help()}</p>
                    ) : null}
                    <AvailabilityRecheckTime at={availability.recheckAt ?? view.nextAt} />
                    <Details>{chatSystemCopy(view.cause)}</Details>
                </>
            )}
            {view.aiToolId === null ? null : <SignInAgain aiToolId={view.aiToolId} />}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="meta">
                    {left > 0 ? m.chat_recheck_countdown({ time: formatClock(left) }) : m.chat_recheck_now()}
                </span>
                {retry.run === null ? null : (
                    <Button
                        size="sm"
                        className="ms-auto"
                        loading={retry.busy}
                        disabled={retry.unavailable}
                        disabledReason={m.chat_retry_unavailable()}
                        onClick={() => {
                            retry.run?.();
                        }}
                    >
                        {m.chat_recheck_retry_now()}
                    </Button>
                )}
            </div>
            <RetryUnavailable shown={retry.unavailable} />
        </section>
    );
}
