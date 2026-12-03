import type { Hono } from 'hono';

import { emailAddressSchema, type EmailAddress } from '../../domain/auth/email-address';
import { EngineId } from '@ptbk/protocol';

import { teamPermissions } from '../../domain/authz/authorizer';
import { DASHBOARD_POLICY } from '../../domain/authz/policy';
import type { MeterCount } from '../../domain/metering/meter';
import { readUsageOverview } from '../../domain/metering/usage-overview';
import { utcDay } from '../../domain/usage/usage-day';
import {
    inviteIdSchema,
    linkCodeIdSchema,
    teamIdSchema,
    userIdSchema,
    type OrgId,
    type TeamId,
} from '../../domain/ids';
import { USAGE_HISTORY_DAYS } from '../../shared/api/usage';
import type { UsageEvent } from '../../domain/usage/usage-event';
import { resolveRequestLocale } from '../i18n/resolve-request-locale';
import { issueLinkCode } from '../../domain/registration/issue-link-code';
import type { EngineCreationPolicy } from '../../domain/registration/engine-creation-policy';
import type { LicenseGate } from '../../domain/licensing/license-service';
import {
    acceptInvite,
    acceptOfferedInvite,
    createInvites,
    listInviteOffers,
    resendInvite,
    revokeInvite,
    type InviteDeps,
    type Inviter,
} from '../../domain/teams/invites';
import type { ActiveSession } from '../../domain/auth/account';
import { changeOrgRole, leaveOrg, removeFromOrg } from '../../domain/teams/people';
import { issueAccessTicket, type MemberAccessDeps } from '../../domain/teams/member-access';
import type { InviteRecord, TeamRecord } from '../../domain/teams/team-store';
import {
    addTeamMember,
    createTeam,
    deleteTeam,
    findVisibleTeam,
    listTeamMembers,
    listTeams,
    removeTeamMember,
    renameTeam,
    setTeamRole,
    type TeamActor,
} from '../../domain/teams/teams';
import { createInviteJoinFlow } from '../../domain/teams/join-invite';
import { apiRoutes, type InviteView, type TeamView } from '../../shared/api/routes';
import { clearInviteCookie, INVITE_COOKIE_TTL_MS, inviteCookie, inviteToken } from './cookies';
import type { DashboardDeps } from '../deps';
import { resolveLinkCodeView } from './link-code-view';
import { cancelLinkCode, linkCodeStatus, linkEligibility } from './engine-routes';
import type { RequestContext, RouteBinder } from './bind-route';
import { notifyQuietly, planLimitNotifier } from './notify-quietly';

const NO_CONTENT = { kind: 'ok', body: undefined, status: 204 } as const;
/** The engine's join gateway page (teams spec, "Adding a person"), under its reserved `/auth/` prefix. */
const JOIN_PATH = '/auth/join';

export function memberAccessDeps(
    deps: Pick<DashboardDeps, 'teams' | 'engines' | 'memberKey' | 'clock' | 'random' | 'logger'>,
): MemberAccessDeps {
    return deps;
}
const NOT_FOUND = { kind: 'problem', status: 404, code: 'not-found' } as const;
const LAST_OWNER = { kind: 'problem', status: 409, code: 'last-owner' } as const;

function requestLocale(request: RequestContext) {
    return resolveRequestLocale({
        userLocale: null,
        cookieHeader: request.header('cookie'),
        acceptLanguage: request.header('accept-language'),
    });
}

function inviteView(invite: InviteRecord): InviteView {
    return {
        inviteId: invite.id,
        email: invite.email,
        role: invite.role,
        teamIds: [...invite.teamIds],
        createdAt: invite.createdAt,
        expiresAt: invite.expiresAt,
    };
}

