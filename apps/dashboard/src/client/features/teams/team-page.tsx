import {
    ActionMenu,
    Avatar,
    Badge,
    Button,
    ConfirmDialog,
    EmptyState,
    ErrorState,
    Section,
    Skeleton,
    StatusPill,
} from '@ptbk/ui';
import type { MenuEntry, StatusTone } from '@ptbk/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { SearchX, UserPlus } from 'lucide-react';
import { lazy, Suspense, useRef, useState } from 'react';

import { m } from '../../../paraglide/messages';
import {
    apiRoutes,
    type InviteView,
    type MemberAccessView,
    type PersonView,
    type RefusedView,
    type TeamMemberView,
    type TeamView,
} from '../../../shared/api/routes';
import { teamNameSchema, type TeamName } from '../../../shared/team-name';
import { useApiClient } from '../../api/api-client-context';
import { dataOrThrow, enginesQuery, problemCode, queryKeys } from '../../api/queries';
import { ButtonLink } from '../../core/link';
import { usePasskeyPrompt } from '../passkeys/use-passkey-prompt';
import { useAppMutation } from '../../core/mutations';
import { ceremonyFailureMessage } from '../passkeys/ceremony-messages';
import { Crumb, Page } from '../shell/page';
import { useSession } from '../session/use-session';
import { StepUpFailedError, useStepUp } from '../step-up/step-up';
import { LinkProjectButton, ProjectRow } from './project-row';
import { accessState, personStateLabel, roleLabel, type PersonState } from './team-labels';
import { NameDialog } from './name-dialog';
import { teamKeys, teamQuery } from './team-queries';
import { TeamUsage } from './team-usage';

// Loaded on first use, so the page itself stays inside its bundle budget.
const InviteDialog = lazy(async () => ({ default: (await import('./invite-dialog')).InviteDialog }));
const AddPeopleDialog = lazy(async () => ({ default: (await import('./add-people-dialog')).AddPeopleDialog }));

const MANAGE = 'team.manage';
const DELETE = 'team.delete';
const MEMBERS = 'team.members.manage';
const PICK = 'team.people.pick';
const ROLES = 'team.roles.manage';
const LINK = 'team.engine.link';
const USAGE = 'team.usage.read';
const INVITE = 'org.members.manage';

interface Row {
    readonly key: string;
    readonly email: string;
    readonly role: PersonView['role'];
    readonly teamAdmin: boolean;
    readonly state: PersonState | null;
    /** "Access to 2 of 3", where a team's projects disagree about the person. */
    readonly stateText?: string;
    readonly userId: string | null;
    /** Why they are still on the engine, when it refused the removal. */
    readonly note?: string;
}

/**
 * Where someone stands across the team's projects. One project: its state. Several: the same state where all agree,
 * otherwise waiting if any request waits, else how many let them in. No projects: nothing to say.
 */
function memberState(access: readonly { readonly access: MemberAccessView }[]): Pick<Row, 'state' | 'stateText'> {
    const states = new Set(access.map((project) => project.access));
    const [only] = states;
    if (only === undefined) {
        return { state: null };
    }
    if (states.size === 1) {
        return { state: accessState(only) };
    }
    if (states.has('waiting')) {
        return { state: 'waiting' };
    }
    const approved = access.filter((project) => project.access === 'approved').length;
    return { state: 'has-access', stateText: m.team_access_some({ approved, total: access.length }) };
}

/** Everyone the team page lists, in one order: people in the team, then those on their way in or out. */
function rows(
    members: readonly TeamMemberView[],
    removing: readonly PersonView[],
    refused: readonly RefusedView[],
    invites: readonly InviteView[],
): Row[] {
    const outside = { teamAdmin: false, userId: null };
    return [
        ...members.map((person) => ({
            key: person.userId,
            email: person.email,
            role: person.role,
            teamAdmin: person.teamRole === 'admin',
            ...memberState(person.access),
            userId: person.userId,
        })),
        ...invites.map((invite) => ({
            ...outside,
            key: invite.inviteId,
            email: invite.email,
            role: invite.role,
            state: 'invited' as const,
        })),
        ...removing.map((person) => ({
            ...outside,
            key: `removing-${person.userId}`,
            email: person.email,
            role: person.role,
            state: 'removing' as const,
        })),
        ...refused.map((person) => ({
            ...outside,
            key: `refused-${person.userId}`,
            email: person.email,
            role: person.role,
            state: 'refused' as const,
            note: person.outcome === 'refused-owner' ? m.team_refused_owner() : m.team_refused_disabled(),
        })),
    ];
}

