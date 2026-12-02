import type { EngineId } from '@ptbk/protocol';

import type { InviteId, LinkCodeId, OrgId, TeamId, UserId } from '../domain/ids';
import { isRemovedReason } from '../domain/registration/engine-store';
import type { TeamRole } from '../domain/roles';
import type {
    InvitePreview,
    InviteRecord,
    MemberAccess,
    RefusedRemovalRecord,
    TeamAudit,
    TeamRecord,
    TeamStore,
    TicketOutcome,
    TicketRecord,
} from '../domain/teams/team-store';
import type { TeamName } from '../shared/team-name';
import type { MemoryAuthState } from './memory-auth-store';
import type { MemoryRegistrationState } from './memory-registration-store';

interface StoredTeam {
    readonly id: TeamId;
    readonly orgId: OrgId;
    name: TeamName;
    readonly createdAt: number;
    deletedAt: number | null;
}

interface StoredInvite extends InviteRecord {
    acceptedAt: number | null;
    revokedAt: number | null;
}

export interface StoredRevocation {
    readonly id: string;
    readonly engineId: EngineId;
    readonly userId: UserId;
    readonly createdAt: number;
    ackedAt?: number;
    outcome?: string;
}

interface StoredTicket extends TicketRecord {
    outcome: TicketOutcome | null;
    noticedAt: number | null;
}

interface StoredMember {
    readonly teamId: TeamId;
    readonly userId: UserId;
    readonly createdAt: number;
    role: TeamRole;
}

export interface MemoryTeamState {
    readonly teams: Map<TeamId, StoredTeam>;
    readonly members: StoredMember[];
    readonly tickets: StoredTicket[];
    readonly invites: StoredInvite[];
    readonly revocations: StoredRevocation[];
    /** `engines.team_id`. */
    readonly engineTeams: Map<EngineId, TeamId>;
    /** `engine_access`, keyed by {@link accessKey}; no entry is `none`. */
    readonly access: Map<string, Exclude<MemberAccess, 'none'>>;
    /** `link_codes.team_id`. */
    readonly linkCodeTeams: Map<LinkCodeId, TeamId>;
}

/** The key of a person's `engine_access` entry for one engine. */
export function accessKey(engineId: EngineId, userId: UserId): string {
    return `${engineId} ${userId}`;
}

/**
 * {@link TeamStore} in memory over the auth and registration stores' state, as the D1 tables share one database; the
 * contract suite holds it to the D1 adapter's behaviour.
 */
