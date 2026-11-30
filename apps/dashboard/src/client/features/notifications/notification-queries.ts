import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';

import type { RouteResponse } from '../../../shared/api/contract';
import { notificationRoutes } from '../../../shared/api/notification-routes';
import type { ApiClient } from '../../api/api-client';
import { useApiClient } from '../../api/api-client-context';
import { dataOrThrow, queryKeys } from '../../api/queries';

/** The bell follows quietly while the tab is in front: on focus and once a minute, like the project list. */
export const NOTIFICATIONS_REFETCH_MS = 60_000;

/** The active organization's open notifications, and which other organizations have something unseen. */
export function notificationsQuery(client: ApiClient) {
    return queryOptions({
        queryKey: queryKeys.notifications,
        queryFn: async ({ signal }) => dataOrThrow(await client.call(notificationRoutes.listNotifications, {}, signal)),
        refetchInterval: NOTIFICATIONS_REFETCH_MS,
        refetchIntervalInBackground: false,
        refetchOnWindowFocus: true,
    });
}

export function notificationPreferencesQuery(client: ApiClient) {
    return queryOptions({
        queryKey: queryKeys.notificationPreferences,
        queryFn: async ({ signal }) =>
            dataOrThrow(await client.call(notificationRoutes.listNotificationPreferences, {}, signal)).preferences,
    });
}

type NotificationList = RouteResponse<typeof notificationRoutes.listNotifications>;

/**
 * Marks rows seen. The dot goes at once; the refetch afterwards is the truth either way, so a failure needs no word. A
 * row that has closed meanwhile is simply gone from the next list.
 */
export function useMarkNotificationsSeen() {
    const api = useApiClient();
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: async (ids: readonly string[]) => {
            dataOrThrow(await api.call(notificationRoutes.markNotificationsSeen, { body: { ids: [...ids] } }));
        },
        onMutate: (ids) => {
            queryClient.setQueryData<NotificationList>(queryKeys.notifications, (list) =>
                list === undefined
                    ? list
                    : {
                          ...list,
                          notifications: list.notifications.map((row) =>
                              ids.includes(row.id) ? { ...row, seen: true } : row,
                          ),
                      },
            );
        },
        onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.notifications }),
    });
}
