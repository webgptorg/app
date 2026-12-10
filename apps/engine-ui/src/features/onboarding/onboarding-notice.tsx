import { STATUS_TINT_CLASSES } from '@ptbk/ui';
import { Compass } from 'lucide-react';

import { cx } from '../../app/cx';
import { ButtonLink } from '../../app/link';
import { m } from '../../paraglide/messages';

/**
 * Home's way back into setup while the engine still waits for it, e.g. after "Skip for now". A soft surface like Home's
 * own rows rather than a banner: it is an invitation, not a problem.
 */
export function OnboardingNotice() {
    return (
        <div
            role="status"
            className={cx('soft-surface flex flex-wrap items-center gap-3 px-4 py-3', STATUS_TINT_CLASSES.info)}
        >
            <Compass aria-hidden className="size-5 shrink-0 self-start text-tint sm:self-center" />
            <div className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
                <p className="text-sm font-medium">{m.onboarding_notice_title()}</p>
                <p className="text-sm text-text-muted">{m.onboarding_notice_body()}</p>
            </div>
            <ButtonLink to="/onboarding" size="sm" className="shrink-0">
                {m.onboarding_notice_action()}
            </ButtonLink>
        </div>
    );
}
