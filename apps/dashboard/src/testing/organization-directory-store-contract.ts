import { beforeEach, describe, expect, it } from 'vitest';

import type { OrganizationDirectoryStore } from '../domain/admin/organization-directory';
import type { OrgId } from '../domain/ids';
import type { MeterDayRow, MeteringStore } from '../domain/metering/metering-store';
import type { OrgRole } from '../domain/roles';
import { usageDaySchema } from '../domain/usage/usage-day';

const DAY = usageDaySchema.parse('2027-01-15');
const DAY_BEFORE = usageDaySchema.parse('2027-01-14');
const EARLIER = usageDaySchema.parse('2027-01-10');

export interface OrganizationDirectoryFixture {
    readonly store: OrganizationDirectoryStore;
    readonly metering: Pick<MeteringStore, 'upsertMeterDays'>;
    addOrg(input: { readonly name: string | null; readonly createdAt: number }): Promise<OrgId>;
    addMember(orgId: OrgId, email: string, role: OrgRole): Promise<void>;
    /** A day one of the organization's projects heartbeat (`engine`) or one of its people had a session (`person`). */
    addActiveDay(orgId: OrgId, kind: 'engine' | 'person', day: typeof DAY): Promise<void>;
}

function unique(name: string): string {
    return `${name}-${crypto.randomUUID().slice(0, 8)}@ptbk.test`;
}

/** The {@link OrganizationDirectoryStore} contract, run against D1 and the in-memory store. */
export function describeOrganizationDirectoryStoreContract(
    name: string,
    makeFixture: () => OrganizationDirectoryFixture,
): void {
    describe(`OrganizationDirectoryStore contract: ${name}`, () => {
        let t: OrganizationDirectoryFixture;

        beforeEach(() => {
            t = makeFixture();
        });

        it('lists organizations oldest first with their owners, people and last active day', async () => {
            const newer = await t.addOrg({ name: 'Newer', createdAt: 2_000 });
            const older = await t.addOrg({ name: null, createdAt: 1_000 });
            const [zed, ada, member] = [unique('zed'), unique('ada'), unique('member')];
            await t.addMember(newer, zed, 'owner');
            await t.addMember(newer, ada, 'owner');
            await t.addMember(newer, member, 'member');
            await t.addMember(older, unique('solo'), 'admin');
            await t.addActiveDay(newer, 'engine', DAY_BEFORE);
            await t.addActiveDay(newer, 'person', DAY);
            await t.addActiveDay(newer, 'engine', EARLIER);

            const ours = (await t.store.listOrganizations()).filter((org) => [newer, older].includes(org.orgId));
            expect(ours).toEqual([
                {
                    orgId: older,
                    kind: 'team',
                    name: null,
                    createdAt: 1_000,
                    ownerEmails: [],
                    people: 1,
                    lastActiveDay: null,
                },
                {
                    orgId: newer,
                    kind: 'team',
                    name: 'Newer',
                    createdAt: 2_000,
                    ownerEmails: [ada, zed],
                    people: 3,
                    lastActiveDay: DAY,
                },
            ]);
            expect(await t.store.findOrganization(newer)).toEqual(ours[1]);
        });

        it('takes the latest of heartbeat and session days, and finds nothing for an unknown organization', async () => {
            const orgId = await t.addOrg({ name: 'Engines only', createdAt: 0 });
            await t.addActiveDay(orgId, 'person', DAY_BEFORE);
            await t.addActiveDay(orgId, 'engine', DAY);
            expect((await t.store.findOrganization(orgId))?.lastActiveDay).toBe(DAY);
            expect(await t.store.findOrganization('aaaaaaaaaaaaaaaaaaaaaaaaaa' as OrgId)).toBeNull();
        });

        it('summarizes meter days: organization rows as stored, the highest project, no teams or older days', async () => {
            const orgId = await t.addOrg({ name: 'Metered', createdAt: 0 });
            const row = (overrides: Partial<MeterDayRow>): MeterDayRow => ({
                day: DAY,
                orgId,
                scope: 'org',
                scopeId: orgId,
                meter: 'agents',
                value: 0,
                unreported: 0,
                ...overrides,
            });
            await t.metering.upsertMeterDays([
                row({ value: 12, unreported: 1 }),
                row({ scope: 'project', scopeId: 'p1', value: 9 }),
                row({ scope: 'project', scopeId: 'p2', value: 3, unreported: 1 }),
                row({ scope: 'team', scopeId: 't1', value: 12 }),
                row({ day: DAY_BEFORE, value: 20 }),
                row({ day: EARLIER, value: 30 }),
            ]);
            await t.metering.upsertMeterDays([row({ value: 2, unreported: 1 })]);

            const ours = (await t.store.listMeterSummaries(DAY_BEFORE))
                .filter((summary) => summary.orgId === orgId)
                .sort((a, b) => (a.day + a.scope < b.day + b.scope ? -1 : 1));
            expect(ours).toEqual([
                { orgId, day: DAY_BEFORE, meter: 'agents', scope: 'org', value: 20, unreported: 0, peak: 20 },
                { orgId, day: DAY, meter: 'agents', scope: 'org', value: 2, unreported: 1, peak: 12 },
                { orgId, day: DAY, meter: 'agents', scope: 'project', value: 9, unreported: 1, peak: 9 },
            ]);
        });
    });
}
