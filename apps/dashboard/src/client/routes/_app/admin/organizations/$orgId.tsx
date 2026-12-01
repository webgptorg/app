import { createFileRoute, notFound } from '@tanstack/react-router';

import { adminOrganizationQuery } from '../../../../api/queries';
import { AdminOrganizationPage } from '../../../../features/admin/organizations/admin-organization-page';

const ORG_ID = /^[a-z2-7]{26}$/;

export const Route = createFileRoute('/_app/admin/organizations/$orgId')({
    beforeLoad: ({ params }) => {
        if (!ORG_ID.test(params.orgId)) {
            throw notFound();
        }
    },
    // Prefetch only, failures swallowed: the page shows its own loading and error state.
    loader: ({ context, params }) => {
        void context.queryClient.query(adminOrganizationQuery(context.apiClient, params.orgId)).catch(() => undefined);
    },
    component: function AdminOrganizationRoute() {
        return <AdminOrganizationPage orgId={Route.useParams().orgId} />;
    },
});
