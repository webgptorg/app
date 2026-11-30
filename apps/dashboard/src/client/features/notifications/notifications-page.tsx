import {
    Button,
    EmptyState,
    EntityChip,
    RelativeTime,
    SegmentedControl,
    STATUS_TINT_CLASSES,
    useUiMessages,
} from '@ptbk/ui';
import { useQuery } from '@tanstack/react-query';
import { BellOff, CheckCheck, Settings2 } from 'lucide-react';
import { useId } from 'react';
import type { ReactNode } from 'react';

import { m } from '../../../paraglide/messages';
import type { NotificationView } from '../../../shared/api/notification-routes';
import { useApiClient } from '../../api/api-client-context';
import { useBrowser } from '../../core/browser';
import { Link } from '../../core/link';
import { useLocale } from '../../i18n/locale';
import { useSession } from '../session/use-session';
import { Page } from '../shell/page';
import { bellRenderContext } from './bell-entries';
import { notificationFeed } from './notification-feed';
import type { FeedEntry, FeedFilter } from './notification-feed';
import { notificationsQuery, useMarkNotificationsSeen } from './notification-queries';
import { NotificationSettingsPanel } from './notification-settings';

export interface NotificationsPageProps {
    readonly filter: FeedFilter;
    readonly onFilterChange: (filter: FeedFilter) => void;
    readonly settingsOpen: boolean;
    readonly onSettingsChange: (open: boolean) => void;
}

const ROW =
    'group flex items-start gap-3 rounded-surface px-3 py-2.5 text-text no-underline hover:bg-hover motion-safe:transition-colors motion-safe:duration-(--motion-state)';

/**
 * `/notifications`: the active organization's open notifications by day, each with its tone, its project and when it
 * last changed. Unlike the bell, looking does not mark them seen: following one does, and so does "Mark all as read".
 */
export function NotificationsPage(props: NotificationsPageProps) {
    const session = useSession();
    const canMarkSeen = session.activeOrg.permissions.includes('notification.manage');
    const notifications = useQuery(notificationsQuery(useApiClient()));
    const markSeen = useMarkNotificationsSeen();
    const rows = notifications.data?.notifications ?? [];
    const unseenIds = rows.filter((row) => !row.seen).map((row) => row.id);
    return (
        <Page
            title={m.notification_bell()}
            description={m.notification_page_description()}
            actions={
                <Button
                    variant="ghost"
                    size="sm"
                    aria-haspopup="dialog"
                    onClick={() => {
                        props.onSettingsChange(true);
                    }}
                >
                    <Settings2 aria-hidden className="size-4" />
                    {m.notification_settings_button()}
                </Button>
            }
        >
            <div className="flex flex-col gap-4">
                {/* Nothing to filter or mark on an empty page: it stays one calm line. */}
                {rows.length === 0 ? null : (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <SegmentedControl
                            aria-label={m.notification_filter_label()}
                            size="sm"
                            value={props.filter}
                            onChange={props.onFilterChange}
                            options={[
                                { value: 'all', label: m.notification_filter_all() },
                                {
                                    value: 'unread',
                                    label: m.notification_filter_unread(),
                                    count: unseenIds.length === 0 ? undefined : unseenIds.length,
                                },
                            ]}
                        />
                        {canMarkSeen ? (
                            <Button
                                variant="ghost"
                                size="sm"
                                disabled={unseenIds.length === 0}
                                onClick={() => {
                                    markSeen.mutate(unseenIds);
                                }}
                            >
                                <CheckCheck aria-hidden className="size-4" />
                                {m.notification_mark_all_read()}
                            </Button>
                        ) : null}
                    </div>
                )}
                <Feed
                    rows={notifications.data?.notifications ?? null}
                    failed={notifications.isError && notifications.data === undefined}
                    filter={props.filter}
                    onFollow={(id, unseen) => {
                        if (canMarkSeen && unseen) markSeen.mutate([id]);
                    }}
                />
            </div>
            <NotificationSettingsPanel
                open={props.settingsOpen}
                onClose={() => {
                    props.onSettingsChange(false);
                }}
            />
        </Page>
    );
}

