import type { EngineId } from '@ptbk/protocol';

import type { TeamName } from '../../shared/team-name';
import type { Actor } from '../authz/authorizer';
import { newOrgAuditEntryId, newTeamId, type TeamId, type UserId } from '../ids';
import type { Clock } from '../ports/clock';
import type { Logger } from '../ports/logger';
import type { Random } from '../ports/random';
import type { TeamRole } from '../roles';
import type { TeamAudit, TeamPersonRecord, TeamRecord, TeamStore } from './team-store';

export interface TeamDeps {
    readonly teams: TeamStore;
    readonly clock: Clock;
    readonly random: Random;
    readonly logger: Logger;
}

export type TeamActor = Pick<Actor, 'orgId' | 'userId' | 'orgRole'>;

/** Owners and admins see every team of the organization (ADR 0018); members only the ones they are in. */
export function seesAllTeams(actor: Pick<Actor, 'orgRole'>): boolean {
    return actor.orgRole === 'owner' || actor.orgRole === 'admin';
}

export function teamAudit(deps: Pick<TeamDeps, 'clock' | 'random'>, actor: Pick<Actor, 'userId'>): TeamAudit {
    return { id: newOrgAuditEntryId(deps.random), actorUserId: actor.userId, at: deps.clock.nowMs() };
}

export function listTeams(deps: Pick<TeamDeps, 'teams'>, actor: TeamActor): Promise<readonly TeamRecord[]> {
    return seesAllTeams(actor) ? deps.teams.list(actor.orgId) : deps.teams.listForUser(actor.orgId, actor.userId);
}

/** A team the actor may see; null for one they may not, exactly as for one that does not exist. */
export async function findVisibleTeam(
    deps: Pick<TeamDeps, 'teams'>,
    actor: TeamActor,
    teamId: TeamId,
): Promise<TeamRecord | null> {
    const team = await deps.teams.find(actor.orgId, teamId);
    if (team === null || seesAllTeams(actor) || (await deps.teams.isMember(actor.orgId, teamId, actor.userId))) {
        return team;
    }
    return null;
}

/** The projects a member may see, their teams' ones; null means every engine of the organization. */
export async function visibleEngineIds(
    deps: Pick<TeamDeps, 'teams'>,
    actor: TeamActor,
): Promise<ReadonlySet<EngineId> | null> {
    return seesAllTeams(actor) ? null : deps.teams.engineIdsForUser(actor.orgId, actor.userId);
}

export async function createTeam(deps: TeamDeps, actor: TeamActor, name: TeamName): Promise<TeamRecord> {
    const audit = teamAudit(deps, actor);
    const id = newTeamId(deps.random);
    await deps.teams.create({ id, orgId: actor.orgId, name, createdAt: audit.at }, actor.userId, audit);
    deps.logger.info('teams.created', { teamId: id });
    return { id, orgId: actor.orgId, name, createdAt: audit.at, engineIds: [], memberCount: 1 };
}

export function renameTeam(deps: TeamDeps, actor: TeamActor, teamId: TeamId, name: TeamName) {
    return deps.teams.rename(actor.orgId, teamId, name, teamAudit(deps, actor));
}

/** Only an empty team goes (ADR 0026): its projects are removed first, each on its own, so nothing is revoked here. */
export async function deleteTeam(
    deps: TeamDeps,
    actor: TeamActor,
    teamId: TeamId,
): Promise<'deleted' | 'not-found' | 'has-projects'> {
    const outcome = await deps.teams.delete(actor.orgId, teamId, teamAudit(deps, actor));
    if (outcome === 'deleted') {
        deps.logger.info('teams.deleted', { teamId });
    }
    return outcome;
}

export async function listTeamMembers(
    deps: Pick<TeamDeps, 'teams'>,
    actor: TeamActor,
    teamId: TeamId,
): Promise<readonly TeamPersonRecord[] | null> {
    const team = await findVisibleTeam(deps, actor, teamId);
    return team === null ? null : deps.teams.listMembers(actor.orgId, teamId);
}

export function addTeamMember(deps: TeamDeps, actor: TeamActor, teamId: TeamId, userId: UserId) {
    return deps.teams.addMember(actor.orgId, teamId, userId, teamAudit(deps, actor));
}

/** Only an owner may act on an owner: an admin can neither demote nor remove one, from a team or the organization. */
export async function mayActOn(
    deps: { readonly teams: Pick<TeamStore, 'listOrgMembers'> },
    actor: TeamActor,
    userId: UserId,
): Promise<boolean> {
    if (actor.orgRole === 'owner' || userId === actor.userId) {
        return true;
    }
    const target = (await deps.teams.listOrgMembers(actor.orgId)).find((member) => member.userId === userId);
    return target?.role !== 'owner';
}

/**
 * Org managers act on anyone but an owner (only an owner does); a team admin, who reached this through their own team,
 * only on org members (ADR 0026): taking someone out queues revocations on every project of the team, so a team admin
 * must not be able to lock an org manager out.
 */
async function mayRemoveFromTeam(
    deps: { readonly teams: Pick<TeamStore, 'listOrgMembers'> },
    actor: TeamActor,
    userId: UserId,
): Promise<boolean> {
    if (seesAllTeams(actor) || userId === actor.userId) {
        return mayActOn(deps, actor, userId);
    }
    const target = (await deps.teams.listOrgMembers(actor.orgId)).find((member) => member.userId === userId);
    return target === undefined || target.role === 'member';
}

/**
 * Also the way out of a team for the actor themselves (`team.leave`). Leaving the team queues a revocation on each of
 * its projects, so an admin taking an owner out would be the removal `removeFromOrg` refuses, one team at a time.
 */
export async function removeTeamMember(
    deps: TeamDeps,
    actor: TeamActor,
    teamId: TeamId,
    userId: UserId,
): Promise<'removed' | 'not-found' | 'forbidden'> {
    if (!(await mayRemoveFromTeam(deps, actor, userId))) {
        return 'forbidden';
    }
    return deps.teams.removeMember(actor.orgId, teamId, userId, teamAudit(deps, actor));
}

/** Appoints or demotes a team admin (`team.roles.manage`); as everywhere, only an owner acts on an owner. */
export async function setTeamRole(
    deps: TeamDeps,
    actor: TeamActor,
    teamId: TeamId,
    userId: UserId,
    role: TeamRole,
): Promise<'changed' | 'unchanged' | 'not-found' | 'forbidden'> {
    if (!(await mayActOn(deps, actor, userId))) {
        return 'forbidden';
    }
    return deps.teams.setMemberRole(actor.orgId, teamId, userId, role, teamAudit(deps, actor));
}