const STATE_TONES: Readonly<Record<PersonState, StatusTone>> = {
    invited: 'neutral',
    'not-opened': 'neutral',
    waiting: 'waiting',
    'has-access': 'success',
    removing: 'warning',
    refused: 'warning',
};

function PersonRow(props: {
    readonly row: Row;
    readonly teamId: string;
    readonly self: boolean;
    readonly canRemove: boolean;
    readonly canSetRole: boolean;
}) {
    const api = useApiClient();
    const { row } = props;
    const [confirming, setConfirming] = useState(false);
    const invalidates = [teamKeys.team(props.teamId), teamKeys.all, teamKeys.people];
    const remove = useAppMutation({
        mutationFn: async () => {
            const { teamId } = props;
            dataOrThrow(
                props.self
                    ? await api.call(apiRoutes.leaveTeam, { params: { teamId } })
                    : await api.call(apiRoutes.removeTeamMember, { params: { teamId, userId: row.userId ?? '' } }),
            );
        },
        invalidates,
        successMessage: () => (props.self ? m.team_left() : m.team_member_removed({ email: row.email })),
        onSuccess: () => {
            setConfirming(false);
        },
    });
    const setRole = useAppMutation({
        mutationFn: async (role: 'admin' | 'member') => {
            dataOrThrow(
                await api.call(apiRoutes.setTeamMemberRole, {
                    params: { teamId: props.teamId, userId: row.userId ?? '' },
                    body: { role },
                }),
            );
            return role;
        },
        invalidates,
        successMessage: (role) =>
            role === 'admin' ? m.team_admin_made({ email: row.email }) : m.team_admin_removed({ email: row.email }),
    });
    const items: MenuEntry[] = [];
    if (row.userId !== null && props.canSetRole) {
        items.push({
            kind: 'item',
            id: 'role',
            label: row.teamAdmin ? m.team_remove_admin() : m.team_make_admin(),
            onSelect: () => {
                setRole.mutate(row.teamAdmin ? 'member' : 'admin');
            },
        });
    }
    if (row.userId !== null && (props.canRemove || props.self)) {
        if (items.length > 0) {
            items.push({ kind: 'separator', id: 'sep' });
        }
        items.push({
            kind: 'item',
            id: 'remove',
            label: props.self ? m.team_leave() : m.team_member_remove(),
            tone: 'danger',
            onSelect: () => {
                setConfirming(true);
            },
        });
    }
    return (
        <li className="flex items-center gap-3 py-2.5">
            <Avatar name={row.email} />
            <span className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:gap-4">
                <span className="flex min-w-0 flex-1 flex-col">
                    <span className="[overflow-wrap:anywhere]">{row.email}</span>
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-muted">
                        {roleLabel(row.role)}
                        {row.teamAdmin ? <Badge tone="accent">{m.team_admin_badge()}</Badge> : null}
                    </span>
                    {row.note === undefined ? null : <span className="text-xs">{row.note}</span>}
                </span>
                {row.state === null ? null : (
                    <StatusPill tone={STATE_TONES[row.state]} className="self-start sm:self-center">
                        {row.stateText ?? personStateLabel(row.state)}
                    </StatusPill>
                )}
            </span>
            <span className="w-8 shrink-0">
                <ActionMenu
                    items={items}
                    variant="ghost"
                    size="sm"
                    label={m.team_person_actions({ email: row.email })}
                />
            </span>
            <ConfirmDialog
                open={confirming}
                onClose={() => {
                    setConfirming(false);
                }}
                onConfirm={() => {
                    remove.mutate();
                }}
                title={props.self ? m.team_leave_title() : m.team_member_remove_title({ email: row.email })}
                description={m.team_member_remove_body()}
                confirmLabel={props.self ? m.team_leave() : m.team_member_remove()}
                tone="danger"
                loading={remove.isPending}
            />
        </li>
    );
}

