import { BrandRobot, Button, EmptyState, ErrorState, Section, Skeleton } from '@ptbk/ui';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { useState } from 'react';

import { m } from '../../../paraglide/messages';
import type { EngineView, TeamView } from '../../../shared/api/routes';
import { engineLabelSchema, type EngineLabel } from '../../../shared/engine-label';
import { LicenseNotice } from '../licensing/license-notice';
import { useApiClient } from '../../api/api-client-context';
import { enginesQuery } from '../../api/queries';
import { useBrowser } from '../../core/browser';
import { Link } from '../../core/link';
import { engineDisplayName, EngineIdentity } from '../engines/engine-identity';
import { EngineStatusPill } from '../engines/engine-status-pill';
import { PendingLinkCodes } from '../engines/pending-link-codes';
import { Page } from '../shell/page';
import { useSession } from '../session/use-session';
import { InviteOffers } from './invite-offers';
import { OpenTeamButton } from './open-team-button';
import { NameDialog } from './name-dialog';
import { teamsQuery } from './team-queries';
import { LinkProjectButton, ProjectRow } from './project-row';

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
 * that page. Empty teams are shown separately, with "Link a project" for whoever may.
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
                team.permissions.includes(TEAM_LINK_PERMISSION) ? (
                    <div className="py-2">
                        <LinkProjectButton teamId={team.teamId} primary />
                    </div>
                ) : null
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

/** Records the name in this navigation, so nothing is created until the pairing flow begins. */
function NewProjectButton(props: { readonly primary: boolean }) {
    const orgId = useSession().activeOrg.id;
    const navigate = useNavigate();
    const { now } = useBrowser();
    const [suggestion, setSuggestion] = useState<string>();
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
            <NameDialog<EngineLabel>
                open={suggestion !== undefined}
                {...(suggestion === undefined ? {} : { initial: suggestion, suggested: true })}
                title={m.teams_new_title()}
                description={m.teams_new_description()}
                nameLabel={m.teams_new_name_label()}
                parseName={(name) => engineLabelSchema.safeParse(name).data}
                invalidName={m.engine_name_invalid()}
                submitLabel={m.teams_new_submit()}
                onSubmit={(name) => {
                    setSuggestion(undefined);
                    void navigate({
                        to: '/engines/new',
                        state: (previous) => ({ ...previous, namedProject: { orgId, name } }),
                    });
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
    const canLink = session.activeOrg.permissions.includes(LINK_PERMISSION);
    const teams = useQuery(teamsQuery(api));
    const engines = useQuery(enginesQuery(api));
    const connected = (teams.data ?? []).filter((team) => team.engineIds.length > 0);
    const empty = (teams.data ?? []).filter((team) => team.engineIds.length === 0);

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
        if (connected.length === 0) {
            const canSeeProjects = canLink || teams.data.length > 0;
            return (
                <EmptyState
                    illustration={<BrandRobot pose="assembling" size="md" />}
                    title={canSeeProjects ? m.teams_empty_title() : m.teams_empty_member_title()}
                    headingLevel={2}
                    description={canSeeProjects ? m.teams_empty_body() : m.teams_empty_member_body()}
                    {...(canLink ? { action: <NewProjectButton primary /> } : {})}
                />
            );
        }
        return (
            <ul className="divide-y divide-hairline" aria-label={m.teams_title()}>
                {connected.map((team) => (
                    <TeamGroup key={team.teamId} team={team} engines={engines.data} />
                ))}
            </ul>
        );
    }

    return (
        <Page
            title={m.teams_title()}
            {...(canLink && connected.length > 0 ? { actions: <NewProjectButton primary /> } : {})}
        >
            <InviteOffers />
            <LicenseNotice />
            {content()}
            {canLink ? <PendingLinkCodes /> : null}
            {empty.length === 0 ? null : (
                <Section title={m.teams_without_projects()} count={empty.length}>
                    <ul className="divide-y divide-hairline" aria-label={m.teams_without_projects()}>
                        {empty.map((team) => (
                            <TeamGroup key={team.teamId} team={team} engines={engines.data} />
                        ))}
                    </ul>
                </Section>
            )}
        </Page>
    );
}
