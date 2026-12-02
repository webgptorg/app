import { queryOptions } from '@tanstack/react-query';

import { adminOrganizationRoutes, type AdminOrganizationListQuery } from '../../../../shared/api/admin-organizations';
import type { ApiClient } from '../../../api/api-client';
import { dataOrThrow } from '../../../api/queries';

/** Here rather than in `api/queries.ts`, so the staff console's contracts load with its pages only. */
export const organizationKeys = {
    list: (query: AdminOrganizationListQuery) => ['admin', 'organizations', query] as const,
    detail: (orgId: string) => ['admin', 'organization', orgId] as const,
};

/** One page of organizations, computed by the server for the search, filter and sort. */
export function adminOrganizationsQuery(client: ApiClient, query: AdminOrganizationListQuery) {
    return queryOptions({
        queryKey: organizationKeys.list(query),
        queryFn: async ({ signal }) =>
            dataOrThrow(await client.call(adminOrganizationRoutes.adminListOrganizations, { query }, signal)),
    });
}

export function adminOrganizationQuery(client: ApiClient, orgId: string) {
    return queryOptions({
        queryKey: organizationKeys.detail(orgId),
        queryFn: async ({ signal }) =>
            dataOrThrow(await client.call(adminOrganizationRoutes.adminGetOrganization, { params: { orgId } }, signal)),
    });
}