function TeamMenu(props: { readonly team: TeamView }) {
    const api = useApiClient();
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const [renaming, setRenaming] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const confirmation = useRef<symbol | null>(null);
    const { waitForPrompt, reopen } = usePasskeyPrompt(deleting);
    const { teamId, permissions } = props.team;
    const rename = useAppMutation({
        mutationFn: async (name: TeamName) =>
            dataOrThrow(await api.call(apiRoutes.renameTeam, { params: { teamId }, body: { name } })).team,
        invalidates: [teamKeys.all],
        onSuccess: async () => {
            setRenaming(false);
            await queryClient.invalidateQueries({ queryKey: teamKeys.team(teamId) });
        },
    });
    const { needsStepUp, stepUpInPlace } = useStepUp();
    const remove = useAppMutation({
        stepUp: { inPlace: waitForPrompt },
        mutationFn: async (requested: symbol) => {
            if (needsStepUp()) {
                await stepUpInPlace(waitForPrompt);
            }
            if (confirmation.current !== requested) {
                throw new StepUpFailedError({ kind: 'passkey', reason: 'cancelled' });
            }
            dataOrThrow(await api.call(apiRoutes.deleteTeam, { params: { teamId } }));
        },
        invalidates: [teamKeys.all, queryKeys.engines],
        successMessage: () => m.team_deleted({ name: props.team.name }),
        onSuccess: async () => {
            confirmation.current = null;
            setDeleting(false);
            await navigate({ to: '/engines' });
        },
    });
    const items: MenuEntry[] = [
        ...(permissions.includes(MANAGE)
            ? [
                  {
                      kind: 'item' as const,
                      id: 'rename',
                      label: m.team_rename(),
                      onSelect: () => {
                          setRenaming(true);
                      },
                  },
              ]
            : []),
        // A team with projects is refused (ADR 0026): they are removed first, each on its own page.
        ...(permissions.includes(DELETE) && props.team.engineIds.length === 0
            ? [
                  { kind: 'separator' as const, id: 'sep' },
                  {
                      kind: 'item' as const,
                      id: 'delete',
                      label: m.team_delete(),
                      tone: 'danger' as const,
                      onSelect: () => {
                          confirmation.current = Symbol();
                          setDeleting(true);
                      },
                  },
              ]
            : []),
    ];
    if (!permissions.includes(MANAGE) && !(permissions.includes(DELETE) && props.team.engineIds.length === 0)) {
        return null;
    }
    return (
        <>
            <ActionMenu items={items} label={m.team_actions({ name: props.team.name })} />
            <NameDialog<TeamName>
                open={renaming}
                title={m.team_rename_title()}
                nameLabel={m.team_name_label()}
                nameHint={m.team_name_hint()}
                parseName={(name) => teamNameSchema.safeParse(name).data}
                invalidName={m.team_name_invalid()}
                submitLabel={m.team_rename_submit()}
                initial={props.team.name}
                pending={rename.isPending}
                onSubmit={(name) => {
                    rename.mutate(name);
                }}
                onClose={() => {
                    setRenaming(false);
                }}
            />
            <ConfirmDialog
                open={deleting}
                onClose={() => {
                    confirmation.current = null;
                    setDeleting(false);
                    remove.reset();
                }}
                onConfirm={() => {
                    if (confirmation.current !== null) remove.mutate(confirmation.current);
                }}
                {...(remove.error instanceof StepUpFailedError
                    ? { error: ceremonyFailureMessage(remove.error.failure, 'authenticate') }
                    : {})}
                title={m.team_delete_title({ name: props.team.name })}
                description={m.team_delete_body_no_engine()}
                confirmLabel={m.team_delete()}
                tone="danger"
                confirmPhrase={props.team.name}
                loading={remove.isPending}
            >
                {reopen === null ? null : <Button onClick={reopen}>{m.passkey_reopen_prompt()}</Button>}
            </ConfirmDialog>
        </>
    );
}

function NotFound() {
    return (
        <EmptyState
            icon={<SearchX aria-hidden className="size-6" />}
            title={m.team_not_found_title()}
            headingLevel={1}
            description={m.team_not_found_body()}
            action={
                <ButtonLink to="/engines" variant="primary">
                    {m.engine_not_found_action()}
                </ButtonLink>
            }
        />
    );
}

/**
 * `/teams/:teamId`: a department (ADR 0026) with its projects, its people and where each stands, its usage, and the
 * ways in and out. What shows follows the team's own permissions, so a team admin sees what they may do here only.
 */
