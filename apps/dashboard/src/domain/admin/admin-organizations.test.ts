import type { EngineId } from '@ptbk/protocol';
import { describe, expect, it } from 'vitest';

import type { AdminOrganization, AdminOrganizationListQuery } from '../../shared/api/admin-organizations';
import type { MeterQuota, Quota } from '../../shared/billing';
import type { MeterId } from '../../shared/metering';
import { licenseFromSnapshot } from '../../testing/licensing-fixtures';
import type { OrgPlan } from '../billing/org-plans';
import type { OrgId } from '../ids';
import type { StoredLicense } from '../licensing/license-contract';
import type { StoredMeterDay } from '../metering/metering-store';
import type { EngineRecord } from '../registration/engine-store';
import { usageDaySchema, type UsageDay } from '../usage/usage-day';
import { listAdminOrganizations, readAdminOrganization, type AdminOrganizationsDeps } from './admin-organizations';
import { summarizeMeterDays, type DirectoryOrganization } from './organization-directory';

const NOW = Date.parse('2027-01-15T12:00:00.000Z');
const TODAY = usageDaySchema.parse('2027-01-15');
const YESTERDAY = usageDaySchema.parse('2027-01-14');
const OLD = usageDaySchema.parse('2027-01-01');

const ids = {
    acme: 'acmeaaaaaaaaaaaaaaaaaaaaaa' as OrgId,
    bravo: 'bravoaaaaaaaaaaaaaaaaaaaaa' as OrgId,
    charlie: 'charlieaaaaaaaaaaaaaaaaaaa' as OrgId,
    personal: 'personalaaaaaaaaaaaaaaaaaa' as OrgId,
    echo: 'echoaaaaaaaaaaaaaaaaaaaaaa' as OrgId,
};
const ENGINE_A = 'a'.repeat(26) as EngineId;
const ENGINE_B = 'b'.repeat(26) as EngineId;
const ENGINE_GONE = 'g'.repeat(26) as EngineId;

const UNLIMITED: OrgPlan = {
    plan: null,
    quotas: {
        'engines.max': null,
        'custom-domains.max': null,
        'agents.max': null,
        'agents.per-project.max': null,
        'members.max': null,
        'members.per-project.max': null,
        'people.max': null,
    },
    overLimit: 'warn',
};

function plan(quotas: Partial<Record<Quota | MeterQuota, number>>, overLimit: OrgPlan['overLimit'] = 'block'): OrgPlan {
    return {
        plan: { id: 'starter', name: { en: 'Starter', cs: 'Začátek' } },
        quotas: { ...UNLIMITED.quotas, ...quotas },
        overLimit,
    };
}

function org(orgId: OrgId, overrides: Partial<DirectoryOrganization> = {}): DirectoryOrganization {
    return {
        orgId,
        kind: 'team',
        name: null,
        createdAt: 0,
        ownerEmails: [],
        people: 1,
        lastActiveDay: null,
        ...overrides,
    };
}

function day(
    orgId: OrgId,
    meter: MeterId,
    value: number,
    options: { day?: UsageDay; peak?: number; unreported?: number; project?: EngineId } = {},
): StoredMeterDay {
    return {
        day: options.day ?? TODAY,
        orgId,
        scope: options.project === undefined ? 'org' : 'project',
        scopeId: options.project ?? orgId,
        meter,
        value,
        unreported: options.unreported ?? 0,
        peak: options.peak ?? value,
    };
}

function license(engineProjects: number): StoredLicense {
    return {
        account: 'subject',
        license: licenseFromSnapshot(
            {
                version: 1,
                subject: '7b0f5c52-4f5b-4a8e-9a43-1b2c3d4e5f60',
                generatedAt: '2027-01-15T06:00:00.000Z',
                refreshAfterSeconds: 900,
                enforcement: 'advisory',
                manageUrl: 'https://www.ptbk.test/pricing',
                grants: [
                    {
                        id: '0f1e2d3c-4b5a-4968-8776-655443322110',
                        validFrom: '2027-01-01T00:00:00.000Z',
                        validUntil: null,
                        capabilities: {
                            engineProjects,
                            specialists: null,
                            controllingUsers: null,
                            harnessInstances: null,
                            browserProfiles: null,
                            remoteControl: true,
                        },
                    },
                ],
            },
            { status: 'active', label: 'Business' },
        ),
    };
}

