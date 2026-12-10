import { KNOWN_CAPABILITIES } from '@ptbk/engine-api';
import { queryOptions, useQuery } from '@tanstack/react-query';

import { unwrap } from '../../app/api-errors';
import { useEngineApi } from '../../app/engine-api-context';
import { useAllows } from '../../app/registry/use-visible-features';
import { sessionKeys } from './session-keys';

export function useMemberProfile() {
    const engineApi = useEngineApi();
    const available = useAllows({ capability: KNOWN_CAPABILITIES.memberProfile });
    const query = useQuery({
        ...queryOptions({
            queryKey: sessionKeys.profile(),
            queryFn: async ({ signal }) => unwrap(await engineApi.me.getProfile(signal)),
        }),
        enabled: available,
    });
    return { available, query };
}
