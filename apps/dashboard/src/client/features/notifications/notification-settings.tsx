import { Drawer, SegmentedControl } from '@ptbk/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useRef } from 'react';
import type { ReactNode, RefObject } from 'react';

import { m } from '../../../paraglide/messages';
import { notificationRoutes } from '../../../shared/api/notification-routes';
import type { NotificationPreferenceView } from '../../../shared/api/notification-routes';
import { notificationChannelSchema } from '../../../shared/notifications/notification-kind';
import type { NotificationChannel } from '../../../shared/notifications/notification-kind';
import { anyKind, NOTIFICATION_KIND_IDS } from '../../../shared/notifications/registry';
import type { NotificationKind } from '../../../shared/notifications/registry';
import { useApiClient } from '../../api/api-client-context';
import { dataOrThrow, queryKeys } from '../../api/queries';
import { useAppMutation } from '../../core/mutations';
import { useSession } from '../session/use-session';
import { KIND_PRESENTATION, NOTIFICATION_TOPICS } from './kind-presentation';
import type { NotificationTopic } from './kind-presentation';
import { notificationPreferencesQuery } from './notification-queries';

const CHANNEL_LABELS: Readonly<Record<NotificationChannel, () => string>> = {
    off: m.notification_channel_short_off,
    'in-app': m.notification_channel_short_in_app,
    email: m.notification_channel_short_email,
};

interface SavePreference {
    readonly kind: NotificationKind;
    readonly channel: NotificationChannel;
}

/**
 * "Notification settings" as a side panel: the person's own choice per kind in the active organization, grouped by
 * topic, with their role's default marked. Choosing the default again drops the override on the server, so a later role
 * change moves them along with it. The panel is a modal `<dialog>`: focus stays inside, Esc closes it.
 */
export function NotificationSettingsPanel(props: { readonly open: boolean; readonly onClose: () => void }) {
    // Focus starts on the panel's text, not on Close: the ring on a button nobody chose would be the loudest thing in it.
    const startRef = useRef<HTMLDivElement>(null);
    return (
        <Drawer
            open={props.open}
            onClose={props.onClose}
            title={m.notification_settings_title()}
            size="md"
            initialFocusRef={startRef}
        >
            {props.open ? <SettingsBody startRef={startRef} /> : null}
        </Drawer>
    );
}

function SettingsBody({ startRef }: { readonly startRef: RefObject<HTMLDivElement | null> }) {
    const { permissions } = useSession().activeOrg;
    return (
        <div ref={startRef} tabIndex={-1} className="flex flex-col gap-6 outline-none">
            <div className="flex flex-col gap-2 text-sm text-text-muted">
                <p>{m.notification_settings_description()}</p>
                <p className="text-xs">{m.notification_settings_legend()}</p>
            </div>
            <Preferences canManage={permissions.includes('notification.manage')} />
            <p className="border-t border-hairline pt-4 text-xs text-text-muted">{m.notification_settings_always()}</p>
        </div>
    );
}

function Preferences({ canManage }: { readonly canManage: boolean }) {
    const api = useApiClient();
    const queryClient = useQueryClient();
    const preferences = useQuery(notificationPreferencesQuery(api));
    const saving = useRef<NotificationKind | null>(null);
    const save = useAppMutation({
        mutationFn: async ({ kind, channel }: SavePreference) => {
            saving.current = kind;
            return dataOrThrow(
                await api.call(notificationRoutes.setNotificationPreference, { params: { kind }, body: { channel } }),
            ).preferences;
        },
        onSuccess: (next) => {
            queryClient.setQueryData(queryKeys.notificationPreferences, next);
        },
        successMessage: (_, { kind }) => m.notification_settings_saved({ kind: anyKind(kind).copy.label() }),
        errorMessage: () =>
            saving.current === null
                ? undefined
                : m.notification_settings_save_failed({ kind: anyKind(saving.current).copy.label() }),
    });
    if (preferences.isError) {
        return <p className="text-sm text-text-muted">{m.notification_settings_failed()}</p>;
    }
    if (preferences.data === undefined) {
        return null;
    }
    const byKind = new Map(preferences.data.map((preference) => [preference.kind, preference]));
    const topics = NOTIFICATION_TOPICS.flatMap((topic) => {
        const rows = NOTIFICATION_KIND_IDS.flatMap((kind) => {
            const preference = byKind.get(kind);
            return preference === undefined || KIND_PRESENTATION[kind].topic !== topic.id ? [] : [preference];
        });
        return rows.length === 0 ? [] : [{ ...topic, rows }];
    });
    return (
        <div className="flex flex-col gap-6">
            {topics.map((topic) => (
                <Topic key={topic.id} id={topic.id} title={topic.title()}>
                    {topic.rows.map((preference) => (
                        <PreferenceRow
                            key={preference.kind}
                            preference={preference}
                            disabled={!canManage}
                            onChange={(channel) => {
                                save.mutate({ kind: preference.kind, channel });
                            }}
                        />
                    ))}
                </Topic>
            ))}
        </div>
    );
}

function Topic(props: { readonly id: NotificationTopic; readonly title: string; readonly children: ReactNode }) {
    const headingId = useId();
    return (
        <section aria-labelledby={headingId} className="flex flex-col">
            <h3 id={headingId} className="text-xs font-semibold text-text-muted">
                {props.title}
            </h3>
            {props.id === 'inside' ? (
                <p className="mt-1 text-xs text-text-muted">{m.notification_topic_inside_note()}</p>
            ) : null}
            <ul className="flex flex-col divide-y divide-hairline">{props.children}</ul>
        </section>
    );
}

function PreferenceRow(props: {
    readonly preference: NotificationPreferenceView;
    readonly disabled: boolean;
    readonly onChange: (channel: NotificationChannel) => void;
}) {
    const labelId = useId();
    const descriptionId = useId();
    const { kind, channel, defaultChannel } = props.preference;
    return (
        <li className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <div className="flex min-w-0 flex-col gap-0.5">
                <span id={labelId} className="text-sm font-medium">
                    {anyKind(kind).copy.label()}
                </span>
                <span id={descriptionId} className="text-xs text-text-muted">
                    {KIND_PRESENTATION[kind].description()}
                </span>
            </div>
            <div className="flex shrink-0 flex-col items-start gap-1 sm:items-end">
                <SegmentedControl
                    aria-labelledby={labelId}
                    aria-describedby={descriptionId}
                    size="sm"
                    value={channel}
                    disabled={props.disabled}
                    options={notificationChannelSchema.options.map((option) => ({
                        value: option,
                        label: CHANNEL_LABELS[option](),
                        mark: option === defaultChannel ? m.notification_channel_default_mark() : undefined,
                    }))}
                    onChange={(next) => {
                        if (next !== channel) props.onChange(next);
                    }}
                />
                <span aria-hidden="true" className="text-xs text-text-muted">
                    {m.notification_channel_default_caption({ channel: CHANNEL_LABELS[defaultChannel]() })}
                </span>
            </div>
        </li>
    );
}
