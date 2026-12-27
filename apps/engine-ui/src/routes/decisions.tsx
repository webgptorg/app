import { createFileRoute, lazyRouteComponent } from '@tanstack/react-router';
import { requireFeature } from '../app/registry/require-feature';

export const Route = createFileRoute('/decisions')({
    beforeLoad: requireFeature('decisions'),
    validateSearch: (search: Record<string, unknown>) =>
        typeof search['name'] === 'string' ? { name: search['name'] } : ({} as { name?: string }),
    component: lazyRouteComponent(() => import('../features/decisions/decisions-page'), 'DecisionsPage'),
});
