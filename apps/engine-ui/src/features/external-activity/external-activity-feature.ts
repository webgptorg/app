import { AppWindow } from 'lucide-react';

import { defineFeature } from '../../app/registry/feature';
import { m } from '../../paraglide/messages';
import { EXTERNAL_ACTIVITY_REQUIREMENT } from './external-activity-queries';

export const externalActivityFeature = defineFeature({
    id: 'external-activity',
    requires: EXTERNAL_ACTIVITY_REQUIREMENT,
    nav: { group: 'work', order: 40, label: m.nav_activity, icon: AppWindow, to: '/activity' },
});
