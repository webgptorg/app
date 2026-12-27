import { KNOWN_CAPABILITIES, type EngineApiClient } from '@ptbk/engine-api';
import { useQuery } from '@tanstack/react-query';
import { CircleCheck } from 'lucide-react';
import { defineFeature } from '../../app/registry/feature';
import { useEngineApi } from '../../app/engine-api-context';
import { unwrap } from '../../app/api-errors';
import { m } from '../../paraglide/messages';

export const DECISIONS_REQUIREMENT = { capability: KNOWN_CAPABILITIES.decisions, permission: 'chats.read' } as const;

export function decisionListOptions(api: EngineApiClient) {
    return {
        queryKey: ['decisions'] as const,
        queryFn: async ({ signal }: { signal: AbortSignal }) => unwrap(await api.decisions.list(signal)),
        refetchInterval: 5000,
    };
}

function useDecisionCount() {
    return useQuery(decisionListOptions(useEngineApi())).data?.pending ?? 0;
}

export const decisionsFeature = defineFeature({
    id: 'decisions',
    requires: DECISIONS_REQUIREMENT,
    nav: {
        group: 'work',
        order: 35,
        label: m.nav_decisions,
        icon: CircleCheck,
        to: '/decisions',
        useBadge: useDecisionCount,
    },
});