export function createMemoryTeamStore(deps: {
    readonly auth: MemoryAuthState;
    readonly registration: MemoryRegistrationState;
}): TeamStore & { readonly state: MemoryTeamState } {
    const state: MemoryTeamState = {
        teams: new Map(),
        members: [],
        tickets: [],
        invites: [],
        revocations: [],
        engineTeams: new Map(),
        access: new Map(),
        linkCodeTeams: new Map(),
    };
    let nextRevocation = 0;

    const liveTeam = (orgId: OrgId, teamId: TeamId) => {
        const team = state.teams.get(teamId);
        return team?.orgId === orgId && team.deletedAt === null ? team : null;
    };
    // The team's projects: bound engines not removed, oldest first, as `engines` orders them in D1.
    const projectsOf = (teamId: TeamId): EngineId[] =>
        [...state.engineTeams]
            .filter(([, bound]) => bound === teamId)
            .flatMap(([engineId]) => {
                const engine = deps.registration.engines.get(engineId);
                return engine === undefined || isRemovedReason(engine.statusReason) ? [] : [engine];
            })
            .sort((a, b) => a.createdAt - b.createdAt || (a.engineId < b.engineId ? -1 : 1))
            .map((engine) => engine.engineId);
    const forgetAccess = (engineIds: Iterable<EngineId>, userId: UserId) => {
        for (const engineId of engineIds) {
            state.access.delete(accessKey(engineId, userId));
        }
    };
    const toTeam = (team: StoredTeam): TeamRecord => ({
        id: team.id,
        orgId: team.orgId,
        name: team.name,
        createdAt: team.createdAt,
        engineIds: projectsOf(team.id),
        memberCount: state.members.filter((member) => member.teamId === team.id).length,
    });
    const membership = (orgId: OrgId, userId: UserId) =>
        deps.auth.memberships.find((candidate) => candidate.orgId === orgId && candidate.userId === userId) ?? null;
    const inTeam = (teamId: TeamId, userId: UserId) =>
        state.members.some((member) => member.teamId === teamId && member.userId === userId);
    const ordered = (teams: readonly StoredTeam[]) =>
        [...teams].sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
    const liveTeams = (orgId: OrgId) =>
        ordered([...state.teams.values()].filter((team) => team.orgId === orgId && team.deletedAt === null));
    const audit = (orgId: OrgId, entry: TeamAudit, action: string, targetType: string, targetId: string) => {
        deps.registration.orgAudit.push({
            ...entry,
            orgId,
            action,
            targetType,
            targetId,
            createdAt: entry.at,
            actorKind: 'user',
        });
    };
    const revoke = (teamId: TeamId, userId: UserId, at: number) => {
        if (!inTeam(teamId, userId)) {
            return;
        }
        for (const engineId of projectsOf(teamId)) {
            nextRevocation += 1;
            state.revocations.push({
                id: `revocation-${String(nextRevocation).padStart(8, '0')}`,
                engineId,
                userId,
                createdAt: at,
            });
        }
    };
    const removeFromTeam = (teamId: TeamId, userId: UserId, at: number) => {
        revoke(teamId, userId, at);
        forgetAccess(
            [...state.engineTeams].filter(([, bound]) => bound === teamId).map(([engineId]) => engineId),
            userId,
        );
        const index = state.members.findIndex((member) => member.teamId === teamId && member.userId === userId);
        if (index >= 0) {
            state.members.splice(index, 1);
        }
    };
    const isPending = (invite: StoredInvite, now: number) =>
        invite.acceptedAt === null && invite.revokedAt === null && now < invite.expiresAt;
    const lastOwner = (orgId: OrgId, userId: UserId) =>
        membership(orgId, userId)?.role === 'owner' &&
        deps.auth.memberships.filter((candidate) => candidate.orgId === orgId && candidate.role === 'owner').length ===
            1;
    const strip = (invite: StoredInvite): InviteRecord => ({
        id: invite.id,
        tokenHash: invite.tokenHash,
        orgId: invite.orgId,
        email: invite.email,
        role: invite.role,
        teamIds: invite.teamIds,
        invitedByUserId: invite.invitedByUserId,
        createdAt: invite.createdAt,
        expiresAt: invite.expiresAt,
    });
    const preview = (invite: StoredInvite): InvitePreview => ({
        invite: strip(invite),
        orgName: deps.auth.orgs.get(invite.orgId)?.name ?? null,
        teamNames: liveTeams(invite.orgId)
            .filter((team) => invite.teamIds.includes(team.id))
            .map((team) => team.name),
    });

    const accept = (
        tokenHash: string,
        userId: UserId,
        entry: Omit<TeamAudit, 'actorUserId'>,
    ): { readonly kind: 'accepted'; readonly orgId: OrgId } | { readonly kind: 'invalid' } => {
        const invite = state.invites.find((candidate) => candidate.tokenHash === tokenHash);
        if (invite === undefined || !isPending(invite, entry.at)) {
            return { kind: 'invalid' };
        }
        invite.acceptedAt = entry.at;
        if (membership(invite.orgId, userId) === null) {
            deps.auth.memberships.push({ orgId: invite.orgId, userId, role: invite.role, createdAt: entry.at });
        }
        for (const teamId of invite.teamIds) {
            if (liveTeam(invite.orgId, teamId) !== null && !inTeam(teamId, userId)) {
                state.members.push({ teamId, userId, createdAt: entry.at, role: 'member' });
            }
        }
        audit(invite.orgId, { ...entry, actorUserId: userId }, 'invite.accept', 'invite', invite.id);
        return { kind: 'accepted', orgId: invite.orgId };
    };
    const store: TeamStore = {
        create(team, creator, entry) {
            state.teams.set(team.id, { ...team, deletedAt: null });
            state.members.push({ teamId: team.id, userId: creator, createdAt: team.createdAt, role: 'member' });
            audit(team.orgId, entry, 'team.create', 'team', team.id);
            return Promise.resolve();
        },
        list: (orgId) => Promise.resolve(liveTeams(orgId).map(toTeam)),
        listForUser: (orgId, userId) =>
            Promise.resolve(
                liveTeams(orgId)
                    .filter((team) => inTeam(team.id, userId))
                    .map(toTeam),
            ),
        find(orgId, teamId) {
            const team = liveTeam(orgId, teamId);
            return Promise.resolve(team === null ? null : toTeam(team));
        },
        isMember: (orgId, teamId, userId) =>
            Promise.resolve(liveTeam(orgId, teamId) !== null && inTeam(teamId, userId)),
        memberRole(orgId, teamId, userId) {
            const member = state.members.find((m) => m.teamId === teamId && m.userId === userId);
            return Promise.resolve(liveTeam(orgId, teamId) === null || member === undefined ? null : member.role);
        },
        setMemberRole(orgId, teamId, userId, role, entry) {
            const member = state.members.find((m) => m.teamId === teamId && m.userId === userId);
            if (liveTeam(orgId, teamId) === null || member === undefined) {
                return Promise.resolve('not-found');
            }
            if (member.role === role) {
                return Promise.resolve('unchanged');
            }
            member.role = role;
            audit(orgId, entry, 'team.member.role', 'user', userId);
            return Promise.resolve('changed');
        },
        rename(orgId, teamId, name, entry) {
            const team = liveTeam(orgId, teamId);
            if (team === null) {
                return Promise.resolve('not-found');
            }
            team.name = name;
            audit(orgId, entry, 'team.rename', 'team', teamId);
            return Promise.resolve('renamed');
        },
        delete(orgId, teamId, entry) {
            const team = liveTeam(orgId, teamId);
            if (team === null) {
                return Promise.resolve('not-found');
            }
            if (projectsOf(teamId).length > 0) {
                return Promise.resolve('has-projects');
            }
            for (const member of state.members.filter((candidate) => candidate.teamId === teamId)) {
                removeFromTeam(teamId, member.userId, entry.at);
            }
            team.deletedAt = entry.at;
            audit(orgId, entry, 'team.delete', 'team', teamId);
            return Promise.resolve('deleted');
        },
        listMembers(orgId, teamId) {
            if (liveTeam(orgId, teamId) === null) {
                return Promise.resolve([]);
            }
            const projects = projectsOf(teamId);
            const people = state.members.flatMap((member) => {
                const user = deps.auth.users.get(member.userId);
                const role = membership(orgId, member.userId)?.role;
                return member.teamId !== teamId || user === undefined || role === undefined
                    ? []
                    : [
                          {
                              userId: member.userId,
                              email: user.email,
                              role,
                              joinedAt: member.createdAt,
                              teamRole: member.role,
                              access: projects.map((engineId) => ({
                                  engineId,
                                  access: state.access.get(accessKey(engineId, member.userId)) ?? ('none' as const),
                              })),
                          },
                      ];
            });
            return Promise.resolve(people.sort((a, b) => (a.email < b.email ? -1 : 1)));
        },
        addMember(orgId, teamId, userId, entry) {
            if (liveTeam(orgId, teamId) === null) {
                return Promise.resolve('not-found');
            }
            if (membership(orgId, userId) === null) {
                return Promise.resolve('not-member');
            }
            if (inTeam(teamId, userId)) {
                return Promise.resolve('already');
            }
            state.members.push({ teamId, userId, createdAt: entry.at, role: 'member' });
            audit(orgId, entry, 'team.member.add', 'user', userId);
            return Promise.resolve('added');
        },
        removeMember(orgId, teamId, userId, entry) {
            if (liveTeam(orgId, teamId) === null || !inTeam(teamId, userId)) {
                return Promise.resolve('not-found');
            }
            removeFromTeam(teamId, userId, entry.at);
            audit(orgId, entry, 'team.member.remove', 'user', userId);
            return Promise.resolve('removed');
        },
        listRefused(orgId, teamId) {
            const projects = new Set(liveTeam(orgId, teamId) === null ? [] : projectsOf(teamId));
            const ofTeam = state.revocations.filter((revocation) => projects.has(revocation.engineId));
            const people = ofTeam.flatMap((revocation): RefusedRemovalRecord[] => {
                const user = deps.auth.users.get(revocation.userId);
                const outcome = revocation.outcome;
                if (
                    (outcome !== 'refused-disabled' && outcome !== 'refused-owner') ||
                    user === undefined ||
                    inTeam(teamId, revocation.userId) ||
                    ofTeam.some(
                        (other) =>
                            other.engineId === revocation.engineId &&
                            other.userId === revocation.userId &&
                            (other.createdAt > revocation.createdAt || other.ackedAt === undefined),
                    ) ||
                    state.tickets.some(
                        (ticket) =>
                            ticket.engineId === revocation.engineId &&
                            ticket.userId === revocation.userId &&
                            ticket.outcome === 'removed',
                    )
                ) {
                    return [];
                }
                return [
                    {
                        userId: revocation.userId,
                        email: user.email,
                        role: membership(orgId, revocation.userId)?.role ?? 'member',
                        joinedAt: revocation.createdAt,
                        outcome,
                    },
                ];
            });
            return Promise.resolve(people.sort((a, b) => (a.email < b.email ? -1 : 1)));
        },
        listRemoving(orgId, teamId) {
            const projects = new Set(liveTeam(orgId, teamId) === null ? [] : projectsOf(teamId));
            const seen = new Set<UserId>();
            const people = state.revocations.flatMap((revocation) => {
                const user = deps.auth.users.get(revocation.userId);
                if (
                    !projects.has(revocation.engineId) ||
                    revocation.ackedAt !== undefined ||
                    inTeam(teamId, revocation.userId) ||
                    seen.has(revocation.userId) ||
                    user === undefined
                ) {
                    return [];
                }
                seen.add(revocation.userId);
                return [
                    {
                        userId: revocation.userId,
                        email: user.email,
                        role: membership(orgId, revocation.userId)?.role ?? 'member',
                        joinedAt: revocation.createdAt,
                    },
                ];
            });
            return Promise.resolve(people.sort((a, b) => (a.email < b.email ? -1 : 1)));
        },
        recordTicket(ticket) {
            state.tickets.push({ ...ticket, outcome: null, noticedAt: null });
            const key = accessKey(ticket.engineId, ticket.userId);
            if (!state.access.has(key)) {
                state.access.set(key, 'waiting');
            }
            return Promise.resolve();
        },
        applyTicketAck(engineId, ticketId, outcome) {
            const ticket = state.tickets.find(
                (candidate) => candidate.id === ticketId && candidate.engineId === engineId,
            );
            const team = ticket === undefined ? undefined : state.teams.get(ticket.teamId);
            const user = ticket === undefined ? undefined : deps.auth.users.get(ticket.userId);
            if (
                ticket === undefined ||
                team === undefined ||
                user === undefined ||
                !(ticket.outcome === null || (ticket.outcome === 'approved' && outcome === 'removed'))
            ) {
                return Promise.resolve(null);
            }
            const noticed = ticket.outcome === null && ticket.noticedAt !== null;
            ticket.outcome = outcome;
            const key = accessKey(engineId, ticket.userId);
            const bound = state.engineTeams.get(engineId);
            if (outcome === 'approved') {
                if (bound !== undefined && inTeam(bound, ticket.userId)) {
                    state.access.set(key, 'approved');
                }
            } else if (outcome === 'removed' || state.access.get(key) === 'waiting') {
                state.access.delete(key);
            }
            return Promise.resolve({
                orgId: team.orgId,
                teamId: team.id,
                teamName: team.name,
                userId: ticket.userId,
                noticed,
                email: user.email,
                locale: user.locale,
            });
        },
        ticketsAwaitingNotice(engineId, since) {
            const notices = state.tickets
                .filter(
                    (ticket) =>
                        ticket.engineId === engineId &&
                        ticket.outcome === null &&
                        ticket.noticedAt === null &&
                        ticket.issuedAt > since,
                )
                .sort((a, b) => a.issuedAt - b.issuedAt)
                .flatMap((ticket) => {
                    const team = state.teams.get(ticket.teamId);
                    return team === undefined ? [] : [{ ticketId: ticket.id, orgId: team.orgId }];
                });
            return Promise.resolve(notices);
        },
        markNoticed(ticketIds, at) {
            for (const ticket of state.tickets.filter((candidate) => ticketIds.includes(candidate.id))) {
                ticket.noticedAt = at;
            }
            return Promise.resolve();
        },
        pendingRevocations(engineId, limit) {
            return Promise.resolve(
                state.revocations
                    .filter((revocation) => revocation.engineId === engineId && revocation.ackedAt === undefined)
                    .slice(0, limit)
                    .map(({ id, userId, createdAt }) => ({ id, userId, createdAt })),
            );
        },
        closeRevocation(engineId, revocationId, outcome, at) {
            const revocation = state.revocations.find(
                (candidate) =>
                    candidate.id === revocationId && candidate.engineId === engineId && candidate.ackedAt === undefined,
            );
            if (revocation !== undefined) {
                revocation.ackedAt = at;
                revocation.outcome = outcome;
            }
            return Promise.resolve();
        },
        engineIdsForUser(orgId, userId) {
            const teamIds = new Set(
                liveTeams(orgId)
                    .filter((team) => inTeam(team.id, userId))
                    .map((team) => team.id),
            );
            return Promise.resolve(
                new Set([...state.engineTeams].filter(([, bound]) => teamIds.has(bound)).map(([engineId]) => engineId)),
            );
        },
        attachLinkCode(orgId, linkCodeId, teamId) {
            const code = [...deps.registration.linkCodes.values()].find((candidate) => candidate.id === linkCodeId);
            if (code?.orgId !== orgId || code.usedAt !== null || liveTeam(orgId, teamId) === null) {
                return Promise.resolve('not-found');
            }
            state.linkCodeTeams.set(linkCodeId, teamId);
            return Promise.resolve('attached');
        },
        isTeamLinkCode(orgId, teamId, linkCodeId) {
            const code = [...deps.registration.linkCodes.values()].find((candidate) => candidate.id === linkCodeId);
            return Promise.resolve(
                code?.orgId === orgId &&
                    state.linkCodeTeams.get(linkCodeId) === teamId &&
                    liveTeam(orgId, teamId) !== null,
            );
        },
        bindNewEngine(engineId, fallback) {
            const engine = deps.registration.engines.get(engineId);
            if (engine === undefined || state.engineTeams.has(engineId)) {
                return Promise.resolve();
            }
            const code = [...deps.registration.linkCodes.values()]
                .filter((candidate) => candidate.engineId === engineId)
                .sort((a, b) => (b.usedAt ?? 0) - (a.usedAt ?? 0))[0];
            const named = code === undefined ? undefined : state.linkCodeTeams.get(code.id);
            if (code !== undefined) {
                state.access.set(accessKey(engineId, code.createdByUserId), 'approved');
            }
            if (named !== undefined && liveTeam(engine.orgId, named) !== null) {
                state.engineTeams.set(engineId, named);
                return Promise.resolve();
            }
            state.teams.set(fallback.teamId, {
                id: fallback.teamId,
                orgId: engine.orgId,
                name: fallback.name,
                createdAt: fallback.at,
                deletedAt: null,
            });
            state.engineTeams.set(engineId, fallback.teamId);
            if (code !== undefined && membership(engine.orgId, code.createdByUserId) !== null) {
                state.members.push({
                    teamId: fallback.teamId,
                    userId: code.createdByUserId,
                    createdAt: fallback.at,
                    role: 'member',
                });
            }
            return Promise.resolve();
        },
        listOrgMembers(orgId) {
            const people = deps.auth.memberships.flatMap((candidate) => {
                const user = deps.auth.users.get(candidate.userId);
                return candidate.orgId !== orgId || user === undefined
                    ? []
                    : [
                          {
                              userId: candidate.userId,
                              email: user.email,
                              role: candidate.role,
                              joinedAt: candidate.createdAt,
                              teamIds: liveTeams(orgId)
                                  .filter((team) => inTeam(team.id, candidate.userId))
                                  .map((team) => team.id),
                          },
                      ];
            });
            return Promise.resolve(people.sort((a, b) => (a.email < b.email ? -1 : 1)));
        },
        changeRole(orgId, userId, role, entry) {
            const current = membership(orgId, userId);
            if (current === null) {
                return Promise.resolve('not-found');
            }
            if (current.role === role) {
                return Promise.resolve('unchanged');
            }
            if (lastOwner(orgId, userId)) {
                return Promise.resolve('last-owner');
            }
            const index = deps.auth.memberships.indexOf(current);
            deps.auth.memberships[index] = { ...current, role };
            audit(orgId, entry, 'org.member.role', 'user', userId);
            return Promise.resolve('changed');
        },
        removeFromOrg(orgId, userId, entry) {
            const current = membership(orgId, userId);
            if (current === null) {
                return Promise.resolve('not-found');
            }
            if (lastOwner(orgId, userId)) {
                return Promise.resolve('last-owner');
            }
            forgetAccess(
                [...deps.registration.engines.values()]
                    .filter((engine) => engine.orgId === orgId)
                    .map((engine) => engine.engineId),
                userId,
            );
            for (const team of [...state.teams.values()].filter((candidate) => candidate.orgId === orgId)) {
                if (team.deletedAt === null) {
                    revoke(team.id, userId, entry.at);
                }
                const index = state.members.findIndex(
                    (member) => member.teamId === team.id && member.userId === userId,
                );
                if (index >= 0) {
                    state.members.splice(index, 1);
                }
            }
            deps.auth.memberships.splice(deps.auth.memberships.indexOf(current), 1);
            audit(orgId, entry, 'org.member.remove', 'user', userId);
            return Promise.resolve('removed');
        },
        insertInvite(invite, entry) {
            if (state.invites.some((candidate) => candidate.tokenHash === invite.tokenHash)) {
                return Promise.reject(new Error('UNIQUE constraint failed: invites.token_hash'));
            }
            state.invites.push({ ...invite, acceptedAt: null, revokedAt: null });
            audit(invite.orgId, entry, 'invite.create', 'invite', invite.id);
            return Promise.resolve();
        },
        listPendingInvites(orgId, now) {
            return Promise.resolve(
                state.invites
                    .filter((invite) => invite.orgId === orgId && isPending(invite, now))
                    .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : 1))
                    .map(strip),
            );
        },
        listInvitesForEmail(email, now) {
            return Promise.resolve(
                state.invites
                    .filter((invite) => invite.email === email && isPending(invite, now))
                    .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : 1))
                    .map((invite) => ({
                        ...preview(invite),
                        inviterEmail: deps.auth.users.get(invite.invitedByUserId)?.email ?? null,
                    })),
            );
        },
        previewInvite(tokenHash, now) {
            const invite = state.invites.find((candidate) => candidate.tokenHash === tokenHash);
            return Promise.resolve(invite === undefined || !isPending(invite, now) ? null : preview(invite));
        },
        renewInvite(orgId, inviteId, renewal, entry) {
            const index = state.invites.findIndex(
                (candidate) =>
                    candidate.id === inviteId && candidate.orgId === orgId && isPending(candidate, renewal.now),
            );
            const invite = state.invites[index];
            if (invite === undefined) {
                return Promise.resolve(null);
            }
            const renewed = { ...invite, tokenHash: renewal.tokenHash, expiresAt: renewal.expiresAt };
            state.invites[index] = renewed;
            audit(orgId, entry, 'invite.resend', 'invite', inviteId);
            return Promise.resolve(strip(renewed));
        },
        revokeInvite(orgId, inviteId: InviteId, entry) {
            const invite = state.invites.find(
                (candidate) => candidate.id === inviteId && candidate.orgId === orgId && isPending(candidate, entry.at),
            );
            if (invite === undefined) {
                return Promise.resolve('not-found');
            }
            invite.revokedAt = entry.at;
            audit(orgId, entry, 'invite.revoke', 'invite', inviteId);
            return Promise.resolve('revoked');
        },
        acceptInvite: (tokenHash, userId, entry) => Promise.resolve(accept(tokenHash, userId, entry)),
        acceptInviteAsNewUser(tokenHash, account, entry) {
            const invite = state.invites.find((candidate) => candidate.tokenHash === tokenHash);
            if (invite === undefined || !isPending(invite, entry.at) || invite.orgId !== account.session.activeOrgId) {
                return Promise.resolve({ kind: 'invalid' });
            }
            const user = { ...account.user, email: invite.email };
            const taken = [...deps.auth.users.values()].some(
                (other) =>
                    other.id === user.id ||
                    other.email === user.email ||
                    (other.webauthnUserId.length === user.webauthnUserId.length &&
                        other.webauthnUserId.every((byte, index) => byte === user.webauthnUserId[index])),
            );
            if (
                taken ||
                deps.auth.passkeys.has(account.passkey.credentialId) ||
                deps.auth.sessions.has(account.session.idHash)
            ) {
                return Promise.resolve({ kind: 'conflict' });
            }
            deps.auth.users.set(user.id, user);
            deps.auth.passkeys.set(account.passkey.credentialId, account.passkey);
            deps.auth.sessions.set(account.session.idHash, account.session);
            return Promise.resolve(accept(tokenHash, user.id, entry));
        },
    };
    return { ...store, state };
}
