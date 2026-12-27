import type { HarnessAvailability } from '@ptbk/engine-api';
import { useLocale } from '@ptbk/ui';

import { m } from '../paraglide/messages';

/** A tool is unavailable, rather than needing a new sign-in. These are server-reported reasons, not guessed from text. */
export function availabilityLabel(kind: HarnessAvailability['kind']): string {
    switch (kind) {
        case 'quota':
            return m.harness_availability_quota();
        case 'temporary':
            return m.harness_availability_temporary();
        case 'budget':
            return m.harness_availability_budget();
    }
}

/** A recheck is planned, not a promise that a provider will have recovered at that time. */
export function AvailabilityRecheckTime({ at }: { readonly at: string | undefined }) {
    const locale = useLocale();
    if (at === undefined) return null;
    return (
        <p className="text-xs text-text-muted tabular-nums">
            {m.harness_availability_recheck_at({ at: locale.formatDateTime(new Date(at)) })}
        </p>
    );
}
