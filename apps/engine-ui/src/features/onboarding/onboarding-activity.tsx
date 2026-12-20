import type { OnboardingActivity } from '@ptbk/engine-api';
import { Spinner } from '@ptbk/ui';
import { Check, Clock, Minus, X } from 'lucide-react';

import { cx } from '../../app/cx';
import { availabilityLabel, AvailabilityRecheckTime } from '../../app/harness-availability';
import { OriginalDiagnostic } from '../../app/original-diagnostic';
import { m } from '../../paraglide/messages';
import { onboardingCopy } from './onboarding-copy';

const STATUS_LABELS: Readonly<Record<OnboardingActivity['status'], () => string>> = {
    running: m.onboarding_activity_running,
    done: m.onboarding_activity_done,
    failed: m.onboarding_activity_failed,
    skipped: m.onboarding_activity_skipped,
};

function StatusIcon({ status }: { readonly status: OnboardingActivity['status'] }) {
    const box = 'mt-0.5 size-4 shrink-0';
    switch (status) {
        case 'running':
            return <Spinner size="sm" announce={false} className={box} />;
        case 'done':
            return <Check aria-hidden className={cx(box, 'text-text-muted')} strokeWidth={2.5} />;
        case 'failed':
            return <X aria-hidden className={cx(box, 'text-danger')} strokeWidth={2.5} />;
        case 'skipped':
            return <Minus aria-hidden className={cx(box, 'text-text-muted')} />;
    }
}

/**
 * What the engine is doing or did while it sets up, in its order: one line per piece of work, with the engine's reason
 * under a failure. The status is said in words for screen readers; the icon only repeats it.
 */
export function OnboardingActivityList({
    activity,
    className,
}: {
    readonly activity: readonly OnboardingActivity[];
    readonly className?: string;
}) {
    return (
        <ol aria-label={m.onboarding_activity_label()} className={cx('flex flex-col gap-2.5', className)}>
            {activity.map((item) => (
                <li key={item.id} className="flex items-start gap-3 text-sm">
                    {item.availability === undefined ? (
                        <StatusIcon status={item.status} />
                    ) : (
                        <Clock aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
                    )}
                    <div className="flex min-w-0 flex-col gap-0.5">
                        <span
                            className={cx(
                                '[overflow-wrap:anywhere]',
                                item.availability === undefined && (item.status === 'skipped' || item.status === 'done')
                                    ? 'text-text-muted'
                                    : 'text-text',
                            )}
                        >
                            {item.availability === undefined ? (
                                <span className="sr-only">{`${STATUS_LABELS[item.status]()}: `}</span>
                            ) : null}
                            {onboardingCopy(item.label)}
                            {item.availability === undefined && item.status === 'skipped' ? (
                                <span
                                    aria-hidden
                                    className="text-text-muted"
                                >{` · ${m.onboarding_activity_skipped()}`}</span>
                            ) : null}
                        </span>
                        {item.availability === undefined ? (
                            item.detail === null ? null : (
                                <span className="text-xs [overflow-wrap:anywhere] text-text-muted">
                                    {onboardingCopy(item.detail)}
                                </span>
                            )
                        ) : (
                            <>
                                <span className="text-xs text-warning">
                                    {availabilityLabel(item.availability.kind)}
                                </span>
                                <span className="text-xs text-text-muted">
                                    {item.availability.kind === 'budget'
                                        ? m.harness_availability_budget_help()
                                        : m.onboarding_activity_deferred_check()}
                                </span>
                                <AvailabilityRecheckTime at={item.availability.recheckAt} />
                                {item.detail === null ? null : (
                                    <OriginalDiagnostic text={onboardingCopy(item.detail)} />
                                )}
                            </>
                        )}
                    </div>
                </li>
            ))}
        </ol>
    );
}
