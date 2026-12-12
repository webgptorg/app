import { EngineId } from '@ptbk/protocol';
import { and, asc, count, desc, eq, gt, inArray, is, isNull, SQL, sql } from 'drizzle-orm';
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core';
import { z } from 'zod';

import {
    inviteIdSchema,
    orgIdSchema,
    teamIdSchema,
    userIdSchema,
    type OrgId,
    type TeamId,
    type UserId,
} from '../../domain/ids';
import { REMOVED_REASONS } from '../../domain/registration/engine-store';
import { orgRoleSchema, teamRoleSchema } from '../../domain/roles';
import type {
    InvitePreview,
    InviteRecord,
    MemberAccess,
    OrgMemberRecord,
    PersonRecord,
    TeamAudit,
    TeamPersonRecord,
    TeamRecord,
    RefusedRemovalRecord,
    TeamStore,
    TicketNotice,
} from '../../domain/teams/team-store';
import { REFUSED_REMOVAL_OUTCOMES } from '../../domain/teams/team-store';
import { localeSchema } from '../../domain/locale';
import { teamNameSchema } from '../../shared/team-name';
import type { Database } from './client';
import { isUniqueViolation } from './d1-auth-store';
import {
    accessTickets,
    engineAccess,
    engines,
    invites,
    linkCodes,
    memberRevocations,
    memberships,
    orgAuditLog,
    organizations,
    passkeys,
    sessions,
    teamMembers,
    teams,
    users,
} from './schema';

const teamIdsSchema = z.array(teamIdSchema);

// A row ID the engine will ack a revocation by; random, like every other ID, but made in SQL so one statement can queue
// a revocation per affected engine.
const RANDOM_ID = sql`lower(hex(randomblob(16)))`;

const dialect = new SQLiteSyncDialect();

/**
 * One D1 transaction over drizzle queries and raw statements alike: drizzle's own `batch` cannot carry raw SQL, and
 * queuing revocations needs INSERT … SELECT forms its builder does not have.
 */
function transaction(
    db: Database,
    queries: readonly (SQL | { toSQL(): { readonly sql: string; readonly params: unknown[] } })[],
): Promise<readonly D1Result[]> {
    return db.$client.batch(
        queries.map((query) => {
            const { sql: text, params } = is(query, SQL) ? dialect.sqlToQuery(query) : query.toSQL();
            return db.$client.prepare(text).bind(...params);
        }),
    );
}

const live = (orgId: OrgId) => and(eq(teams.orgId, orgId), isNull(teams.deletedAt));

// A project of its team: bound and not removed (ADR 0028). A platform suspension may be lifted, so it still counts.
const project = sql`coalesce(${engines.statusReason}, '') NOT IN (${REMOVED_REASONS[0]}, ${REMOVED_REASONS[1]})`;

const memberAccessSchema = z.enum(['waiting', 'approved']);

function audit(orgId: OrgId, entry: TeamAudit, action: string, targetType: string, targetId: string) {
    return {
        id: entry.id,
        orgId,
        actorUserId: entry.actorUserId,
        action,
        targetType,
        targetId,
        createdAt: entry.at,
    };
}

function toInvite(row: typeof invites.$inferSelect): InviteRecord {
    return {
        id: inviteIdSchema.parse(row.id),
        tokenHash: row.tokenHash,
        orgId: orgIdSchema.parse(row.orgId),
        email: row.email,
        role: orgRoleSchema.parse(row.role),
        teamIds: teamIdsSchema.parse(JSON.parse(row.teamIds)),
        invitedByUserId: userIdSchema.parse(row.invitedByUserId),
        createdAt: row.createdAt,
        expiresAt: row.expiresAt,
    };
}

const pending = (now: number) => and(isNull(invites.acceptedAt), isNull(invites.revokedAt), gt(invites.expiresAt, now));

/**
 * Spends a pending invitation (optionally only one of `orgId`) and makes `userId` a member of its organization and of
 * its teams that still exist. Every statement after the update selects the row it spent, so a spent, revoked or expired
 * invitation changes nothing.
 */
function acceptStatements(
    tokenHash: string,
    userId: UserId,
    entry: Omit<TeamAudit, 'actorUserId'>,
    orgId: OrgId | null,
): (SQL | { toSQL(): { readonly sql: string; readonly params: unknown[] } })[] {
    const spent = and(eq(invites.tokenHash, tokenHash), eq(invites.acceptedAt, entry.at));
    return [
        spendInvite(tokenHash, entry.at, orgId),
        sql`
            INSERT INTO ${memberships} (org_id, user_id, role, created_at)
            SELECT ${invites.orgId}, ${userId}, ${invites.role}, ${entry.at} FROM ${invites} WHERE ${spent}
            ON CONFLICT DO NOTHING`,
        sql`
            INSERT INTO ${teamMembers} (team_id, user_id, created_at)
            SELECT ${teams.id}, ${userId}, ${entry.at}
            FROM ${invites}, json_each(${invites.teamIds}) AS invited
            INNER JOIN ${teams} ON ${teams.id} = invited.value
            WHERE ${spent} AND ${teams.orgId} = ${invites.orgId} AND ${teams.deletedAt} IS NULL
            ON CONFLICT DO NOTHING`,
        sql`
            INSERT INTO ${orgAuditLog} (id, org_id, actor_user_id, action, target_type, target_id, created_at)
            SELECT ${entry.id}, ${invites.orgId}, ${userId}, 'invite.accept', 'invite', ${invites.id}, ${entry.at}
            FROM ${invites} WHERE ${spent}`,
    ];
}

