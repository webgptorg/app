import { BrandRobot, Button, EmptyState, ErrorState, Skeleton } from '@ptbk/ui';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { useState } from 'react';

import { m } from '../../../paraglide/messages';
import { apiRoutes, type EngineView, type TeamView } from '../../../shared/api/routes';
import type { TeamName } from '../../../shared/team-name';
import { LicenseNotice } from '../licensing/license-notice';
import { useApiClient } from '../../api/api-client-context';
import { dataOrThrow, enginesQuery } from '../../api/queries';
import { useBrowser } from '../../core/browser';
import { Link } from '../../core/link';
import { useAppMutation } from '../../core/mutations';
import { engineDisplayName, EngineIdentity } from '../engines/engine-identity';
import { EngineStatusPill } from '../engines/engine-status-pill';
import { PendingLinkCodes } from '../engines/pending-link-codes';
import { Page } from '../shell/page';
import { useSession } from '../session/use-session';
import { InviteOffers } from './invite-offers';
import { OpenTeamButton } from './open-team-button';
import { TeamNameDialog } from './team-name-dialog';
import { teamKeys, teamsQuery } from './team-queries';
import { LinkProjectButton, ProjectRow } from './project-row';

const MANAGE_PERMISSION = 'team.manage';
const LINK_PERMISSION = 'engine.link';
const TEAM_LINK_PERMISSION = 'team.engine.link';

/**
 * A team with one project, as teams v1 showed it: one row, the team's name over the project's address, so the many
 * teams made one per project read as projects. Two lines that never fight for one: who it is, then how it is.
 */
function SingleProjectTeam(props: { readonly team: TeamView; readonly engine: EngineView | undefined }) {
    const { team, engine } = props;
    const name = engine === undefined ? team.name : engineDisplayName(team, engine);
    return (
        <li className="flex items-center gap-3 py-3">
            <div className="flex min-w-0 flex-1 flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-4">
                <span className="min-w-0 flex-1">
                    <EngineIdentity engineId={team.engineIds[0] ?? null} name={name} hostname={engine?.hostname}>
                        <Link to="/teams/$teamId" params={{ teamId: team.teamId }} variant="standalone">
                            {name}
                        </Link>
                    </EngineIdentity>
                </span>
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1 ps-9 text-xs text-text-muted tabular-nums sm:ps-0">
                    {engine === undefined ? null : <EngineStatusPill engine={engine} />}
                    <span>{m.team_people_count({ count: team.memberCount })}</span>
                </span>
            </div>
            <OpenTeamButton team={team} engine={engine} />
        </li>
    );
}

/**
 * A team and its projects under it (ADR 0026): the team's name leads to its page, each project row is the same as on
 * that page. A team without projects says so, with "Link a project" for whoever may.
 */
function TeamGroup(props: { readonly team: TeamView; readonly engines: readonly EngineView[] | undefined }) {
    const { team } = props;
    const [only, ...others] = team.engineIds;
    if (only !== undefined && others.length === 0) {
        return <SingleProjectTeam team={team} engine={props.engines?.find((engine) => engine.engineId === only)} />;
    }
    return (
        <li className="flex flex-col gap-1 py-4 first:pt-0">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <h2 className="min-w-0 text-base font-semibold [overflow-wrap:anywhere]">
                    <Link to="/teams/$teamId" params={{ teamId: team.teamId }} variant="standalone">
                        {team.name}
                    </Link>
                </h2>
                <span className="text-xs text-text-muted tabular-nums">
                    {m.team_people_count({ count: team.memberCount })}
                </span>
            </div>
            {team.engineIds.length === 0 ? (
                <div className="flex flex-wrap items-center gap-3 py-2 text-sm text-text-muted">
                    {m.team_no_engine_body()}
                    {team.permissions.includes(TEAM_LINK_PERMISSION) ? (
                        <LinkProjectButton teamId={team.teamId} primary />
                    ) : null}
                </div>
            ) : (
                <ul className="divide-y divide-hairline">
                    {team.engineIds.map((engineId) => (
                        <ProjectRow
                            key={engineId}
                            team={team}
                            engineId={engineId}
                            engine={props.engines?.find((engine) => engine.engineId === engineId)}
                        />
                    ))}
                </ul>
            )}
        </li>
    );
}