function Feed(props: {
    readonly rows: readonly NotificationView[] | null;
    readonly failed: boolean;
    readonly filter: FeedFilter;
    readonly onFollow: (id: string, unseen: boolean) => void;
}) {
    const session = useSession();
    const { locale } = useLocale();
    const { now } = useBrowser();
    if (props.failed) {
        return <p className="py-6 text-sm text-text-muted">{m.notification_bell_failed()}</p>;
    }
    if (props.rows === null) {
        return null;
    }
    const at = now();
    const days = notificationFeed(props.rows, {
        orgName: session.activeOrg.name,
        context: bellRenderContext(locale, at),
        now: at,
        filter: props.filter,
    });
    if (days.length === 0) {
        return props.filter === 'unread' && props.rows.length > 0 ? (
            <EmptyState icon={<CheckCheck />} title={m.notification_empty_unread()} className="py-12" />
        ) : (
            <EmptyState
                icon={<BellOff />}
                title={m.notification_bell_empty()}
                description={m.notification_empty_description()}
                className="py-12"
            />
        );
    }
    return (
        <div className="flex flex-col gap-6">
            {days.map((day) => (
                <Day key={day.key} label={day.label}>
                    {day.entries.map((entry) => (
                        <FeedRow
                            key={entry.id}
                            entry={entry}
                            now={at}
                            onFollow={() => {
                                props.onFollow(entry.id, entry.unseen);
                            }}
                        />
                    ))}
                </Day>
            ))}
        </div>
    );
}

function Day(props: { readonly label: string; readonly children: ReactNode }) {
    const headingId = useId();
    return (
        <section aria-labelledby={headingId} className="flex flex-col gap-1">
            <h2 id={headingId} className="text-xs font-semibold text-text-muted">
                {props.label}
            </h2>
            <ul className="-mx-3 flex flex-col">{props.children}</ul>
        </section>
    );
}

function FeedRow(props: { readonly entry: FeedEntry; readonly now: number; readonly onFollow: () => void }) {
    const { entry } = props;
    const ui = useUiMessages();
    const Icon = entry.look.icon;
    const time = (
        <RelativeTime
            value={new Date(entry.at)}
            now={new Date(props.now)}
            className="text-xs whitespace-nowrap text-text-muted tabular-nums"
        />
    );
    const body = (
        <>
            <span
                aria-hidden="true"
                className={`flex size-8 shrink-0 items-center justify-center rounded-pill bg-[color-mix(in_oklab,var(--tint)_12%,transparent)] text-(--tint) ${STATUS_TINT_CLASSES[entry.look.tone]}`}
            >
                <Icon className="size-4" />
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5 pt-1.5">
                <span className={`text-sm ${entry.unseen ? 'font-medium text-text' : 'text-text-muted'}`}>
                    {entry.unseen ? <span className="sr-only">{`${m.notification_unread_marker()}: `}</span> : null}
                    {entry.line.before}
                    {entry.line.project === null ? null : <EntityChip label={entry.line.project} interactive={false} />}
                    {entry.line.after}
                </span>
                {/* On a phone the time joins the outage line under the text, so the line keeps the width. */}
                <span className="flex flex-wrap items-center gap-x-1.5 text-xs text-text-muted tabular-nums sm:contents">
                    <span className="sm:hidden">{time}</span>
                    {entry.outage === null ? null : (
                        <>
                            <span aria-hidden="true" className="sm:hidden">
                                ·
                            </span>
                            <span className="sm:block">{entry.outage}</span>
                        </>
                    )}
                </span>
            </span>
            <span className="hidden shrink-0 pt-1.5 sm:block">{time}</span>
            <span
                aria-hidden="true"
                className={`mt-3 size-2 shrink-0 rounded-pill ${entry.unseen ? 'bg-(--status-info)' : 'bg-transparent'}`}
            />
        </>
    );
    const { target } = entry;
    return (
        <li>
            {target.to === 'project' ? (
                // The project's registered hostname only, as a top-level tab without opener or referrer.
                <a
                    href={target.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    referrerPolicy="no-referrer"
                    onClick={props.onFollow}
                    className={ROW}
                >
                    {body}
                    <span className="sr-only">{` ${ui.opensInNewTab()}`}</span>
                </a>
            ) : target.to === 'engine-page' ? (
                <Link
                    to="/engines/$engineId"
                    params={{ engineId: target.engineId }}
                    variant="standalone"
                    onClick={props.onFollow}
                    className={ROW}
                >
                    {body}
                </Link>
            ) : (
                <Link to={target.path} variant="standalone" onClick={props.onFollow} className={ROW}>
                    {body}
                </Link>
            )}
        </li>
    );
}
