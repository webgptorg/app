import { createFileRoute } from '@tanstack/react-router';

import {
    ADMIN_ORGANIZATIONS_SEARCH_MAX,
    adminOrganizationCursorSchema,
} from '../../../../../shared/api/admin-organizations';
import {
    AdminOrganizationsPage,
    type AdminOrganizationsSearch,
} from '../../../../features/admin/organizations/admin-organizations-page';

const SORTS = ['name', 'activity', 'created'] as const;

/** Whatever the URL holds is only a hint: anything the server would refuse is dropped, never sent. */
function parseSearch(search: Readonly<Record<string, unknown>>): AdminOrganizationsSearch {
    const { q, over, sort, cursor } = search;
    const text = typeof q === 'string' ? q.trim().slice(0, ADMIN_ORGANIZATIONS_SEARCH_MAX) : '';
    const sortId = SORTS.find((id) => id === sort);
    return {
        ...(text === '' ? {} : { q: text }),
        ...(over === 1 || over === '1' ? { over: 1 } : {}),
        ...(sortId === undefined ? {} : { sort: sortId }),
        ...(typeof cursor === 'string' && adminOrganizationCursorSchema.safeParse(cursor).success && cursor !== '0'
            ? { cursor }
            : {}),
    };
}

export const Route = createFileRoute('/_app/admin/organizations/')({
    validateSearch: parseSearch,
    component: function AdminOrganizationsRoute() {
        const navigate = Route.useNavigate();
        return (
            <AdminOrganizationsPage
                // The router keeps keys `validateSearch` leaves out, so the page reads only what it returns.
                search={parseSearch(Route.useSearch())}
                onSearchChange={(search) => {
                    void navigate({ search, replace: true });
                }}
            />
        );
    },
});