/**
 * Acme: a project over its per-project agents. Bravo: more projects than its plan, and members that fell sharply.
 * Charlie: no history, more people than its plan. Personal: more projects than its licence covers. Echo: exactly at
 * its limits, with an unreported project and a stale row.
 */
function world(options: { readonly licenses?: boolean } = {}) {
    const organizations = [
        org(ids.acme, { name: 'Acme', ownerEmails: ['ops@acme.test'], people: 3, createdAt: 5, lastActiveDay: TODAY }),
        org(ids.bravo, { name: 'Bravo', ownerEmails: ['b@bravo.test'], createdAt: 4, lastActiveDay: YESTERDAY }),
        org(ids.charlie, { name: 'charlie', people: 4, createdAt: 3, lastActiveDay: OLD }),
        org(ids.personal, { kind: 'personal', ownerEmails: ['zoe@example.test'], createdAt: 2 }),
        org(ids.echo, { name: 'Echo', createdAt: 1 }),
    ];
    const days: StoredMeterDay[] = [
        day(ids.acme, 'agents', 8),
        day(ids.acme, 'agents', 6, { project: ENGINE_A }),
        day(ids.acme, 'agents', 2, { project: ENGINE_B }),
        day(ids.acme, 'agents', 4, { project: ENGINE_GONE, day: YESTERDAY }),
        day(ids.acme, 'projects', 2),
        day(ids.acme, 'people', 3),
        day(ids.bravo, 'projects', 2),
        day(ids.bravo, 'members', 12, { day: YESTERDAY }),
        day(ids.bravo, 'members', 2),
        day(ids.personal, 'projects', 2),
        day(ids.personal, 'agents', 1, { unreported: 1 }),
        day(ids.echo, 'agents', 10, { unreported: 3 }),
        day(ids.echo, 'agents', 10, { project: ENGINE_A, unreported: 3 }),
        day(ids.echo, 'members', 40, { day: OLD }),
    ];
    const plans = new Map<OrgId, OrgPlan>([
        [ids.acme, plan({ 'agents.max': 10, 'agents.per-project.max': 5 })],
        [ids.bravo, plan({ 'engines.max': 1 }, 'warn')],
        [ids.charlie, plan({ 'people.max': 3 })],
        [ids.echo, plan({ 'agents.max': 10, 'agents.per-project.max': 10 })],
    ]);
    const licenses = new Map<OrgId, StoredLicense>([
        [ids.personal, license(1)],
        [ids.acme, license(5)],
    ]);
    const engines = [
        { engineId: ENGINE_A, label: 'Sales bots' },
        { engineId: ENGINE_B, label: null },
    ] as unknown as EngineRecord[];
    function factsFor(orgId: OrgId) {
        return {
            orgId,
            projects: Array.from(
                {
                    length:
                        days.find((d) => d.orgId === orgId && d.meter === 'projects' && d.scope === 'org')?.value ?? 0,
                },
                (_, i) => ({ engineId: i === 0 ? ENGINE_A : ENGINE_B, teamId: null, heartbeat: null }),
            ),
            teams: [],
            people: 0,
        };
    }
    const deps: AdminOrganizationsDeps = {
        clock: { nowMs: () => NOW },
        directory: {
            listOrganizations: () => Promise.resolve(organizations),
            findOrganization: (orgId) => Promise.resolve(organizations.find((o) => o.orgId === orgId) ?? null),
            listMeterSummaries: (from) => Promise.resolve(summarizeMeterDays(days.filter((d) => d.day >= from))),
        },
        plans: { load: () => Promise.resolve((orgId) => plans.get(orgId) ?? UNLIMITED) },
        licenses:
            options.licenses === false
                ? null
                : {
                      listLicenses: () => Promise.resolve(licenses),
                      readLicense: (orgId) => Promise.resolve(licenses.get(orgId as OrgId) ?? null),
                  },
        metering: {
            readMeteredFacts: () => Promise.resolve(organizations.map((organization) => factsFor(organization.orgId))),
            readOrgFacts: (orgId) => Promise.resolve(factsFor(orgId)),
            listMeterDays: (orgId, from) => Promise.resolve(days.filter((d) => d.orgId === orgId && d.day >= from)),
        },
        engines: { listForOrg: () => Promise.resolve(engines) },
    };
    return deps;
}

