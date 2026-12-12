import { createFileRoute, notFound } from '@tanstack/react-router';

import { AdminOrganizationPage } from '../../../../features/admin/organizations/admin-organization-page';

const ORG_ID = /^[a-z2-7]{26}$/;

export const Route = createFileRoute('/_app/admin/organizations/$orgId')({
    beforeLoad: ({ params }) => {
        if (!ORG_ID.test(params.orgId)) {
            throw notFound();
        }
    },
    component: function AdminOrganizationRoute() {
        return <AdminOrganizationPage orgId={Route.useParams().orgId} />;
    },
});
