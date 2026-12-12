import {
    summarizeMeterDays,
    type DirectoryOrganization,
    type OrganizationDirectoryStore,
} from '../domain/admin/organization-directory';
import type { MembershipRecord, OrganizationRecord, UserRecord } from '../domain/auth/records';
import type { OrgId } from '../domain/ids';
import type { StoredMeterDay } from '../domain/metering/metering-store';
import { usageDaySchema } from '../domain/usage/usage-day';

export interface DirectorySources {
    readonly orgs: () => Iterable<OrganizationRecord>;
    readonly users: () => Iterable<UserRecord>;
    readonly memberships: () => Iterable<MembershipRecord>;
    /** Days a project heartbeat and days a person used a session, per organization. */
    readonly activeDays: () => Iterable<{ readonly orgId: string; readonly day: string }>;
    readonly meterDays: () => Iterable<StoredMeterDay>;
}

/** The D1 store's rules over whatever state the test keeps; `organization-directory-store-contract.ts` holds both. */
export function createMemoryOrganizationDirectoryStore(sources: DirectorySources): OrganizationDirectoryStore {
    function read(orgId: OrgId | null): DirectoryOrganization[] {
        const emails = new Map([...sources.users()].map((user) => [user.id, user.email]));
        const memberships = [...sources.memberships()];
        const lastActive = new Map<string, string>();
        for (const { orgId: id, day } of sources.activeDays()) {
            const seen = lastActive.get(id);
            if (seen === undefined || day > seen) lastActive.set(id, day);
        }
        return [...sources.orgs()]
            .filter((org) => orgId === null || org.id === orgId)
            .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))
            .map((org) => {
                const day = lastActive.get(org.id);
                const members = memberships.filter((membership) => membership.orgId === org.id);
                return {
                    orgId: org.id,
                    kind: org.kind,
                    name: org.name,
                    createdAt: org.createdAt,
                    ownerEmails: members
                        .filter((membership) => membership.role === 'owner')
                        .flatMap((membership) => emails.get(membership.userId) ?? [])
                        .sort(),
                    people: members.length,
                    lastActiveDay: day === undefined ? null : usageDaySchema.parse(day),
                };
            });
    }

    return {
        listOrganizations: () => Promise.resolve(read(null)),
        findOrganization: (orgId) => Promise.resolve(read(orgId)[0] ?? null),
        listMeterSummaries: (from) =>
            Promise.resolve(summarizeMeterDays([...sources.meterDays()].filter((row) => row.day >= from))),
    };
}