async function list(query: AdminOrganizationListQuery = {}, deps = world()) {
    return listAdminOrganizations(deps, query);
}

function meter(row: AdminOrganization | undefined, id: MeterId) {
    return row?.meters.find((summary) => summary.meter === id);
}

function byId(rows: readonly AdminOrganization[], orgId: OrgId) {
    return rows.find((row) => row.orgId === orgId);
}

describe('listAdminOrganizations', () => {
    it('computes who is over a limit from the latest readings and today’s plans', async () => {
        const { organizations } = await list();
        expect(organizations.map((row) => [row.orgId, row.overLimit])).toEqual([
            [ids.bravo, true],
            [ids.acme, true],
            [ids.charlie, true],
            [ids.personal, true],
            [ids.echo, false],
        ]);

        const acme = byId(organizations, ids.acme);
        expect(meter(acme, 'agents')).toEqual({
            meter: 'agents',
            value: 8,
            unreported: 0,
            limit: 10,
            over: true,
            drop: null,
        });
        expect(acme?.plan).toEqual({ id: 'starter', name: { en: 'Starter', cs: 'Začátek' } });
        expect(acme?.owners).toEqual(['ops@acme.test']);
        expect(acme?.license?.notice).toBeNull();

        const bravo = byId(organizations, ids.bravo);
        expect(meter(bravo, 'projects')).toMatchObject({ value: 2, limit: 1, over: true });
        expect(meter(bravo, 'agents')).toMatchObject({ value: 0, unreported: 2, over: false });
        expect(meter(bravo, 'members')).toMatchObject({ value: 2, over: false, drop: { from: 12, to: 2 } });

        const charlie = byId(organizations, ids.charlie);
        expect(meter(charlie, 'people')).toMatchObject({ value: 4, limit: 3, over: true });
        expect(meter(charlie, 'agents')).toMatchObject({ value: 0, unreported: 0, over: false, drop: null });

        const personal = byId(organizations, ids.personal);
        expect(personal?.plan).toBeNull();
        expect(personal?.meters.every((summary) => !summary.over)).toBe(true);
        expect(personal?.license).toEqual({
            status: 'active',
            label: 'Business',
            checkedAt: '2027-01-15T06:00:00.000Z',
            notice: 'exceeded',
            coverage: { engines: { used: 2, covered: 1, capacity: 1 }, people: { used: 1, limit: null } },
        });
        expect(meter(personal, 'agents')).toMatchObject({ value: 1, unreported: 1 });

        const echo = byId(organizations, ids.echo);
        expect(meter(echo, 'agents')).toMatchObject({ value: 10, unreported: 3, limit: 10, over: false });
        expect(meter(echo, 'members')).toMatchObject({ value: 0, drop: null });
        expect(echo?.license).toBeNull();
    });

    it('shows no licence without licensing', async () => {
        const { organizations } = await list({}, world({ licenses: false }));
        expect(organizations.every((row) => row.license === null)).toBe(true);
        expect(byId(organizations, ids.personal)?.overLimit).toBe(false);
    });

    it('filters to organizations over a limit and searches names, owners and IDs', async () => {
        const over = await list({ filter: 'over-limit' });
        expect(over.organizations.map((row) => row.orgId)).toEqual([ids.bravo, ids.acme, ids.charlie, ids.personal]);
        expect(over.total).toBe(4);
        expect((await list({ search: ' CHAR ' })).organizations.map((row) => row.orgId)).toEqual([ids.charlie]);
        expect((await list({ search: 'acme.test' })).organizations.map((row) => row.orgId)).toEqual([ids.acme]);
        expect((await list({ search: ids.echo })).organizations.map((row) => row.orgId)).toEqual([ids.echo]);
        expect((await list({ search: 'nobody', filter: 'over-limit' })).total).toBe(0);
    });

    it('sorts by name, activity and creation', async () => {
        const order = async (sort: AdminOrganizationListQuery['sort']) =>
            (await list({ sort })).organizations.map((row) => row.orgId);
        expect(await order('name')).toEqual([ids.acme, ids.bravo, ids.charlie, ids.echo, ids.personal]);
        expect(await order('activity')).toEqual([ids.acme, ids.bravo, ids.charlie, ids.echo, ids.personal]);
        expect(await order('created')).toEqual([ids.acme, ids.bravo, ids.charlie, ids.personal, ids.echo]);
    });

    it('pages by offset cursors', async () => {
        const many = Array.from({ length: 120 }, (_, index) =>
            org(`org${String(index).padStart(3, '0')}aaaaaaaaaaaaaaaaaaaa` as OrgId, {
                name: index === 0 ? null : `Org ${String(index).padStart(3, '0')}`,
                ownerEmails: index === 0 ? [] : [`owner${String(index)}@x.test`],
            }),
        );
        const deps: AdminOrganizationsDeps = {
            ...world(),
            directory: {
                listOrganizations: () => Promise.resolve(many),
                findOrganization: () => Promise.resolve(null),
                listMeterSummaries: () => Promise.resolve([]),
            },
        };
        const first = await list({ sort: 'name' }, deps);
        expect([first.organizations.length, first.previousCursor, first.nextCursor, first.total]).toEqual([
            50,
            null,
            '50',
            120,
        ]);
        expect(first.organizations.slice(0, 2).map((row) => row.name)).toEqual([null, 'Org 001']);
        const middle = await list({ sort: 'name', cursor: '50' }, deps);
        expect([middle.organizations[0]?.name, middle.previousCursor, middle.nextCursor]).toEqual([
            'Org 050',
            '0',
            '100',
        ]);
        const last = await list({ sort: 'name', cursor: '100' }, deps);
        expect([last.organizations.length, last.previousCursor, last.nextCursor]).toEqual([20, '50', null]);
        const stale = await list({ sort: 'name', cursor: '500' }, deps);
        expect([stale.organizations.length, stale.previousCursor, stale.nextCursor]).toEqual([0, '70', null]);
    });
});

