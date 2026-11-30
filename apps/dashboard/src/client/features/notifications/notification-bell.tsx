import { buttonClassName } from '@ptbk/ui';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Bell as BellIcon, Settings2 } from 'lucide-react';
import { lazy, Suspense, useEffect, useId, useRef, useState } from 'react';

import { m } from '../../../paraglide/messages';
import { useApiClient } from '../../api/api-client-context';
import { Link } from '../../core/link';
import { useSession } from '../session/use-session';
import { notificationsQuery, useMarkNotificationsSeen } from './notification-queries';

/**
 * The rows load on first open, in their own chunk: every kind's copy, its icons and the chips would otherwise weigh on
 * every signed-in page, for a panel most visits never open.
 */
const BellBody = lazy(async () => ({ default: (await import('./bell-body')).BellBody }));

const UNSEEN_DOT = 'size-2 rounded-pill bg-(--status-info)';
const FOOTER_LINK =
    'flex min-h-9 items-center gap-1.5 rounded-small px-3 text-sm text-text-muted no-underline hover:bg-hover hover:text-text';

/**
 * The header's bell: a dot while something is unseen, and a panel with the active organization's open notifications.
 * Opening it marks what it showed as seen. On a phone the panel is a sheet on the bottom edge, near the thumb.
 */
export function NotificationBell() {
    const session = useSession();
    if (!session.activeOrg.permissions.includes('notification.read')) {
        return null;
    }
    return <BellWithPanel canMarkSeen={session.activeOrg.permissions.includes('notification.manage')} />;
}

function BellWithPanel({ canMarkSeen }: { readonly canMarkSeen: boolean }) {
    const api = useApiClient();
    const notifications = useQuery(notificationsQuery(api));
    const buttonRef = useRef<HTMLButtonElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    const panelId = useId();
    const headingId = useId();
    const [open, setOpen] = useState(false);

    const markSeen = useMarkNotificationsSeen();

    useEffect(() => {
        const panel = panelRef.current;
        if (panel === null) return;
        // Light dismiss and Esc close the popover natively, and Esc returns focus to the bell; keep state in step.
        const onToggle = (event: Event) => {
            setOpen((event as Event & { newState?: string }).newState === 'open');
        };
        // Not modal: tabbing past the last link moves on through the header, and the panel goes with it.
        const onFocusOut = (event: FocusEvent) => {
            const next = event.relatedTarget;
            if (next instanceof Node && !panel.contains(next) && next !== buttonRef.current) {
                panel.hidePopover();
            }
        };
        panel.addEventListener('toggle', onToggle);
        panel.addEventListener('focusout', onFocusOut);
        return () => {
            panel.removeEventListener('toggle', onToggle);
            panel.removeEventListener('focusout', onFocusOut);
        };
    }, []);

    const rows = notifications.data?.notifications ?? [];
    const unseen = rows.filter((row) => !row.seen).length;

    const show = () => {
        const panel = panelRef.current;
        if (panel === null) return;
        panel.showPopover();
        setOpen(true);
        panel.focus();
        if (canMarkSeen && unseen > 0) {
            markSeen.mutate(rows.map((row) => row.id));
        }
    };
    const hide = () => {
        panelRef.current?.hidePopover();
        setOpen(false);
    };
    return (
        <>
            <button
                ref={buttonRef}
                type="button"
                aria-label={unseen === 0 ? m.notification_bell() : m.notification_bell_unseen({ count: unseen })}
                aria-expanded={open}
                aria-controls={panelId}
                onClick={() => {
                    if (open) hide();
                    else show();
                }}
                className={buttonClassName('ghost', 'sm', 'relative size-8 px-0')}
            >
                <BellIcon aria-hidden className="size-4" />
                {unseen === 0 ? null : (
                    <span
                        aria-hidden="true"
                        className={`absolute top-1.5 right-1.5 ring-2 ring-surface ${UNSEEN_DOT}`}
                    />
                )}
            </button>
            <div
                ref={panelRef}
                id={panelId}
                popover="auto"
                role="dialog"
                aria-labelledby={headingId}
                tabIndex={-1}
                className={[
                    // `hidden` until open: an author `display` would otherwise beat the UA's closed-popover rule and
                    // leave the panel over the page, catching clicks.
                    'fixed inset-auto m-0 hidden flex-col overflow-auto p-0 outline-none open:flex',
                    'border border-hairline bg-raised text-text shadow-overlay',
                    'motion-safe:animate-[ptbk-menu-enter_var(--motion-enter)_var(--ease-enter)]',
                    // A phone gets a sheet on the bottom edge; wider screens a panel under the bell, which sits at the
                    // end of the header's centred 64rem column.
                    'inset-x-0 bottom-0 max-h-[80dvh] w-full rounded-t-surface',
                    'sm:top-13 sm:right-[max(1rem,calc((100%-64rem)/2+1rem))] sm:bottom-auto sm:left-auto sm:max-h-[min(32rem,calc(100dvh-4rem))] sm:w-96 sm:rounded-surface',
                ].join(' ')}
            >
                {/* Rendered only while open, so a closed panel puts no lines in the page for anyone to find. */}
                {open ? (
                    <>
                        <h2 id={headingId} className="px-4 pt-3 pb-1 text-sm font-semibold">
                            {m.notification_bell()}
                        </h2>
                        <Suspense fallback={null}>
                            <BellBody
                                entries={notifications.data === undefined ? null : notifications.data.notifications}
                                failed={notifications.isError && notifications.data === undefined}
                                onFollow={hide}
                            />
                        </Suspense>
                        {/* Sticky, so a long list never scrolls the way to the page and the settings out of reach. */}
                        <div className="sticky bottom-0 mt-1 flex items-center justify-between gap-1 border-t border-hairline bg-raised p-1">
                            <Link to="/notifications" variant="standalone" onClick={hide} className={FOOTER_LINK}>
                                {m.notification_see_all()}
                                <ArrowRight aria-hidden className="size-3.5" />
                            </Link>
                            <Link
                                to="/notifications"
                                search={{ settings: 1 }}
                                variant="standalone"
                                onClick={hide}
                                className={FOOTER_LINK}
                            >
                                <Settings2 aria-hidden className="size-3.5" />
                                {m.notification_settings_button()}
                            </Link>
                        </div>
                    </>
                ) : null}
            </div>
        </>
    );
}
