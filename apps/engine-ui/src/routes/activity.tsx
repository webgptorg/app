import { KNOWN_CAPABILITIES } from '@ptbk/engine-api';
import { createFileRoute, lazyRouteComponent } from '@tanstack/react-router';

import { loadAccess } from '../app/registry/engine-access';
import { requireFeature } from '../app/registry/require-feature';
import {
    externalActivityQueryOptions,
    externalActionDetailQueryOptions,
} from '../features/external-activity/external-activity-queries';
import { ExternalActivitySearch, externalActivityParams } from '../features/external-activity/external-activity-search';

export const Route = createFileRoute('/activity')({
    beforeLoad: requireFeature('external-activity'),
    validateSearch: ExternalActivitySearch,
    loaderDeps: ({ search }) => search,
    loader: async ({ context, deps }) => {
        if (deps.record === undefined) {
            const access = await loadAccess(context);
            context.queryClient
                .query(
                    externalActivityQueryOptions(
                        context.engineApi,
                        externalActivityParams(deps, access.supports(KNOWN_CAPABILITIES.externalActivityCards)),
                    ),
                )
                .catch(() => undefined);
        } else {
            context.queryClient
                .query(externalActionDetailQueryOptions(context.engineApi, deps.record))
                .catch(() => undefined);
        }
    },
    component: lazyRouteComponent(
        () => import('../features/external-activity/external-activity-page'),
        'ExternalActivityPage',
    ),
});