describe('readAdminOrganization', () => {
    it('answers the list’s row with each project’s reading, the plan’s mode and 31 days of totals', async () => {
        const detail = await readAdminOrganization(world(), ids.acme);
        expect(detail?.organization).toEqual(byId((await list()).organizations, ids.acme));
        expect(detail?.overLimitMode).toBe('block');
        expect(detail?.meters.find((entry) => entry.meter === 'agents')).toEqual({
            meter: 'agents',
            limits: { org: 10, project: 5 },
            projects: [
                { engineId: ENGINE_A, label: 'Sales bots', value: 6, unreported: 0, over: true },
                { engineId: ENGINE_B, label: null, value: 2, unreported: 0, over: false },
            ],
        });
        expect(detail?.meters.find((entry) => entry.meter === 'members')).toEqual({
            meter: 'members',
            limits: { org: null, project: null },
            projects: [],
        });
        expect(detail?.history).toEqual([
            { day: TODAY, meter: 'agents', value: 8, unreported: 0, peak: 8 },
            { day: TODAY, meter: 'projects', value: 2, unreported: 0, peak: 2 },
            { day: TODAY, meter: 'people', value: 3, unreported: 0, peak: 3 },
        ]);
    });

    it('labels projects the organization no longer lists, orders ties by ID, and needs no licensing', async () => {
        const deps = world({ licenses: false });
        const detail = await readAdminOrganization(
            {
                ...deps,
                metering: {
                    ...deps.metering,
                    listMeterDays: () =>
                        Promise.resolve([
                            day(ids.echo, 'agents', 3),
                            day(ids.echo, 'agents', 3, { project: ENGINE_GONE }),
                            day(ids.echo, 'agents', 3, { project: ENGINE_B }),
                        ]),
                },
            },
            ids.echo,
        );
        expect(detail?.organization.license).toBeNull();
        expect(detail?.meters.find((entry) => entry.meter === 'agents')?.projects).toEqual([
            { engineId: ENGINE_B, label: null, value: 3, unreported: 0, over: false },
            { engineId: ENGINE_GONE, label: null, value: 3, unreported: 0, over: false },
        ]);
    });

    it('finds nothing for an unknown organization', async () => {
        expect(await readAdminOrganization(world(), 'zzzzzzzzzzzzzzzzzzzzzzzzzz' as OrgId)).toBeNull();
    });
});
