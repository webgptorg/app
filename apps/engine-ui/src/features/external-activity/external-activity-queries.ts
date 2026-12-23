import { EXTERNAL_ACTIVITY_PERMISSION, KNOWN_CAPABILITIES } from '@ptbk/engine-api';
import type { EngineApiClient, ExternalActivityQuery } from '@ptbk/engine-api';
import { queryOptions } from '@tanstack/react-query';

import { unwrap } from '../../app/api-errors';
import type { FeatureRequirement } from '../../app/registry/feature';

export const EXTERNAL_ACTIVITY_REQUIREMENT = {
    capability: KNOWN_CAPABILITIES.externalActivity,
    permission: EXTERNAL_ACTIVITY_PERMISSION,
} as const satisfies FeatureRequirement;

/** Refresh only while visible, as the durable log can change without a platform event (e.g. reconciliation). */
export function externalActivityQueryOptions(api: EngineApiClient, query: ExternalActivityQuery) {
    return queryOptions({
        queryKey: ['external-activity', 'view', query] as const,
        queryFn: async ({ signal }) => unwrap(await api.externalActivity.list(query, signal)),
        staleTime: 5_000,
        refetchInterval: 15_000,
    });
}

export function externalActionDetailQueryOptions(api: EngineApiClient, path: string) {
    return queryOptions({
        queryKey: ['external-activity', 'detail', path] as const,
        queryFn: async ({ signal }) => unwrap(await api.externalActivity.detail(path, signal)),
        staleTime: 5_000,
        refetchInterval: 15_000,
    });
}

export const HOME_EXTERNAL_ACTIVITY = { sort: 'time', limit: 8 } as const;
