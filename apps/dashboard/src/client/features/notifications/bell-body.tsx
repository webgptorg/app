import { m } from '../../../paraglide/messages';
import type { NotificationView } from '../../../shared/api/notification-routes';
import { useBrowser } from '../../core/browser';
import { useLocale } from '../../i18n/locale';
import { useSession } from '../session/use-session';
import { bellEntries, bellRenderContext } from './bell-entries';
import { NotificationRow } from './notification-row';

/** The bell panel's list: one compact row per line, the same row the notifications page shows. */
export function BellBody(props: {
    readonly entries: readonly NotificationView[] | null;
    readonly failed: boolean;
    readonly onFollow: () => void;
}) {
    const session = useSession();
    const { locale } = useLocale();
    const { now } = useBrowser();
    if (props.failed) {
        return <p className="px-4 py-3 text-sm text-text-muted">{m.notification_bell_failed()}</p>;
    }
    // Still loading: nothing rather than a spinner, it takes a moment at most.
    if (props.entries === null) {
        return null;
    }
    const at = now();
    const entries = bellEntries(props.entries, session.activeOrg.name, bellRenderContext(locale, at));
    if (entries.length === 0) {
        return <p className="px-4 py-3 text-sm text-text-muted">{m.notification_bell_empty()}</p>;
    }
    return (
        <ul className="flex flex-col px-1">
            {entries.map((entry) => (
                <NotificationRow key={entry.key} entry={entry} now={at} onFollow={props.onFollow} compact />
            ))}
        </ul>
    );
}
