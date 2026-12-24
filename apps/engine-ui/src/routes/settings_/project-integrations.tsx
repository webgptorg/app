import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';

import { requireFeature } from '../../app/registry/require-feature';
import { ProjectIntegrationsPage } from '../../features/project-integrations/project-integrations-page';
import { projectIntegrationsQuery } from '../../features/project-integrations/project-integrations-queries';

export const Route = createFileRoute('/settings_/project-integrations')({
    beforeLoad: requireFeature('project-integrations'),
    validateSearch: z.object({ view: z.enum(['import']).optional().catch(undefined) }),
    loader: ({ context }) => {
        context.queryClient.query(projectIntegrationsQuery(context.engineApi)).catch(() => undefined);
    },
    component: ProjectIntegrationsPage,
});