export function TeamPage(props: { readonly teamId: string }) {
    const api = useApiClient();
    const session = useSession();
    const team = useQuery(teamQuery(api, props.teamId));
    const engines = useQuery(enginesQuery(api));
    const [inviting, setInviting] = useState(false);
    const [adding, setAdding] = useState(false);
    // A dialog stays mounted once opened, so it can animate out when it closes.
    const [opened, setOpened] = useState<ReadonlySet<'invite' | 'add'>>(new Set());
    const open = (dialog: 'invite' | 'add') => {
        setOpened((before) => new Set([...before, dialog]));
        (dialog === 'invite' ? setInviting : setAdding)(true);
    };

    if (team.isPending) {
        return (
            <div>
                <span className="sr-only">{m.loading()}</span>
                <Skeleton className="h-40 w-full" />
            </div>
        );
    }
    if (team.isError) {
        return problemCode(team.error) === 'not-found' ? (
            <NotFound />
        ) : (
            <ErrorState message={m.team_error()} onRetry={() => void team.refetch()} retrying={team.isFetching} />
        );
    }
    const view = team.data.team;
    const can = (permission: string) => view.permissions.includes(permission);
    // Org managers act on anyone but an owner, whom only an owner acts on; a team admin on org members only (ADR 0026).
    const managesOrg = session.activeOrg.permissions.includes(INVITE);
    const mayActOn = (role: PersonView['role']) =>
        managesOrg ? role !== 'owner' || session.activeOrg.role === 'owner' : role === 'member';
    const people = rows(team.data.members, team.data.removing, team.data.refused, team.data.invites);
    return (
        <Page
            title={view.name}
            breadcrumbs={[
                <Crumb key="engines" to="/engines">
                    {m.nav_teams()}
                </Crumb>,
            ]}
            actions={<TeamMenu team={view} />}
            description={m.team_summary({ projects: view.engineIds.length, people: view.memberCount })}
        >
            <Section
                title={m.team_projects_title()}
                count={view.engineIds.length}
                {...(can(LINK) && view.engineIds.length > 0
                    ? { actions: <LinkProjectButton teamId={view.teamId} /> }
                    : {})}
            >
                {view.engineIds.length === 0 ? (
                    <div className="flex flex-wrap items-center gap-3 py-2 text-sm text-text-muted">
                        {m.team_no_engine_body()}
                        {can(LINK) ? <LinkProjectButton teamId={view.teamId} primary /> : null}
                    </div>
                ) : (
                    <ul className="divide-y divide-hairline">
                        {view.engineIds.map((engineId) => (
                            <ProjectRow
                                key={engineId}
                                team={view}
                                engineId={engineId}
                                engine={engines.data?.find((candidate) => candidate.engineId === engineId)}
                            />
                        ))}
                    </ul>
                )}
            </Section>
            <Section
                divided
                title={m.team_people_title()}
                count={people.length}
                {...(view.engineIds.length === 0 ? {} : { description: m.team_access_note() })}
                actions={
                    <>
                        {can(MEMBERS) && can(PICK) ? (
                            <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                    open('add');
                                }}
                            >
                                <UserPlus aria-hidden className="size-4" />
                                {m.team_add_people()}
                            </Button>
                        ) : null}
                        {managesOrg ? (
                            <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                    open('invite');
                                }}
                            >
                                {m.invite_open()}
                            </Button>
                        ) : null}
                    </>
                }
            >
                <ul className="divide-y divide-hairline">
                    {people.map((row) => (
                        <PersonRow
                            key={row.key}
                            row={row}
                            teamId={view.teamId}
                            self={row.userId === session.user.id}
                            canRemove={can(MEMBERS) && mayActOn(row.role)}
                            canSetRole={can(ROLES) && (row.role !== 'owner' || session.activeOrg.role === 'owner')}
                        />
                    ))}
                </ul>
            </Section>
            {can(USAGE) ? <TeamUsage team={view} /> : null}
            <Suspense fallback={null}>
                {opened.has('invite') ? (
                    <InviteDialog
                        open={inviting}
                        teamIds={[view.teamId]}
                        teamName={view.name}
                        onClose={() => {
                            setInviting(false);
                        }}
                    />
                ) : null}
                {opened.has('add') ? (
                    <AddPeopleDialog
                        open={adding}
                        team={view}
                        onClose={() => {
                            setAdding(false);
                        }}
                    />
                ) : null}
            </Suspense>
        </Page>
    );
}
