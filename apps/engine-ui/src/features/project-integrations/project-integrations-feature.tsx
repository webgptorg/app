import type { AgentId } from '@ptbk/engine-api';
import { lazy, Suspense } from 'react';

import { defineFeature } from '../../app/registry/feature';
import type { Attention } from '../../app/registry/feature';
import { m } from '../../paraglide/messages';
import { PROJECT_INTEGRATIONS, useProjectIntegrations } from './project-integrations-queries';

const AgentSources = lazy(() => import('./agent-sources').then((module) => ({ default: module.AgentSources })));

function AgentCard({ agentId }: { readonly agentId: AgentId }) {
    return (
        <Suspense fallback={null}>
            <AgentSources agentId={agentId} />
        </Suspense>
    );
}

function useSourcesAttention(): Attention {
    const query = useProjectIntegrations();
    const entries = query.data?.attention ?? [];
    return {
        count: entries.length,
        to: '/settings/project-integrations',
        pending: query.isPending,
        detail: [...new Set(entries.map((entry) => entry.name))].join(' · '),
    };
}

export const projectIntegrationsFeature = defineFeature({
    id: 'project-integrations',
    requires: PROJECT_INTEGRATIONS,
    commands: [
        {
            id: 'project-integrations.open',
            label: m.sources_title,
            keywords: () => [m.nav_settings(), 'MCP', 'SKILL'],
            to: '/settings/project-integrations',
        },
    ],
    attention: {
        id: 'project-integrations.attention',
        useAttention: useSourcesAttention,
        label: (count) => m.sources_attention({ count }),
    },
    agentOverviewCards: [{ id: 'project-integrations.agent', order: 45, component: AgentCard }],
});
