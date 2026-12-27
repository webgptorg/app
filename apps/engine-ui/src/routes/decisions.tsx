import { createFileRoute, lazyRouteComponent } from '@tanstack/react-router';
import { requireFeature } from '../app/registry/require-feature';

export const Route = createFileRoute('/decisions')({
    beforeLoad: requireFeature('decisions'),
    component: lazyRouteComponent(() => import('../features/decisions/decisions-page'), 'DecisionsPage'),
});
