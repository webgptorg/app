import { queryOptions } from '@tanstack/react-query';
import { createContext, useContext } from 'react';

import { apiRoutes, type LinkCodeStatusView, type LinkEligibilityView } from '../../../shared/api/routes';
import type { ApiClient } from '../../api/api-client';
import { dataOrThrow } from '../../api/queries';

// Here rather than in api/queries.ts, which the entry loads: only /engines/new asks for these.

/** Poll the current pairing while the page is visible. */
export const LINK_POLL_MS = 3000;

/**
 * The team a link on `/engines/new` is for, if any. Its codes are then read through the team's routes, which its team
 * admins may use too (ADR 0026); the organization's routes are for its owners and admins only.
 */
export const LinkTeamContext = createContext<string | undefined>(undefined);

export function useLinkTeam(): string | undefined {
    return useContext(LinkTeamContext);
}

/** Whether `/engines/new` may offer a link code, with the code lifetime and the install guide (D-10). */
export function linkEligibilityQuery(client: ApiClient, teamId: string | undefined) {
    return queryOptions({
        queryKey: ['link-eligibility', teamId ?? null] as const,
        queryFn: async ({ signal }): Promise<LinkEligibilityView> =>
            teamId === undefined
                ? dataOrThrow(await client.call(apiRoutes.linkEligibility, {}, signal))
                : dataOrThrow(await client.call(apiRoutes.teamLinkEligibility, { params: { teamId } }, signal)),
    });
}

/** One link code's state, by its ID; never the code itself. */
export function linkCodeQuery(client: ApiClient, linkCodeId: string, teamId: string | undefined) {
    return queryOptions({
        queryKey: ['link-codes', linkCodeId, teamId ?? null] as const,
        queryFn: async ({ signal }): Promise<LinkCodeStatusView> =>
            teamId === undefined
                ? dataOrThrow(await client.call(apiRoutes.getLinkCode, { params: { linkCodeId } }, signal))
                : dataOrThrow(await client.call(apiRoutes.getTeamLinkCode, { params: { teamId, linkCodeId } }, signal)),
    });
}
