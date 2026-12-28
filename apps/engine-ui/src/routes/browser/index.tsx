import { LiveSessionId } from '@ptbk/engine-api';
import { createFileRoute } from '@tanstack/react-router';

import { requireFeature } from '../../app/registry/require-feature';
import { ManualBrowserPage } from '../../features/browser/manual-browser-page';

export const Route = createFileRoute('/browser/')({
    beforeLoad: requireFeature('manual-browser'),
    validateSearch: (search): { session?: LiveSessionId } => {
        const parsed = LiveSessionId.safeParse(search['session']);
        return parsed.success ? { session: parsed.data } : {};
    },
    component: ManualBrowserPage,
});
