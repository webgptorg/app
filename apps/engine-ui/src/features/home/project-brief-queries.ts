import { KNOWN_CAPABILITIES } from '@ptbk/engine-api';
import type { EngineApiClient } from '@ptbk/engine-api';
import { queryOptions } from '@tanstack/react-query';

import { unwrap } from '../../app/api-errors';
import type { FeatureRequirement } from '../../app/registry/feature';
import { homeKeys } from './home-keys';

export const PROJECT_BRIEF_REQUIREMENT = {
    capability: KNOWN_CAPABILITIES.projectBrief,
    permission: 'settings.manage',
} as const satisfies FeatureRequirement;

const BRIEF_POLL_MS = 15_000;
const GENERATING_POLL_MS = 2_000;

export function projectBriefQueryOptions(engineApi: EngineApiClient) {
    return queryOptions({
        queryKey: homeKeys.projectBrief(),
        queryFn: async ({ signal }) => unwrap(await engineApi.projectBrief.get(signal)),
        staleTime: GENERATING_POLL_MS,
        refetchInterval: (query) => (query.state.data?.generating === true ? GENERATING_POLL_MS : BRIEF_POLL_MS),
    });
}
