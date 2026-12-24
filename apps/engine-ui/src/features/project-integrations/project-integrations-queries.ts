import { KNOWN_CAPABILITIES, PROJECT_INTEGRATION_PERMISSION } from '@ptbk/engine-api';
import type { EngineApiClient } from '@ptbk/engine-api';
import { queryOptions, useQuery } from '@tanstack/react-query';

import { unwrap } from '../../app/api-errors';
import { useEngineApi } from '../../app/engine-api-context';
import type { FeatureRequirement } from '../../app/registry/feature';

export const PROJECT_INTEGRATIONS: FeatureRequirement = {
    capability: KNOWN_CAPABILITIES.projectIntegrations,
    permission: PROJECT_INTEGRATION_PERMISSION,
};
export const PROJECT_INTEGRATIONS_KEY = ['project-integrations'] as const;

export function projectIntegrationsQuery(engine: EngineApiClient) {
    return queryOptions({
        queryKey: PROJECT_INTEGRATIONS_KEY,
        queryFn: async ({ signal }) => unwrap(await engine.projectIntegrations.get(signal)),
        refetchInterval: 30_000,
    });
}

export function useProjectIntegrations(enabled = true) {
    return useQuery({ ...projectIntegrationsQuery(useEngineApi()), enabled });
}