/** Creates a team, then goes straight to linking its first project (teams spec, "Dashboard UI"). */
function NewTeamButton(props: { readonly primary: boolean }) {
    const api = useApiClient();
    const navigate = useNavigate();
    const { now } = useBrowser();
    const [suggestion, setSuggestion] = useState<string>();
    const create = useAppMutation({
        mutationFn: async (name: TeamName) =>
            dataOrThrow(await api.call(apiRoutes.createTeam, { body: { name } })).team,
        invalidates: [teamKeys.all],
        onSuccess: async (team) => {
            setSuggestion(undefined);
            await navigate({ to: '/engines/new', search: { team: team.teamId } });
        },
    });
    return (
        <>
            <Button
                variant={props.primary ? 'primary' : 'secondary'}
                onClick={() => {
                    const date = new Date(now());
                    const month = String(date.getMonth() + 1).padStart(2, '0');
                    const day = String(date.getDate()).padStart(2, '0');
                    setSuggestion(`project-${String(date.getFullYear())}-${month}-${day}`);
                }}
            >
                <Plus aria-hidden className="size-4" />
                {m.teams_new()}
            </Button>
            <TeamNameDialog
                open={suggestion !== undefined}
                {...(suggestion === undefined ? {} : { initial: suggestion, suggested: true })}
                title={m.teams_new_title()}
                description={m.teams_new_description()}
                submitLabel={m.teams_new_submit()}
                pending={create.isPending}
                onSubmit={(name) => {
                    create.mutate(name);
                }}
                onClose={() => {
                    setSuggestion(undefined);
                }}
            />
        </>
    );
}

/**
 * `/engines`, the signed-in landing page: projects grouped by team, every team for owners and admins and a member's own
 * teams otherwise.
 */
export function TeamListPage() {
    const api = useApiClient();
    const session = useSession();
    const canManage = session.activeOrg.permissions.includes(MANAGE_PERMISSION);
    const canLink = session.activeOrg.permissions.includes(LINK_PERMISSION);
    const teams = useQuery(teamsQuery(api));
    const engines = useQuery(enginesQuery(api));

    function content() {
        if (teams.isPending) {
            return (
                <div>
                    <span className="sr-only">{m.loading()}</span>
                    <Skeleton className="h-24 w-full" />
                </div>
            );
        }
        if (teams.isError) {
            return (
                <ErrorState
                    message={m.teams_error()}
                    onRetry={() => void teams.refetch()}
                    retrying={teams.isFetching}
                />
            );
        }
        if (teams.data.length === 0) {
            return (
                <EmptyState
                    illustration={<BrandRobot pose="assembling" size="md" />}
                    title={canManage ? m.teams_empty_title() : m.teams_empty_member_title()}
                    headingLevel={2}
                    description={canManage ? m.teams_empty_body() : m.teams_empty_member_body()}
                    {...(canManage ? { action: <NewTeamButton primary /> } : {})}
                />
            );
        }
        return (
            <ul className="divide-y divide-hairline" aria-label={m.teams_title()}>
                {teams.data.map((team) => (
                    <TeamGroup key={team.teamId} team={team} engines={engines.data} />
                ))}
            </ul>
        );
    }

    return (
        <Page
            title={m.teams_title()}
            {...(canManage && (teams.data?.length ?? 0) > 0 ? { actions: <NewTeamButton primary /> } : {})}
        >
            <InviteOffers />
            <LicenseNotice />
            {content()}
            {canLink ? <PendingLinkCodes /> : null}
        </Page>
    );
}