async function teamView(deps: Pick<DashboardDeps, 'teams'>, actor: TeamActor, team: TeamRecord): Promise<TeamView> {
    const role = await deps.teams.memberRole(actor.orgId, team.id, actor.userId);
    return {
        teamId: team.id,
        name: team.name,
        engineIds: [...team.engineIds],
        memberCount: team.memberCount,
        isMember: role !== null,
        role,
        permissions: [...teamPermissions(DASHBOARD_POLICY, actor.orgRole, role)],
        createdAt: team.createdAt,
    };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Teams, the organization's people and invitations (ADR 0018). The organization is always the session's active one;
 * a team a member may not see answers exactly as one that does not exist.
 */
export function bindTeamRoutes(
    router: Hono,
    mount: string,
    deps: DashboardDeps & {
        readonly policy: EngineCreationPolicy;
        readonly routes: RouteBinder;
        readonly licenseGate: LicenseGate;
    },
): void {
    const bind = deps.routes.bind.bind(deps.routes);
    const inviteDeps: InviteDeps = {
        ...deps,
        accounts: deps.store.accounts,
        inviteLink: (token) => deps.links.invite(token),
        meterLimits: { entitlements: deps.entitlements, store: deps.metering, onLimit: planLimitNotifier(deps) },
    };

    bind(router, mount, apiRoutes.listTeams, async ({ session }) => {
        const teams = await listTeams(deps, session.actor);
        return {
            kind: 'ok',
            body: { teams: await Promise.all(teams.map((team) => teamView(deps, session.actor, team))) },
        };
    });

    bind(router, mount, apiRoutes.createTeam, async ({ input, session }) => {
        const team = await createTeam(deps, session.actor, input.body.name);
        return { kind: 'ok', body: { team: await teamView(deps, session.actor, team) } };
    });

    bind(router, mount, apiRoutes.getTeam, async ({ input, session }) => {
        const teamId = teamIdSchema.parse(input.params.teamId);
        const team = await findVisibleTeam(deps, session.actor, teamId);
        const members = await listTeamMembers(deps, session.actor, teamId);
        if (team === null || members === null) {
            return NOT_FOUND;
        }
        // Invitations are the organization's: a team admin may not invite, so they see none (ADR 0026).
        const readsPeople =
            deps.authorizer.can(session.actor, 'org.members.read', { kind: 'org', orgId: session.actor.orgId }).kind ===
            'allowed';
        const [removing, refused, invites] = await Promise.all([
            deps.teams.listRemoving(session.actor.orgId, teamId),
            deps.teams.listRefused(session.actor.orgId, teamId),
            readsPeople ? deps.teams.listPendingInvites(session.actor.orgId, deps.clock.nowMs()) : [],
        ]);
        return {
            kind: 'ok',
            body: {
                team: await teamView(deps, session.actor, team),
                members: members.map((member) => ({ ...member, access: [...member.access] })),
                removing: [...removing],
                refused: [...refused],
                invites: invites.filter((invite) => invite.teamIds.includes(teamId)).map(inviteView),
            },
        };
    });

    bind(router, mount, apiRoutes.renameTeam, async ({ input, session }) => {
        const teamId = teamIdSchema.parse(input.params.teamId);
        if ((await renameTeam(deps, session.actor, teamId, input.body.name)) === 'not-found') {
            return NOT_FOUND;
        }
        const team = await deps.teams.find(session.actor.orgId, teamId);
        return team === null ? NOT_FOUND : { kind: 'ok', body: { team: await teamView(deps, session.actor, team) } };
    });

    bind(router, mount, apiRoutes.deleteTeam, async ({ input, session }) => {
        switch (await deleteTeam(deps, session.actor, teamIdSchema.parse(input.params.teamId))) {
            case 'deleted':
                return NO_CONTENT;
            case 'has-projects':
                return { kind: 'problem', status: 409, code: 'team-has-projects' };
            case 'not-found':
                return NOT_FOUND;
        }
    });

    bind(router, mount, apiRoutes.createTeamLinkCode, async ({ input, request, session }) => {
        const team = await deps.teams.find(session.actor.orgId, teamIdSchema.parse(input.params.teamId));
        if (team === null) {
            return NOT_FOUND;
        }
        const outcome = await issueLinkCode(
            { ...deps, linkCodeTtlMs: deps.config.linkCodeTtlMs },
            { orgId: session.actor.orgId, userId: session.actor.userId },
            input.body?.ownerSetupCommitment ?? null,
            request.signal,
        );
        if (outcome.kind === 'denied') {
            switch (outcome.reason) {
                case 'not-entitled':
                case 'engine-limit':
                    return { kind: 'problem', status: 403, code: outcome.reason };
                case 'link-code-limit':
                    return { kind: 'problem', status: 409, code: 'link-code-limit' };
                case 'rate-limited':
                    return { kind: 'problem', status: 429, code: 'rate-limited' };
            }
        }
        await deps.teams.attachLinkCode(session.actor.orgId, outcome.linkCodeId, team.id);
        request.waitUntil(
            deps.usage.record([
                {
                    event: 'engine.created',
                    orgId: session.actor.orgId,
                    userId: session.actor.userId,
                    engineId: null,
                    props: { forTeam: true },
                },
            ]),
        );
        // A team admin can pair an existing project. A paid cloud launch still requires organization permission.
        const allowVps =
            deps.authorizer.can(session.actor, 'engine.link', { kind: 'org', orgId: session.actor.orgId }).kind ===
            'allowed';
        return {
            kind: 'ok',
            body: await resolveLinkCodeView(deps, outcome, request.signal, { allowVps }),
        };
    });

    bind(router, mount, apiRoutes.createAccessTicket, async ({ input, request, session }) => {
        const outcome = await issueAccessTicket(
            memberAccessDeps(deps),
            { ...session.actor, email: session.user.email },
            teamIdSchema.parse(input.params.teamId),
            EngineId.parse(input.params.engineId),
        );
        switch (outcome.kind) {
            case 'issued':
                request.waitUntil(
                    deps.usage.record([
                        {
                            event: 'access.requested',
                            orgId: session.actor.orgId,
                            userId: session.actor.userId,
                            engineId: outcome.engineId,
                            props: {},
                        },
                    ]),
                );
                return {
                    kind: 'ok',
                    body: {
                        url: `https://${outcome.hostname}${JOIN_PATH}#${outcome.ticket}`,
                        expiresAt: outcome.expiresAt,
                    },
                };
            case 'direct':
                return { kind: 'ok', body: { url: `https://${outcome.hostname}/`, expiresAt: null } };
            case 'not-found':
                return NOT_FOUND;
            case 'unavailable':
                return { kind: 'problem', status: 503, code: 'unavailable' };
        }
    });

    bind(router, mount, apiRoutes.addTeamMember, async ({ input, request, session }) => {
        const teamId = teamIdSchema.parse(input.params.teamId);
        const userId = userIdSchema.parse(input.body.userId);
        const outcome = await addTeamMember(deps, session.actor, teamId, userId);
        switch (outcome) {
            case 'added': {
                // Named after the team's first project; a team without one gives them nothing to open yet, and adding
                // oneself tells nobody anything.
                const [engineId = null] = (await deps.teams.find(session.actor.orgId, teamId))?.engineIds ?? [];
                if (engineId !== null && userId !== session.user.id) {
                    request.waitUntil(
                        notifyQuietly(
                            deps,
                            'people-change',
                            { orgId: session.actor.orgId, engineId },
                            { kind: 'added', userId },
                        ),
                    );
                }
                return NO_CONTENT;
            }
            case 'already':
                return NO_CONTENT;
            case 'not-member':
                return { kind: 'problem', status: 409, code: 'not-member' };
            case 'not-found':
                return NOT_FOUND;
        }
    });

    bind(router, mount, apiRoutes.removeTeamMember, async ({ input, session }) => {
        const outcome = await removeTeamMember(
            deps,
            session.actor,
            teamIdSchema.parse(input.params.teamId),
            userIdSchema.parse(input.params.userId),
        );
        switch (outcome) {
            case 'removed':
                return NO_CONTENT;
            case 'forbidden':
                return { kind: 'problem', status: 403, code: 'forbidden' };
            case 'not-found':
                return NOT_FOUND;
        }
    });

    bind(router, mount, apiRoutes.leaveTeam, async ({ input, session }) => {
        const outcome = await removeTeamMember(
            deps,
            session.actor,
            teamIdSchema.parse(input.params.teamId),
            session.actor.userId,
        );
        return outcome === 'removed' ? NO_CONTENT : NOT_FOUND;
    });

    bind(router, mount, apiRoutes.setTeamMemberRole, async ({ input, session }) => {
        const outcome = await setTeamRole(
            deps,
            session.actor,
            teamIdSchema.parse(input.params.teamId),
            userIdSchema.parse(input.params.userId),
            input.body.role,
        );
        switch (outcome) {
            case 'changed':
            case 'unchanged':
                return NO_CONTENT;
            case 'forbidden':
                return { kind: 'problem', status: 403, code: 'forbidden' };
            case 'not-found':
                return NOT_FOUND;
        }
    });

    bind(router, mount, apiRoutes.listTeamPeople, async ({ input, session }) => {
        const teamId = teamIdSchema.parse(input.params.teamId);
        if ((await deps.teams.find(session.actor.orgId, teamId)) === null) {
            return NOT_FOUND;
        }
        const people = await deps.teams.listOrgMembers(session.actor.orgId);
        return {
            kind: 'ok',
            body: {
                people: people
                    .filter((person) => !person.teamIds.includes(teamId))
                    .map(({ userId, email }) => ({ userId, email })),
            },
        };
    });

    bind(router, mount, apiRoutes.getTeamUsage, async ({ input, request, session }) => {
        const teamId = teamIdSchema.parse(input.params.teamId);
        const { orgId } = session.actor;
        const team = await deps.teams.find(orgId, teamId);
        if (team === null) {
            return NOT_FOUND;
        }
        const from = utcDay(deps.clock.nowMs() - (USAGE_HISTORY_DAYS - 1) * DAY_MS);
        const [overview, days] = await Promise.all([
            readUsageOverview({ entitlements: deps.entitlements, store: deps.metering }, orgId, request.signal),
            deps.metering.listMeterDays(orgId, from),
        ]);
        const projects = new Set(team.engineIds);
        return {
            kind: 'ok',
            body: {
                meters: overview.meters.map(({ meter, reading }) => ({
                    meter,
                    team: teamCount(reading.teams, teamId),
                    org: reading.org,
                    projects: reading.projects.filter((project) => projects.has(project.engineId)),
                })),
                history: days
                    .filter((day) => day.scope === 'team' && day.scopeId === teamId)
                    .map(({ day, meter, value, unreported, peak }) => ({ day, meter, value, unreported, peak })),
            },
        };
    });

    bind(router, mount, apiRoutes.teamLinkEligibility, async ({ input, request, session }) => {
        if ((await deps.teams.find(session.actor.orgId, teamIdSchema.parse(input.params.teamId))) === null) {
            return NOT_FOUND;
        }
        return { kind: 'ok', body: await linkEligibility(deps, session.actor.orgId, request.signal) };
    });

    bind(router, mount, apiRoutes.getTeamLinkCode, async ({ input, session }) => {
        const linkCodeId = linkCodeIdSchema.parse(input.params.linkCodeId);
        const ofTeam = await deps.teams.isTeamLinkCode(
            session.actor.orgId,
            teamIdSchema.parse(input.params.teamId),
            linkCodeId,
        );
        return ofTeam ? linkCodeStatus(deps, session.actor.orgId, linkCodeId) : NOT_FOUND;
    });

    bind(router, mount, apiRoutes.cancelTeamLinkCode, async ({ input, session }) => {
        const linkCodeId = linkCodeIdSchema.parse(input.params.linkCodeId);
        const ofTeam = await deps.teams.isTeamLinkCode(
            session.actor.orgId,
            teamIdSchema.parse(input.params.teamId),
            linkCodeId,
        );
        return ofTeam ? cancelLinkCode(deps, session.actor.orgId, linkCodeId) : NOT_FOUND;
    });

    bind(router, mount, apiRoutes.listOrgMembers, async ({ session }) => {
        const [members, invites] = await Promise.all([
            deps.teams.listOrgMembers(session.actor.orgId),
            deps.teams.listPendingInvites(session.actor.orgId, deps.clock.nowMs()),
        ]);
        return {
            kind: 'ok',
            body: {
                members: members.map((member) => ({ ...member, teamIds: [...member.teamIds] })),
                invites: invites.map(inviteView),
            },
        };
    });

    bind(router, mount, apiRoutes.changeOrgRole, async ({ input, request, session }) => {
        const userId = userIdSchema.parse(input.params.userId);
        const outcome = await changeOrgRole(deps, session.actor, userId, input.body.role);
        switch (outcome) {
            case 'changed':
                if (userId !== session.user.id) {
                    request.waitUntil(
                        notifyQuietly(
                            deps,
                            'people-change',
                            { orgId: session.actor.orgId, engineId: null },
                            { kind: 'role', userId },
                        ),
                    );
                }
                return NO_CONTENT;
            case 'unchanged':
                return NO_CONTENT;
            case 'last-owner':
                return LAST_OWNER;
            case 'not-found':
                return NOT_FOUND;
        }
    });

    bind(router, mount, apiRoutes.removeOrgMember, async ({ input, session }) => {
        const outcome = await removeFromOrg(deps, session.actor, userIdSchema.parse(input.params.userId));
        switch (outcome) {
            case 'removed':
                return NO_CONTENT;
            case 'last-owner':
                return LAST_OWNER;
            case 'forbidden':
                return { kind: 'problem', status: 403, code: 'forbidden' };
            case 'not-found':
                return NOT_FOUND;
        }
    });

    // The session moves to another organization of the user's, since it can no longer act in this one.
    bind(router, mount, apiRoutes.leaveOrg, async ({ session }) => {
        const outcome = await leaveOrg(deps, session.actor);
        if (outcome === 'last-owner') {
            return LAST_OWNER;
        }
        const [next] = await deps.store.accounts.listMemberships(session.actor.userId);
        if (next !== undefined) {
            await deps.store.sessions.setActiveOrg(session.record.idHash, next.orgId);
        }
        return NO_CONTENT;
    });

    bind(router, mount, apiRoutes.createInvites, async ({ input, request, session }) => {
        const emails: EmailAddress[] = [];
        for (const raw of input.body.emails) {
            const email = emailAddressSchema.safeParse(raw);
            if (!email.success) {
                return { kind: 'problem', status: 400, code: 'invalid-email' };
            }
            emails.push(email.data);
        }
        // Counts every address, also those already in the organization: enforcement may refuse a little early, never late.
        const license = await deps.licenseGate.check(
            'member.invite',
            session.actor.orgId,
            request.signal,
            emails.length,
        );
        if (license.outcome === 'deny') {
            return { kind: 'problem', status: 403, code: 'license-limit' };
        }
        const outcome = await createInvites(
            inviteDeps,
            inviter(session),
            {
                emails,
                role: input.body.role,
                teamIds: input.body.teamIds.map((teamId) => teamIdSchema.parse(teamId)),
                locale: requestLocale(request),
            },
            request.signal,
        );
        switch (outcome.kind) {
            case 'ok':
                request.waitUntil(sendInBackground(deps, outcome.deliver));
                request.waitUntil(
                    deps.usage.record(
                        outcome.results
                            .filter((result) => result.outcome === 'invited')
                            .map(() => ({
                                event: 'invite.sent' as const,
                                orgId: session.actor.orgId,
                                userId: session.actor.userId,
                                engineId: null,
                                props: { role: input.body.role, teams: input.body.teamIds.length },
                            })),
                    ),
                );
                return { kind: 'ok', body: { results: [...outcome.results] } };
            case 'forbidden':
                return { kind: 'problem', status: 403, code: 'forbidden' };
            case 'team-not-found':
                return { kind: 'problem', status: 404, code: 'team-not-found' };
            case 'people-limit':
                return { kind: 'problem', status: 403, code: 'people-limit' };
        }
    });

    bind(router, mount, apiRoutes.resendInvite, async ({ input, request, session }) => {
        const outcome = await resendInvite(
            inviteDeps,
            inviter(session),
            inviteIdSchema.parse(input.params.inviteId),
            requestLocale(request),
        );
        if (outcome.kind === 'not-found') {
            return NOT_FOUND;
        }
        request.waitUntil(sendInBackground(deps, outcome.deliver));
        return NO_CONTENT;
    });

    bind(router, mount, apiRoutes.revokeInvite, async ({ input, session }) => {
        const outcome = await revokeInvite(inviteDeps, session.actor, inviteIdSchema.parse(input.params.inviteId));
        return outcome === 'revoked' ? NO_CONTENT : NOT_FOUND;
    });

    bind(router, mount, apiRoutes.previewInvite, async ({ input, request }) => {
        const token = inviteToken(input.body.token, request);
        const found = token === null ? null : await createInviteJoinFlow(deps).preview(token);
        if (token === null || found === null) {
            return { ...NOT_FOUND, setCookies: [clearInviteCookie()] };
        }
        const { invite, orgName, teamNames } = found.preview;
        const ttlMs = Math.min(INVITE_COOKIE_TTL_MS, invite.expiresAt - deps.clock.nowMs());
        return {
            kind: 'ok',
            body: {
                orgName,
                teamNames: [...teamNames],
                email: invite.email,
                expiresAt: invite.expiresAt,
                hasAccount: found.hasAccount,
            },
            setCookies: [inviteCookie(token, ttlMs)],
        };
    });

    bind(router, mount, apiRoutes.acceptInvite, async ({ input, request, session }) => {
        const token = inviteToken(input.body.token, request);
        const outcome =
            token === null
                ? ({ kind: 'invalid' } as const)
                : await acceptInvite(inviteDeps, { userId: session.user.id, email: session.user.email }, token);
        switch (outcome.kind) {
            case 'accepted':
                request.waitUntil(deps.usage.record([inviteAccepted(outcome.orgId, session)]));
                request.waitUntil(notifyJoined(deps, outcome.orgId));
                return {
                    kind: 'ok',
                    body: { orgId: outcome.orgId, teamIds: [...outcome.teamIds] },
                    setCookies: [clearInviteCookie()],
                };
            case 'invalid':
                return { kind: 'problem', status: 404, code: 'invite-invalid', setCookies: [clearInviteCookie()] };
            case 'email-mismatch':
                return { kind: 'problem', status: 403, code: 'email-mismatch' };
        }
    });

    bind(router, mount, apiRoutes.listInviteOffers, async ({ session }) => {
        const offers = await listInviteOffers(deps, session.user);
        return {
            kind: 'ok',
            body: {
                offers: offers.map(({ invite, orgName, teamNames, inviterEmail }) => ({
                    inviteId: invite.id,
                    orgName,
                    inviterEmail,
                    teamNames: [...teamNames],
                    expiresAt: invite.expiresAt,
                })),
            },
        };
    });

    bind(router, mount, apiRoutes.acceptInviteOffer, async ({ input, request, session }) => {
        const outcome = await acceptOfferedInvite(deps, session.user, inviteIdSchema.parse(input.params.inviteId));
        if (outcome.kind !== 'accepted') {
            return { kind: 'problem', status: 404, code: 'invite-invalid' };
        }
        request.waitUntil(deps.usage.record([inviteAccepted(outcome.orgId, session)]));
        request.waitUntil(notifyJoined(deps, outcome.orgId));
        return { kind: 'ok', body: { orgId: outcome.orgId, teamIds: [...outcome.teamIds] } };
    });
}

function teamCount(teams: readonly (MeterCount & { readonly teamId: TeamId })[], teamId: TeamId): MeterCount {
    const found = teams.find((team) => team.teamId === teamId);
    return found === undefined ? { value: 0, unreported: 0 } : { value: found.value, unreported: found.unreported };
}

/** Someone accepted an invitation: the organization's managers hear that someone joined, never who. */
export function notifyJoined(deps: Pick<DashboardDeps, 'notifications' | 'logger'>, orgId: OrgId): Promise<void> {
    return notifyQuietly(deps, 'people-change', { orgId, engineId: null }, { kind: 'joined' });
}

function inviteAccepted(orgId: OrgId, session: ActiveSession): UsageEvent {
    return {
        event: 'invite.accepted',
        orgId,
        userId: session.user.id,
        engineId: null,
        props: { as: 'existing-account' },
    };
}

function inviter(session: ActiveSession): Inviter {
    return { ...session.actor, email: session.user.email, orgName: session.membership.org.name };
}

const SEND_TIMEOUT_MS = 30_000;

async function sendInBackground(
    deps: Pick<DashboardDeps, 'logger'>,
    deliver: (signal: AbortSignal) => Promise<void>,
): Promise<void> {
    try {
        await deliver(AbortSignal.timeout(SEND_TIMEOUT_MS));
    } catch (error) {
        deps.logger.error('invites.email-failed', { error: error instanceof Error ? error.name : 'unknown' });
    }
}
