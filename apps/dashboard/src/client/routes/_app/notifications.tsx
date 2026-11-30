import { createFileRoute, notFound } from '@tanstack/react-router';

import { NotificationsPage } from '../../features/notifications/notifications-page';
import type { FeedFilter } from '../../features/notifications/notification-feed';

interface NotificationsSearch {
    /** `1` opens the settings panel: the bell, Account settings and every email link to it so. */
    readonly settings?: 1;
    readonly show?: 'unread';
}

function withSearch(settings: boolean, show: FeedFilter): NotificationsSearch {
    return { ...(settings ? { settings: 1 } : {}), ...(show === 'unread' ? { show: 'unread' } : {}) };
}

export const Route = createFileRoute('/_app/notifications')({
    validateSearch: (search: Readonly<Record<string, unknown>>): NotificationsSearch =>
        withSearch(
            search['settings'] === 1 || search['settings'] === '1' || search['settings'] === true,
            search['show'] === 'unread' ? 'unread' : 'all',
        ),
    // No prefetch: the shell's bell has the list already, and a loader would pull every kind's copy into the entry.
    beforeLoad: ({ context }) => {
        if (!context.session.activeOrg.permissions.includes('notification.read')) {
            throw notFound();
        }
    },
    component: function Notifications() {
        const search = Route.useSearch();
        const navigate = Route.useNavigate();
        return (
            <NotificationsPage
                filter={search.show ?? 'all'}
                onFilterChange={(filter: FeedFilter) => {
                    void navigate({
                        search: (previous) => withSearch(previous.settings === 1, filter),
                        replace: true,
                    });
                }}
                settingsOpen={search.settings === 1}
                onSettingsChange={(open) => {
                    // Opening is a step Back undoes, as on a phone; closing replaces it, so Back never reopens it.
                    void navigate({
                        search: (previous) => withSearch(open, previous.show ?? 'all'),
                        replace: !open,
                    });
                }}
            />
        );
    },
});