function spendInvite(tokenHash: string, at: number, orgId: OrgId | null): SQL {
    const scope = orgId === null ? sql`` : sql` AND ${invites.orgId} = ${orgId}`;
    return sql`
        UPDATE ${invites} SET accepted_at = ${at}
        WHERE ${invites.tokenHash} = ${tokenHash} AND ${pending(at)}${scope}
        RETURNING org_id`;
}

function acceptedOrg(
    result: D1Result | undefined,
): { readonly kind: 'accepted'; readonly orgId: OrgId } | { readonly kind: 'invalid' } {
    const [row] = result?.results ?? [];
    return row === undefined
        ? { kind: 'invalid' }
        : { kind: 'accepted', orgId: orgIdSchema.parse((row as { readonly org_id: unknown }).org_id) };
}

interface TeamRow {
    readonly id: string;
    readonly orgId: string;
    readonly name: string;
    readonly createdAt: number;
    readonly memberCount: number | null;
}

/** Teams, their people and invitations in D1 (ADR 0018); see {@link TeamStore} for the rules each method keeps. */
export function createD1TeamStore(db: Database): TeamStore {
    const memberCount = db
        .select({ teamId: teamMembers.teamId, n: count().as('n') })
        .from(teamMembers)
        .groupBy(teamMembers.teamId)
        .as('member_count');
    const teamColumns = {
        id: teams.id,
        orgId: teams.orgId,
        name: teams.name,
        createdAt: teams.createdAt,
        memberCount: memberCount.n,
    };
    const selectTeams = () =>
        db.select(teamColumns).from(teams).leftJoin(memberCount, eq(memberCount.teamId, teams.id));

    async function projectsOf(teamIds: readonly string[]): Promise<ReadonlyMap<string, readonly EngineId[]>> {
        const rows =
            teamIds.length === 0
                ? []
                : await db
                      .select({ teamId: engines.teamId, engineId: engines.engineId })
                      .from(engines)
                      .where(and(inArray(engines.teamId, [...teamIds]), project))
                      .orderBy(asc(engines.createdAt), asc(engines.engineId))
                      .all();
        const byTeam = new Map<string, EngineId[]>();
        for (const row of rows) {
            if (row.teamId !== null) {
                byTeam.set(row.teamId, [...(byTeam.get(row.teamId) ?? []), EngineId.parse(row.engineId)]);
            }
        }
        return byTeam;
    }

    async function toTeams(rows: readonly TeamRow[]): Promise<TeamRecord[]> {
        const projects = await projectsOf(rows.map((row) => row.id));
        return rows.map((row) => ({
            id: teamIdSchema.parse(row.id),
            orgId: orgIdSchema.parse(row.orgId),
            name: teamNameSchema.parse(row.name),
            createdAt: row.createdAt,
            engineIds: projects.get(row.id) ?? [],
            memberCount: row.memberCount ?? 0,
        }));
    }

    async function find(orgId: OrgId, teamId: TeamId) {
        const row = await selectTeams()
            .where(and(eq(teams.id, teamId), live(orgId)))
            .get();
        return row === undefined ? null : ((await toTeams([row]))[0] ?? null);
    }

    async function withTeamNames(invite: InviteRecord, orgName: string | null): Promise<InvitePreview> {
        const names =
            invite.teamIds.length === 0
                ? []
                : await db
                      .select({ name: teams.name })
                      .from(teams)
                      .where(and(inArray(teams.id, [...invite.teamIds]), live(invite.orgId)))
                      .orderBy(asc(teams.createdAt), asc(teams.id))
                      .all();
        return { invite, orgName, teamNames: names.map((team) => teamNameSchema.parse(team.name)) };
    }

    async function isOrgMember(orgId: OrgId, userId: UserId) {
        const row = await db
            .select({ role: memberships.role })
            .from(memberships)
            .where(and(eq(memberships.orgId, orgId), eq(memberships.userId, userId)))
            .get();
        return row === undefined ? null : orgRoleSchema.parse(row.role);
    }

    async function memberRole(orgId: OrgId, teamId: TeamId, userId: UserId) {
        const row = await db
            .select({ role: teamMembers.role })
            .from(teamMembers)
            .innerJoin(teams, eq(teams.id, teamMembers.teamId))
            .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId), live(orgId)))
            .get();
        return row === undefined ? null : teamRoleSchema.parse(row.role);
    }

    async function isMember(orgId: OrgId, teamId: TeamId, userId: UserId) {
        return (await memberRole(orgId, teamId, userId)) !== null;
    }

    // Queues a revocation on every project of every live team of `orgId` that `userId` is in; the caller narrows it
    // further. A removed engine never acks, so it gets none.
    const queueRevocations = (orgId: OrgId, userId: UserId, at: number) => sql`
        INSERT INTO ${memberRevocations} (id, engine_id, user_id, created_at, acked_at, outcome)
        SELECT ${RANDOM_ID}, ${engines.engineId}, ${userId}, ${at}, NULL, NULL
        FROM ${teamMembers}
        INNER JOIN ${teams} ON ${teams.id} = ${teamMembers.teamId}
        INNER JOIN ${engines} ON ${engines.teamId} = ${teams.id}
        WHERE ${teamMembers.userId} = ${userId} AND ${teams.orgId} = ${orgId} AND ${teams.deletedAt} IS NULL
            AND ${project}`;

    // The organization keeps an owner: true unless `userId` is its only one.
    const notLastOwner = (orgId: OrgId, userId: UserId) => sql`NOT EXISTS (
        SELECT 1 FROM ${memberships} AS m
        WHERE m.org_id = ${orgId} AND m.user_id = ${userId} AND m.role = 'owner'
            AND (SELECT count(*) FROM ${memberships} AS o WHERE o.org_id = ${orgId} AND o.role = 'owner') = 1)`;

    return {
        async create(team, creator, entry) {
            await db.batch([
                db.insert(teams).values({ ...team, deletedAt: null }),
                db.insert(teamMembers).values({ teamId: team.id, userId: creator, createdAt: team.createdAt }),
                db.insert(orgAuditLog).values(audit(team.orgId, entry, 'team.create', 'team', team.id)),
            ]);
        },

        async list(orgId) {
            return toTeams(await selectTeams().where(live(orgId)).orderBy(asc(teams.createdAt), asc(teams.id)).all());
        },

        async listForUser(orgId, userId) {
            const rows = await selectTeams()
                .innerJoin(teamMembers, and(eq(teamMembers.teamId, teams.id), eq(teamMembers.userId, userId)))
                .where(live(orgId))
                .orderBy(asc(teams.createdAt), asc(teams.id))
                .all();
            return toTeams(rows);
        },

        find,
        isMember,
        memberRole,

        async setMemberRole(orgId, teamId, userId, role, entry) {
            const current = await memberRole(orgId, teamId, userId);
            if (current === null) {
                return 'not-found';
            }
            if (current === role) {
                return 'unchanged';
            }
            await db.batch([
                db
                    .update(teamMembers)
                    .set({ role })
                    .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId))),
                db.insert(orgAuditLog).values(audit(orgId, entry, 'team.member.role', 'user', userId)),
            ]);
            return 'changed';
        },

        async rename(orgId, teamId, name, entry) {
            if ((await find(orgId, teamId)) === null) {
                return 'not-found';
            }
            await db.batch([
                db.update(teams).set({ name }).where(eq(teams.id, teamId)),
                db.insert(orgAuditLog).values(audit(orgId, entry, 'team.rename', 'team', teamId)),
            ]);
            return 'renamed';
        },

        async delete(orgId, teamId, entry) {
            const team = await find(orgId, teamId);
            if (team === null) {
                return 'not-found';
            }
            if (team.engineIds.length > 0) {
                return 'has-projects';
            }
            // A project linked in the meantime keeps the team: every write checks again that it has none.
            const empty = sql`NOT EXISTS (SELECT 1 FROM ${engines} WHERE ${engines.teamId} = ${teamId} AND ${project})`;
            const [, marked] = await transaction(db, [
                sql`DELETE FROM ${teamMembers} WHERE ${teamMembers.teamId} = ${teamId} AND ${empty}`,
                sql`UPDATE ${teams} SET deleted_at = ${entry.at} WHERE ${teams.id} = ${teamId} AND ${empty}
                    RETURNING id`,
                sql`
                    INSERT INTO ${orgAuditLog} (id, org_id, actor_user_id, action, target_type, target_id, created_at)
                    SELECT ${entry.id}, ${orgId}, ${entry.actorUserId}, 'team.delete', 'team', ${teamId}, ${entry.at}
                    WHERE ${empty}`,
            ]);
            return marked?.results.length === 1 ? 'deleted' : 'has-projects';
        },

        async listMembers(orgId, teamId) {
            const projects = (await projectsOf([teamId])).get(teamId) ?? [];
            const granted =
                projects.length === 0
                    ? []
                    : await db
                          .select({
                              engineId: engineAccess.engineId,
                              userId: engineAccess.userId,
                              access: engineAccess.access,
                          })
                          .from(engineAccess)
                          .where(inArray(engineAccess.engineId, [...projects]))
                          .all();
            const accessOf = (engineId: EngineId, userId: string): MemberAccess => {
                const row = granted.find((candidate) => candidate.engineId === engineId && candidate.userId === userId);
                return row === undefined ? 'none' : memberAccessSchema.parse(row.access);
            };
            const rows = await db
                .select({
                    userId: teamMembers.userId,
                    email: users.email,
                    role: memberships.role,
                    joinedAt: teamMembers.createdAt,
                    teamRole: teamMembers.role,
                })
                .from(teamMembers)
                .innerJoin(teams, eq(teams.id, teamMembers.teamId))
                .innerJoin(users, eq(users.id, teamMembers.userId))
                .innerJoin(memberships, and(eq(memberships.userId, users.id), eq(memberships.orgId, teams.orgId)))
                .where(and(eq(teamMembers.teamId, teamId), live(orgId)))
                .orderBy(asc(users.email))
                .all();
            return rows.map((row): TeamPersonRecord => ({
                userId: userIdSchema.parse(row.userId),
                email: row.email,
                role: orgRoleSchema.parse(row.role),
                joinedAt: row.joinedAt,
                teamRole: teamRoleSchema.parse(row.teamRole),
                access: projects.map((engineId) => ({ engineId, access: accessOf(engineId, row.userId) })),
            }));
        },

        async listRefused(orgId, teamId) {
            const rows = await db
                .select({
                    userId: memberRevocations.userId,
                    email: users.email,
                    role: memberships.role,
                    joinedAt: memberRevocations.createdAt,
                    outcome: memberRevocations.outcome,
                })
                .from(memberRevocations)
                .innerJoin(engines, eq(engines.engineId, memberRevocations.engineId))
                .innerJoin(teams, eq(teams.id, engines.teamId))
                .innerJoin(users, eq(users.id, memberRevocations.userId))
                .leftJoin(memberships, and(eq(memberships.userId, users.id), eq(memberships.orgId, teams.orgId)))
                .where(
                    and(
                        eq(teams.id, teamId),
                        live(orgId),
                        project,
                        inArray(memberRevocations.outcome, [...REFUSED_REMOVAL_OUTCOMES]),
                        sql`NOT EXISTS (SELECT 1 FROM ${teamMembers} WHERE ${teamMembers.teamId} = ${teams.id}
                            AND ${teamMembers.userId} = ${memberRevocations.userId})`,
                        sql`NOT EXISTS (SELECT 1 FROM member_revocations AS later
                            WHERE later.engine_id = ${memberRevocations.engineId}
                            AND later.user_id = ${memberRevocations.userId}
                            AND (later.created_at > ${memberRevocations.createdAt} OR later.acked_at IS NULL))`,
                        sql`NOT EXISTS (SELECT 1 FROM ${accessTickets}
                            WHERE ${accessTickets.engineId} = ${memberRevocations.engineId}
                            AND ${accessTickets.userId} = ${memberRevocations.userId}
                            AND ${accessTickets.outcome} = 'removed')`,
                    ),
                )
                .orderBy(asc(users.email))
                .all();
            return rows.map((row): RefusedRemovalRecord => ({
                userId: userIdSchema.parse(row.userId),
                email: row.email,
                role: row.role === null ? 'member' : orgRoleSchema.parse(row.role),
                joinedAt: row.joinedAt,
                outcome: row.outcome === 'refused-owner' ? 'refused-owner' : 'refused-disabled',
            }));
        },

        async listRemoving(orgId, teamId) {
            const rows = await db
                .selectDistinct({
                    userId: memberRevocations.userId,
                    email: users.email,
                    role: memberships.role,
                    joinedAt: memberRevocations.createdAt,
                })
                .from(memberRevocations)
                .innerJoin(engines, eq(engines.engineId, memberRevocations.engineId))
                .innerJoin(teams, eq(teams.id, engines.teamId))
                .innerJoin(users, eq(users.id, memberRevocations.userId))
                .leftJoin(memberships, and(eq(memberships.userId, users.id), eq(memberships.orgId, teams.orgId)))
                .where(
                    and(
                        eq(teams.id, teamId),
                        live(orgId),
                        project,
                        isNull(memberRevocations.ackedAt),
                        sql`NOT EXISTS (SELECT 1 FROM ${teamMembers} WHERE ${teamMembers.teamId} = ${teamId}
                            AND ${teamMembers.userId} = ${memberRevocations.userId})`,
                    ),
                )
                .orderBy(asc(users.email))
                .all();
            return rows.map((row): PersonRecord => ({
                userId: userIdSchema.parse(row.userId),
                email: row.email,
                // Someone removed from the organization too keeps the role they had nowhere; they show as a member.
                role: row.role === null ? 'member' : orgRoleSchema.parse(row.role),
                joinedAt: row.joinedAt,
            }));
        },

        async recordTicket(ticket) {
            await db.batch([
                db.insert(accessTickets).values({ ...ticket, outcome: null, outcomeAt: null, noticedAt: null }),
                // Waiting or approved already: either stays.
                db
                    .insert(engineAccess)
                    .values({
                        engineId: ticket.engineId,
                        userId: ticket.userId,
                        access: 'waiting',
                        updatedAt: ticket.issuedAt,
                    })
                    .onConflictDoNothing(),
            ]);
        },

        async applyTicketAck(engineId, ticketId, outcome, at) {
            const row = await db
                .select({
                    teamId: accessTickets.teamId,
                    userId: accessTickets.userId,
                    current: accessTickets.outcome,
                    noticedAt: accessTickets.noticedAt,
                    orgId: teams.orgId,
                    teamName: teams.name,
                    email: users.email,
                    locale: users.locale,
                })
                .from(accessTickets)
                .innerJoin(teams, eq(teams.id, accessTickets.teamId))
                .innerJoin(users, eq(users.id, accessTickets.userId))
                .where(and(eq(accessTickets.id, ticketId), eq(accessTickets.engineId, engineId)))
                .get();
            // A later `removed` overrides an `approved`; nothing else changes an applied outcome.
            if (row === undefined || !(row.current === null || (row.current === 'approved' && outcome === 'removed'))) {
                return null;
            }
            const access = and(eq(engineAccess.engineId, engineId), eq(engineAccess.userId, row.userId));
            // Only this project's access changes; the person stays in the team (ADR 0026). Someone who left the team
            // meanwhile gets no access back from a late approval.
            const inTeam = sql`EXISTS (SELECT 1 FROM ${teamMembers} INNER JOIN ${engines}
                ON ${engines.teamId} = ${teamMembers.teamId}
                WHERE ${engines.engineId} = ${engineId} AND ${teamMembers.userId} = ${row.userId})`;
            await transaction(db, [
                db.update(accessTickets).set({ outcome, outcomeAt: at }).where(eq(accessTickets.id, ticketId)),
                outcome === 'approved'
                    ? sql`
                        INSERT INTO ${engineAccess} (engine_id, user_id, access, updated_at)
                        SELECT ${engineId}, ${row.userId}, 'approved', ${at} WHERE ${inTeam}
                        ON CONFLICT (engine_id, user_id) DO UPDATE SET access = 'approved', updated_at = ${at}`
                    : db
                          .delete(engineAccess)
                          .where(outcome === 'removed' ? access : and(access, eq(engineAccess.access, 'waiting'))),
            ]);
            return {
                orgId: orgIdSchema.parse(row.orgId),
                teamId: teamIdSchema.parse(row.teamId),
                teamName: teamNameSchema.parse(row.teamName),
                userId: userIdSchema.parse(row.userId),
                email: row.email,
                locale: localeSchema.parse(row.locale),
                noticed: row.current === null && row.noticedAt !== null,
            };
        },

        async ticketsAwaitingNotice(engineId, since) {
            const tickets = await db
                .select({ ticketId: accessTickets.id, orgId: teams.orgId })
                .from(accessTickets)
                .innerJoin(teams, eq(teams.id, accessTickets.teamId))
                .where(
                    and(
                        eq(accessTickets.engineId, engineId),
                        isNull(accessTickets.outcome),
                        isNull(accessTickets.noticedAt),
                        gt(accessTickets.issuedAt, since),
                    ),
                )
                .orderBy(asc(accessTickets.issuedAt))
                .all();
            return tickets.map((ticket): TicketNotice => ({
                ticketId: ticket.ticketId,
                orgId: orgIdSchema.parse(ticket.orgId),
            }));
        },

        async markNoticed(ticketIds, at) {
            if (ticketIds.length > 0) {
                await db
                    .update(accessTickets)
                    .set({ noticedAt: at })
                    .where(inArray(accessTickets.id, [...ticketIds]));
            }
        },

        async pendingRevocations(engineId, limit) {
            const rows = await db
                .select({
                    id: memberRevocations.id,
                    userId: memberRevocations.userId,
                    createdAt: memberRevocations.createdAt,
                })
                .from(memberRevocations)
                .where(and(eq(memberRevocations.engineId, engineId), isNull(memberRevocations.ackedAt)))
                .orderBy(asc(memberRevocations.createdAt), asc(memberRevocations.id))
                .limit(limit)
                .all();
            return rows.map((row) => ({ ...row, userId: userIdSchema.parse(row.userId) }));
        },

        async closeRevocation(engineId, revocationId, outcome, at) {
            await db
                .update(memberRevocations)
                .set({ ackedAt: at, outcome })
                .where(
                    and(
                        eq(memberRevocations.id, revocationId),
                        eq(memberRevocations.engineId, engineId),
                        isNull(memberRevocations.ackedAt),
                    ),
                );
        },

        async addMember(orgId, teamId, userId, entry) {
            if ((await find(orgId, teamId)) === null) {
                return 'not-found';
            }
            if ((await isOrgMember(orgId, userId)) === null) {
                return 'not-member';
            }
            if (await isMember(orgId, teamId, userId)) {
                return 'already';
            }
            await db.batch([
                db.insert(teamMembers).values({ teamId, userId, createdAt: entry.at }).onConflictDoNothing(),
                db.insert(orgAuditLog).values(audit(orgId, entry, 'team.member.add', 'user', userId)),
            ]);
            return 'added';
        },

        async removeMember(orgId, teamId, userId, entry) {
            if (!(await isMember(orgId, teamId, userId))) {
                return 'not-found';
            }
            await transaction(db, [
                sql`${queueRevocations(orgId, userId, entry.at)} AND ${teams.id} = ${teamId}`,
                sql`DELETE FROM ${engineAccess} WHERE ${engineAccess.userId} = ${userId}
                    AND ${engineAccess.engineId} IN (SELECT ${engines.engineId} FROM ${engines}
                        WHERE ${engines.teamId} = ${teamId})`,
                db.delete(teamMembers).where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId))),
                db.insert(orgAuditLog).values(audit(orgId, entry, 'team.member.remove', 'user', userId)),
            ]);
            return 'removed';
        },

        async engineIdsForUser(orgId, userId) {
            const rows = await db
                .select({ engineId: engines.engineId })
                .from(engines)
                .innerJoin(teams, eq(teams.id, engines.teamId))
                .innerJoin(teamMembers, and(eq(teamMembers.teamId, teams.id), eq(teamMembers.userId, userId)))
                .where(live(orgId))
                .all();
            return new Set(rows.map((row) => EngineId.parse(row.engineId)));
        },

        async attachLinkCode(orgId, linkCodeId, teamId) {
            if ((await find(orgId, teamId)) === null) {
                return 'not-found';
            }
            const rows = await db
                .update(linkCodes)
                .set({ teamId })
                .where(and(eq(linkCodes.id, linkCodeId), eq(linkCodes.orgId, orgId), isNull(linkCodes.usedAt)))
                .returning({ id: linkCodes.id });
            return rows.length === 1 ? 'attached' : 'not-found';
        },

        async isTeamLinkCode(orgId, teamId, linkCodeId) {
            const row = await db
                .select({ id: linkCodes.id })
                .from(linkCodes)
                .innerJoin(teams, eq(teams.id, linkCodes.teamId))
                .where(and(eq(linkCodes.id, linkCodeId), eq(linkCodes.orgId, orgId), eq(teams.id, teamId), live(orgId)))
                .get();
            return row !== undefined;
        },

        async bindNewEngine(engineId, fallback) {
            const engine = await db
                .select({ orgId: engines.orgId, teamId: engines.teamId })
                .from(engines)
                .where(eq(engines.engineId, engineId))
                .get();
            if (engine === undefined || engine.teamId !== null) {
                return;
            }
            const orgId = orgIdSchema.parse(engine.orgId);
            const code = await db
                .select({ teamId: linkCodes.teamId, createdBy: linkCodes.createdByUserId })
                .from(linkCodes)
                .where(eq(linkCodes.engineId, engineId))
                .orderBy(desc(linkCodes.usedAt))
                .get();
            const named = code?.teamId == null ? null : await find(orgId, teamIdSchema.parse(code.teamId));
            const creator = code === undefined ? null : userIdSchema.parse(code.createdBy);
            // Whoever linked it holds the setup secret and becomes its owner; no ticket could add them.
            const owner =
                creator === null
                    ? []
                    : [
                          db
                              .insert(engineAccess)
                              .values({ engineId, userId: creator, access: 'approved', updatedAt: fallback.at })
                              .onConflictDoUpdate({
                                  target: [engineAccess.engineId, engineAccess.userId],
                                  set: { access: 'approved' },
                              }),
                      ];
            if (named !== null) {
                await db.batch([
                    db.update(engines).set({ teamId: named.id }).where(eq(engines.engineId, engineId)),
                    ...owner,
                ]);
                return;
            }
            const stillMember = creator !== null && (await isOrgMember(orgId, creator)) !== null;
            await db.batch([
                db.insert(teams).values({
                    id: fallback.teamId,
                    orgId,
                    name: fallback.name,
                    createdAt: fallback.at,
                    deletedAt: null,
                }),
                db.update(engines).set({ teamId: fallback.teamId }).where(eq(engines.engineId, engineId)),
                ...(stillMember
                    ? [
                          db
                              .insert(teamMembers)
                              .values({ teamId: fallback.teamId, userId: creator, createdAt: fallback.at }),
                      ]
                    : []),
                ...owner,
            ]);
        },

        async listOrgMembers(orgId) {
            const [people, teamRows] = await Promise.all([
                db
                    .select({
                        userId: memberships.userId,
                        email: users.email,
                        role: memberships.role,
                        joinedAt: memberships.createdAt,
                    })
                    .from(memberships)
                    .innerJoin(users, eq(users.id, memberships.userId))
                    .where(eq(memberships.orgId, orgId))
                    .orderBy(asc(users.email))
                    .all(),
                db
                    .select({ userId: teamMembers.userId, teamId: teamMembers.teamId })
                    .from(teamMembers)
                    .innerJoin(teams, eq(teams.id, teamMembers.teamId))
                    .where(live(orgId))
                    .orderBy(asc(teams.createdAt), asc(teams.id))
                    .all(),
            ]);
            return people.map((row): OrgMemberRecord => ({
                userId: userIdSchema.parse(row.userId),
                email: row.email,
                role: orgRoleSchema.parse(row.role),
                joinedAt: row.joinedAt,
                teamIds: teamRows
                    .filter((team) => team.userId === row.userId)
                    .map((team) => teamIdSchema.parse(team.teamId)),
            }));
        },

        async changeRole(orgId, userId, role, entry) {
            const current = await isOrgMember(orgId, userId);
            if (current === null) {
                return 'not-found';
            }
            if (current === role) {
                return 'unchanged';
            }
            const [changed] = await db.batch([
                db
                    .update(memberships)
                    .set({ role })
                    .where(
                        and(eq(memberships.orgId, orgId), eq(memberships.userId, userId), notLastOwner(orgId, userId)),
                    )
                    .returning({ userId: memberships.userId }),
                db.insert(orgAuditLog).select((qb) =>
                    qb
                        .select({
                            id: sql`${entry.id}`.as('id'),
                            orgId: memberships.orgId,
                            actorUserId: sql`${entry.actorUserId}`.as('actor_user_id'),
                            action: sql`'org.member.role'`.as('action'),
                            targetType: sql`'user'`.as('target_type'),
                            targetId: memberships.userId,
                            createdAt: sql`${entry.at}`.as('created_at'),
                            actorKind: sql`'user'`.as('actor_kind'),
                        })
                        .from(memberships)
                        .where(
                            and(
                                eq(memberships.orgId, orgId),
                                eq(memberships.userId, userId),
                                eq(memberships.role, role),
                            ),
                        ),
                ),
            ]);
            return changed.length === 1 ? 'changed' : 'last-owner';
        },

        async removeFromOrg(orgId, userId, entry) {
            if ((await isOrgMember(orgId, userId)) === null) {
                return 'not-found';
            }
            const keep = notLastOwner(orgId, userId);
            const [, , , removed] = await transaction(db, [
                sql`${queueRevocations(orgId, userId, entry.at)} AND ${keep}`,
                sql`DELETE FROM ${engineAccess} WHERE ${engineAccess.userId} = ${userId}
                    AND ${engineAccess.engineId} IN (SELECT ${engines.engineId} FROM ${engines}
                        WHERE ${engines.orgId} = ${orgId})
                    AND ${keep}`,
                sql`
                    DELETE FROM ${teamMembers} WHERE ${teamMembers.userId} = ${userId}
                        AND ${teamMembers.teamId} IN (SELECT ${teams.id} FROM ${teams} WHERE ${teams.orgId} = ${orgId})
                        AND ${keep}`,
                db
                    .delete(memberships)
                    .where(and(eq(memberships.orgId, orgId), eq(memberships.userId, userId), keep))
                    .returning({ userId: memberships.userId }),
            ]);
            if (removed?.results.length !== 1) {
                return 'last-owner';
            }
            await db.insert(orgAuditLog).values(audit(orgId, entry, 'org.member.remove', 'user', userId));
            return 'removed';
        },

        async insertInvite(invite, entry) {
            await db.batch([
                db.insert(invites).values({
                    ...invite,
                    teamIds: JSON.stringify(invite.teamIds),
                    acceptedAt: null,
                    revokedAt: null,
                }),
                db.insert(orgAuditLog).values(audit(invite.orgId, entry, 'invite.create', 'invite', invite.id)),
            ]);
        },

        async listPendingInvites(orgId, now) {
            const rows = await db
                .select()
                .from(invites)
                .where(and(eq(invites.orgId, orgId), pending(now)))
                .orderBy(desc(invites.createdAt), asc(invites.id))
                .all();
            return rows.map(toInvite);
        },

        async listInvitesForEmail(email, now) {
            const rows = await db
                .select({ invite: invites, orgName: organizations.name, inviterEmail: users.email })
                .from(invites)
                .innerJoin(organizations, eq(organizations.id, invites.orgId))
                .leftJoin(users, eq(users.id, invites.invitedByUserId))
                .where(and(eq(invites.email, email), pending(now)))
                .orderBy(desc(invites.createdAt), asc(invites.id))
                .all();
            return Promise.all(
                rows.map(async (row) => ({
                    ...(await withTeamNames(toInvite(row.invite), row.orgName)),
                    inviterEmail: row.inviterEmail,
                })),
            );
        },

        async previewInvite(tokenHash, now) {
            const row = await db
                .select({ invite: invites, orgName: organizations.name })
                .from(invites)
                .innerJoin(organizations, eq(organizations.id, invites.orgId))
                .where(and(eq(invites.tokenHash, tokenHash), pending(now)))
                .get();
            return row === undefined ? null : withTeamNames(toInvite(row.invite), row.orgName);
        },

        async renewInvite(orgId, inviteId, renewal, entry) {
            const [rows] = await db.batch([
                db
                    .update(invites)
                    .set({ tokenHash: renewal.tokenHash, expiresAt: renewal.expiresAt })
                    .where(and(eq(invites.id, inviteId), eq(invites.orgId, orgId), pending(renewal.now)))
                    .returning(),
                db.insert(orgAuditLog).select((qb) =>
                    qb
                        .select({
                            id: sql`${entry.id}`.as('id'),
                            orgId: invites.orgId,
                            actorUserId: sql`${entry.actorUserId}`.as('actor_user_id'),
                            action: sql`'invite.resend'`.as('action'),
                            targetType: sql`'invite'`.as('target_type'),
                            targetId: invites.id,
                            createdAt: sql`${entry.at}`.as('created_at'),
                            actorKind: sql`'user'`.as('actor_kind'),
                        })
                        .from(invites)
                        .where(and(eq(invites.id, inviteId), eq(invites.tokenHash, renewal.tokenHash))),
                ),
            ]);
            const [row] = rows;
            return row === undefined ? null : toInvite(row);
        },

        async revokeInvite(orgId, inviteId, entry) {
            const rows = await db
                .update(invites)
                .set({ revokedAt: entry.at })
                .where(and(eq(invites.id, inviteId), eq(invites.orgId, orgId), pending(entry.at)))
                .returning({ id: invites.id });
            if (rows.length === 0) {
                return 'not-found';
            }
            await db.insert(orgAuditLog).values(audit(orgId, entry, 'invite.revoke', 'invite', inviteId));
            return 'revoked';
        },

        async acceptInvite(tokenHash, userId, entry) {
            const [accepted] = await transaction(db, acceptStatements(tokenHash, userId, entry, null));
            return acceptedOrg(accepted);
        },

        async acceptInviteAsNewUser(tokenHash, account, entry) {
            const { user, passkey, session } = account;
            const spent = and(eq(invites.tokenHash, tokenHash), eq(invites.acceptedAt, entry.at));
            const [update, ...rest] = acceptStatements(tokenHash, user.id, entry, session.activeOrgId);
            if (update === undefined) {
                throw new Error('accepting an invitation takes an update first');
            }
            try {
                // Every insert selects from the invitation it just spent, so an invitation that was not pending writes
                // nothing at all: no account without the membership it was made for.
                const [accepted] = await transaction(db, [
                    update,
                    sql`
                        INSERT INTO ${users} (id, email, email_verified_at, locale, platform_role, recovered_at, created_at, webauthn_user_id)
                        SELECT ${user.id}, ${invites.email}, ${user.emailVerifiedAt}, ${user.locale}, ${user.platformRole},
                            ${user.recoveredAt}, ${user.createdAt}, ${user.webauthnUserId}
                        FROM ${invites} WHERE ${spent}`,
                    sql`
                        INSERT INTO ${passkeys} (credential_id, user_id, public_key, counter, transports, backed_up, aaguid,
                            added_via, created_at, last_used_at, counter_regressed_at)
                        SELECT ${passkey.credentialId}, ${user.id}, ${passkey.publicKey}, ${passkey.counter},
                            ${JSON.stringify(passkey.transports)}, ${passkey.backedUp ? 1 : 0}, ${passkey.aaguid},
                            ${passkey.addedVia}, ${passkey.createdAt}, ${passkey.lastUsedAt}, ${passkey.counterRegressedAt}
                        FROM ${invites} WHERE ${spent}`,
                    sql`
                        INSERT INTO ${sessions} (id_hash, user_id, active_org_id, created_at, last_seen_at, expires_at,
                            stepped_up_at, revoked_at)
                        SELECT ${session.idHash}, ${user.id}, ${invites.orgId}, ${session.createdAt}, ${session.lastSeenAt},
                            ${session.expiresAt}, ${session.steppedUpAt}, ${session.revokedAt}
                        FROM ${invites} WHERE ${spent}`,
                    ...rest,
                ]);
                return acceptedOrg(accepted);
            } catch (error) {
                if (isUniqueViolation(error)) {
                    return { kind: 'conflict' };
                }
                throw error;
            }
        },
    };
}
