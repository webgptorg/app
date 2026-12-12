import type { Hono } from 'hono';

import { listAdminOrganizations, readAdminOrganization } from '../../domain/admin/admin-organizations';
import { orgIdSchema } from '../../domain/ids';
import { adminOrganizationRoutes } from '../../shared/api/admin-organizations';
import type { DashboardDeps } from '../deps';
import type { RouteBinder } from './bind-route';

/**
 * D-44's staff console: read-only, never a website lookup. Not audited, like the other staff reads; staff actions
 * are.
 */
export function bindAdminOrganizationRoutes(
    router: Hono,
    mount: string,
    deps: Pick<DashboardDeps, 'clock' | 'organizationDirectory' | 'orgPlans' | 'licensing' | 'metering' | 'engines'> & {
        readonly routes: RouteBinder;
    },
): void {
    const directory = {
        clock: deps.clock,
        directory: deps.organizationDirectory,
        plans: deps.orgPlans,
        licenses: deps.licensing?.store ?? null,
        metering: deps.metering,
        engines: deps.engines,
    };

    deps.routes.bind(router, mount, adminOrganizationRoutes.adminListOrganizations, async ({ input }) => ({
        kind: 'ok',
        body: await listAdminOrganizations(directory, input.query),
    }));

    deps.routes.bind(router, mount, adminOrganizationRoutes.adminGetOrganization, async ({ input }) => {
        const detail = await readAdminOrganization(directory, orgIdSchema.parse(input.params.orgId));
        return detail === null ? { kind: 'problem', status: 404, code: 'not-found' } : { kind: 'ok', body: detail };
    });
}
