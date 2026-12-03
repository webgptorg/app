import { queryOptions } from '@tanstack/react-query';

import { apiRoutes } from '../../../shared/api/routes';
import type { ApiClient } from '../../api/api-client';
import { dataOrThrow } from '../../api/queries';

export const teamKeys = {
    all: ['teams'] as const,
    team: (teamId: string) => ['teams', teamId] as const,
    teamPeople: (teamId: string) => ['teams', teamId, 'people'] as const,
    usage: (teamId: string) => ['teams', teamId, 'usage'] as const,
    people: ['org', 'people'] as const,
    offers: ['invite-offers'] as const,
};

export function teamsQuery(client: ApiClient) {
    return queryOptions({
        queryKey: teamKeys.all,
        queryFn: async ({ signal }) => dataOrThrow(await client.call(apiRoutes.listTeams, {}, signal)).teams,
    });
}

/** The team, its people with their access, people being removed, and pending invitations naming it. */
export function teamQuery(client: ApiClient, teamId: string) {
    return queryOptions({
        queryKey: teamKeys.team(teamId),
        queryFn: async ({ signal }) =>
            dataOrThrow(await client.call(apiRoutes.getTeam, { params: { teamId } }, signal)),
    });
}

/** The organization's people not yet in the team, to add: ID and email only (ADR 0026). */
export function teamPeopleQuery(client: ApiClient, teamId: string) {
    return queryOptions({
        queryKey: teamKeys.teamPeople(teamId),
        queryFn: async ({ signal }) =>
            dataOrThrow(await client.call(apiRoutes.listTeamPeople, { params: { teamId } }, signal)).people,
    });
}

/** The team's counts on the organization's meters, beside the organization's own. */
export function teamUsageQuery(client: ApiClient, teamId: string) {
    return queryOptions({
        queryKey: teamKeys.usage(teamId),
        queryFn: async ({ signal }) =>
            dataOrThrow(await client.call(apiRoutes.getTeamUsage, { params: { teamId } }, signal)),
    });
}

export function peopleQuery(client: ApiClient) {
    return queryOptions({
        queryKey: teamKeys.people,
        queryFn: async ({ signal }) => dataOrThrow(await client.call(apiRoutes.listOrgMembers, {}, signal)),
    });
}

/** Pending invitations to the signed-in address, from any organization (D-33). */
export function inviteOffersQuery(client: ApiClient) {
    return queryOptions({
        queryKey: teamKeys.offers,
        queryFn: async ({ signal }) => dataOrThrow(await client.call(apiRoutes.listInviteOffers, {}, signal)).offers,
    });
}
