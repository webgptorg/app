import { RelativeTime } from '@ptbk/ui';

import { useNow } from '../../app/ticker';
import { m } from '../../paraglide/messages';

/** Unknown is different from the last check or the current process's startup time. */
export function ReleaseDate({ value }: { readonly value?: string | null | undefined }) {
    const now = useNow();
    return value == null ? (
        <span className="text-text-muted">{m.security_value_unknown()}</span>
    ) : (
        <RelativeTime value={new Date(value)} now={new Date(now)} className="text-text-muted tabular-nums" />
    );
}
