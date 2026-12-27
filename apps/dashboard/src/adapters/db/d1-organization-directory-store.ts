import { and, asc, count, eq, gte, inArray, max, ne, sql, sum, type SQL } from 'drizzle-orm';

import type { DirectoryOrganization, OrganizationDirectoryStore } from '../../domain/admin/organization-directory';
import { orgIdSchema, type OrgId } from '../../domain/ids';
import { usageDaySchema } from '../../domain/usage/usage-day';
import type { Database } from './client';
import { LEGACY_AGENT_HISTORY_KEY, readMeterId } from './meter-history-key';
import { memberships, organizations, usageDailyEngines, usageDailyMeters, usageDailyPeople, users } from './schema';

/** D1 through Drizzle's core query builder: unscoped reads for platform admins only (D-44). */
export function createD1OrganizationDirectoryStore(db: Database): OrganizationDirectoryStore {
    async function read(orgId: OrgId | null): Promise<DirectoryOrganization[]> {
        const only = (column: Parameters<typeof eq>[0]): SQL | undefined =>
            orgId === null ? undefined : eq(column, orgId);
        const [orgRows, ownerRows, peopleRows, engineDays, peopleDays] = await db.batch([
            db
                .select({
                    id: organizations.id,
                    kind: organizations.kind,
                    name: organizations.name,
                    createdAt: organizations.createdAt,
                })
                .from(organizations)
                .where(only(organizations.id))
                .orderBy(asc(organizations.createdAt), asc(organizations.id)),
            db
                .select({ orgId: memberships.orgId, email: users.email })
                .from(memberships)
                .innerJoin(users, eq(users.id, memberships.userId))
                .where(and(eq(memberships.role, 'owner'), only(memberships.orgId)))
                .orderBy(asc(users.email)),
            db
                .select({ orgId: memberships.orgId, people: count() })
                .from(memberships)
                .where(only(memberships.orgId))
                .groupBy(memberships.orgId),
            db
                .select({ orgId: usageDailyEngines.orgId, day: max(usageDailyEngines.day) })
                .from(usageDailyEngines)
                .where(only(usageDailyEngines.orgId))
                .groupBy(usageDailyEngines.orgId),
            db
                .select({ orgId: usageDailyPeople.orgId, day: max(usageDailyPeople.day) })
                .from(usageDailyPeople)
                .where(only(usageDailyPeople.orgId))
                .groupBy(usageDailyPeople.orgId),
        ]);
        const owners = new Map<string, string[]>();
        for (const row of ownerRows) {
            owners.set(row.orgId, [...(owners.get(row.orgId) ?? []), row.email]);
        }
        const people = new Map(peopleRows.map((row) => [row.orgId, row.people]));
        const lastActive = new Map<string, string>();
        for (const row of [...engineDays, ...peopleDays]) {
            const seen = lastActive.get(row.orgId);
            if (row.day !== null && (seen === undefined || row.day > seen)) {
                lastActive.set(row.orgId, row.day);
            }
        }
        return orgRows.map((row) => {
            const day = lastActive.get(row.id);
            return {
                orgId: orgIdSchema.parse(row.id),
                kind: row.kind,
                name: row.name,
                createdAt: row.createdAt,
                ownerEmails: owners.get(row.id) ?? [],
                people: people.get(row.id) ?? 0,
                lastActiveDay: day === undefined ? null : usageDaySchema.parse(day),
            };
        });
    }

    return {
        listOrganizations: () => read(null),

        async findOrganization(orgId) {
            const [organization] = await read(orgId);
            return organization ?? null;
        },

        async listMeterSummaries(from) {
            const rows = await db
                .select({
                    orgId: usageDailyMeters.orgId,
                    day: usageDailyMeters.day,
                    meter: usageDailyMeters.meter,
                    scope: usageDailyMeters.scope,
                    value: max(usageDailyMeters.value),
                    unreported: sum(usageDailyMeters.unreported).mapWith(Number),
                    peak: max(usageDailyMeters.peak),
                })
                .from(usageDailyMeters)
                .where(
                    and(
                        gte(usageDailyMeters.day, from),
                        inArray(usageDailyMeters.scope, ['org', 'project']),
                        ne(usageDailyMeters.meter, LEGACY_AGENT_HISTORY_KEY),
                    ),
                )
                .groupBy(usageDailyMeters.orgId, usageDailyMeters.day, usageDailyMeters.meter, usageDailyMeters.scope)
                .orderBy(asc(usageDailyMeters.orgId), asc(usageDailyMeters.day), sql`${usageDailyMeters.meter}`)
                .all();
            return rows.map((row) => ({
                orgId: orgIdSchema.parse(row.orgId),
                day: usageDaySchema.parse(row.day),
                meter: readMeterId(row.meter),
                scope: row.scope === 'org' ? ('org' as const) : ('project' as const),
                value: row.value ?? 0,
                unreported: row.unreported,
                peak: row.peak ?? 0,
            }));
        },
    };
}
