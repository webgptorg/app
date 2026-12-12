import { cryptoRandom } from '../adapters/crypto-random';
import type { MembershipRecord, OrganizationRecord, UserRecord } from '../domain/auth/records';
import { newOrgId, newUserId } from '../domain/ids';
import { createMemoryMeteringStore } from './memory-metering-store';
import { createMemoryOrganizationDirectoryStore } from './memory-organization-directory-store';
import { describeOrganizationDirectoryStoreContract } from './organization-directory-store-contract';

describeOrganizationDirectoryStoreContract('memory', () => {
    const orgs: OrganizationRecord[] = [];
    const users: UserRecord[] = [];
    const memberships: MembershipRecord[] = [];
    const activeDays: { orgId: string; day: string }[] = [];
    const metering = createMemoryMeteringStore({
        engines: () => [],
        teams: () => [],
        teamMembers: () => [],
        memberships: () => [],
        engineDays: () => [],
    });
    return {
        store: createMemoryOrganizationDirectoryStore({
            orgs: () => orgs,
            users: () => users,
            memberships: () => memberships,
            activeDays: () => activeDays,
            meterDays: () => metering.days.values(),
        }),
        metering,
        addOrg({ name, createdAt }) {
            const id = newOrgId(cryptoRandom);
            orgs.push({ id, kind: 'team', name, createdAt });
            return Promise.resolve(id);
        },
        addMember(orgId, email, role) {
            const userId = newUserId(cryptoRandom);
            users.push({ id: userId, email } as UserRecord);
            memberships.push({ orgId, userId, role, createdAt: 0 });
            return Promise.resolve();
        },
        addActiveDay(orgId, _kind, day) {
            activeDays.push({ orgId, day });
            return Promise.resolve();
        },
    };
});
