import { useQuery } from '@tanstack/react-query';

import type { TeamView } from '../../../shared/api/routes';
import { useApiClient } from '../../api/api-client-context';
import { useSession } from '../session/use-session';
import { teamsQuery } from '../teams/team-queries';

const TEAM_READ = 'team.read';

/**
 * The project's team, and the name it lends the project: a team with one project names it, as teams v1 did. A team
 * made for a project nobody named carries its hostname or ID, which is no name; a team of several names none.
 */
export function useEngineTeam(
    engineId: string,
    hostname: string,
): {
    readonly team: TeamView | undefined;
    readonly givenName: string | null;
} {
    const api = useApiClient();
    const session = useSession();
    const teams = useQuery({ ...teamsQuery(api), enabled: session.activeOrg.permissions.includes(TEAM_READ) });
    const team = teams.data?.find((candidate) => candidate.engineIds.some((id) => id === engineId));
    const isGiven =
        team !== undefined && team.engineIds.length === 1 && team.name !== hostname && team.name !== engineId;
    return { team, givenName: isGiven ? team.name : null };
}
