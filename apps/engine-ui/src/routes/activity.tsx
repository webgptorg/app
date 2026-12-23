import { createFileRoute, lazyRouteComponent } from '@tanstack/react-router';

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
    loader: ({ context, deps }) => {
        if (deps.record === undefined) {
            context.queryClient
                .query(externalActivityQueryOptions(context.engineApi, externalActivityParams(deps)))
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
