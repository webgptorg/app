import { EngineId } from '@ptbk/protocol';

import {
    ADMIN_ORGANIZATIONS_HISTORY_DAYS,
    ADMIN_ORGANIZATIONS_PAGE_SIZE,
    type AdminLicenseSummary,
    type AdminMeterSummary,
    type AdminOrganization,
    type AdminOrganizationDetail,
    type AdminOrganizationListQuery,
    type AdminOrganizationPage,
} from '../../shared/api/admin-organizations';
import { METERS, type MeterId } from '../../shared/metering';
import type { OrgPlan, OrgPlans } from '../billing/org-plans';
import type { OrgId } from '../ids';
import type { StoredLicense } from '../licensing/license-contract';
import { summarizeLicense, type OrgLicenseUsage } from '../licensing/license-summary';
import type { WebsiteLicensingStore } from '../licensing/website-licensing-store';
import type { MeteringStore } from '../metering/metering-store';
import type { OrgUsageFacts } from '../metering/usage-facts';
import { METER_REGISTRY } from '../metering/meters';
import type { Clock } from '../ports/clock';
import type { EngineStore } from '../registration/engine-store';
import { previousDay, utcDay, type UsageDay } from '../usage/usage-day';
import {
    latestReadings,
    suddenDrop,
    summarizeMeterDays,
    type DirectoryOrganization,
    type LatestReading,
    type MeterSummaryRow,
    type OrganizationDirectoryStore,
} from './organization-directory';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Only what engines report can be under-reported; the dashboard counts projects and people itself. */
const DROP_METERS: readonly MeterId[] = METERS.filter((meter) => METER_REGISTRY[meter].createdBy === 'engine');

export interface AdminOrganizationsDeps {
    readonly clock: Clock;
    readonly directory: OrganizationDirectoryStore;
    readonly plans: OrgPlans;
    /** Null without licences configured; then no organization shows one. */
    readonly licenses: Pick<WebsiteLicensingStore, 'listLicenses' | 'readLicense'> | null;
    readonly metering: Pick<MeteringStore, 'listMeterDays' | 'readMeteredFacts' | 'readOrgFacts'>;
    readonly engines: Pick<EngineStore, 'listForOrg'>;
}

function limitOf(plan: OrgPlan, quota: keyof OrgPlan['quotas'] | null): number | null {
    return quota === null ? null : plan.quotas[quota];
}

function meterLimits(plan: OrgPlan, meter: MeterId) {
    const { quotas } = METER_REGISTRY[meter];
    return { org: limitOf(plan, quotas.org), project: limitOf(plan, quotas.project) };
}

/** Over is strictly above: at the limit is what the plan allows. */
function exceeds(value: number, limit: number | null): boolean {
    return limit !== null && value > limit;
}

function meterSummary(
    meter: MeterId,
    reading: LatestReading | undefined,
    organization: DirectoryOrganization,
    plan: OrgPlan,
): AdminMeterSummary {
    const limits = meterLimits(plan, meter);
    if (reading === undefined) {
        // Not in the history: no project and no team, so every count is zero but the people it has.
        const value = meter === 'people' ? organization.people : 0;
        return { meter, value, unreported: 0, limit: limits.org, over: exceeds(value, limits.org), drop: null };
    }
    const { org, project } = reading;
    return {
        meter,
        value: org.value,
        unreported: org.unreported,
        limit: limits.org,
        over: exceeds(org.value, limits.org) || exceeds(project?.value ?? 0, limits.project),
        drop: DROP_METERS.includes(meter) ? suddenDrop(org, reading.previousDay) : null,
    };
}

function licenseSummary(
    stored: StoredLicense | undefined,
    usage: OrgLicenseUsage,
    now: number,
): AdminLicenseSummary | null {
    if (stored === undefined) return null;
    const { status, label, checkedAt, notice, coverage } = summarizeLicense({
        linked: true,
        read: { kind: 'current', license: stored.license },
        usage,
        now,
    });
    return { status, label, checkedAt, notice, coverage };
}

function organizationRow(
    organization: DirectoryOrganization,
    readings: ReadonlyMap<MeterId, LatestReading>,
    plan: OrgPlan,
    license: StoredLicense | undefined,
    now: number,
    facts: OrgUsageFacts | undefined,
): AdminOrganization {
    const meters = METERS.map((meter) => {
        const reading = readings.get(meter);
        if (meter === 'agents' && reading === undefined && facts !== undefined) {
            // Newly migrated installations have no licensed history yet. Do not present an unknown count as zero.
            const current = METER_REGISTRY.agents.measure(facts);
            const limits = meterLimits(plan, meter);
            return {
                meter,
                ...current.org,
                limit: limits.org,
                over:
                    exceeds(current.org.value, limits.org) ||
                    current.projects.some((project) => exceeds(project.value, limits.project)),
                drop: null,
            };
        }
        return meterSummary(meter, reading, organization, plan);
    });
    const licenseView = licenseSummary(
        license,
        {
            engines: facts?.projects.length ?? 0,
            people: organization.people,
            ...(facts === undefined
                ? {}
                : { specialistsByProject: facts.projects.map((project) => project.heartbeat?.specialists ?? null) }),
        },
        now,
    );
    return {
        orgId: organization.orgId,
        kind: organization.kind,
        name: organization.name,
        createdAt: organization.createdAt,
        owners: [...organization.ownerEmails],
        plan: plan.plan === null ? null : { id: plan.plan.id, name: plan.plan.name },
        license: licenseView,
        meters,
        overLimit: meters.some((summary) => summary.over) || licenseView?.notice === 'exceeded',
        lastActiveDay: organization.lastActiveDay,
    };
}

function displayName(row: AdminOrganization): string {
    return (row.name ?? row.owners[0] ?? '').toLowerCase();
}

function byText(a: string, b: string): number {
    return a < b ? -1 : a > b ? 1 : 0;
}

/** Most recent first, never-active last. */
function byActivity(a: AdminOrganization, b: AdminOrganization): number {
    return byText(b.lastActiveDay ?? '', a.lastActiveDay ?? '');
}

const SORTS: Readonly<
    Record<NonNullable<AdminOrganizationListQuery['sort']>, (a: AdminOrganization, b: AdminOrganization) => number>
> = {
    attention: (a, b) =>
        Number(b.overLimit) - Number(a.overLimit) ||
        Number(b.meters.some((meter) => meter.drop !== null)) - Number(a.meters.some((meter) => meter.drop !== null)) ||
        byActivity(a, b) ||
        byText(displayName(a), displayName(b)),
    name: (a, b) => byText(displayName(a), displayName(b)),
    activity: (a, b) => byActivity(a, b) || byText(displayName(a), displayName(b)),
    created: (a, b) => b.createdAt - a.createdAt,
};

function matches(row: AdminOrganization, search: string): boolean {
    return (
        row.orgId === search ||
        (row.name?.toLowerCase().includes(search) ?? false) ||
        row.owners.some((email) => email.toLowerCase().includes(search))
    );
}

/** The current reading's first possible day: today's run, or yesterday's before the first run of the day. */
function currentSince(now: number): UsageDay {
    return previousDay(utcDay(now));
}

/** `GET /api/admin/organizations`: one read of each source, whatever the page; computed when read (ADR 0025). */
export async function listAdminOrganizations(
    deps: AdminOrganizationsDeps,
    query: AdminOrganizationListQuery,
): Promise<AdminOrganizationPage> {
    const now = deps.clock.nowMs();
    const current = currentSince(now);
    const [organizations, summaries, planOf, licenses, facts] = await Promise.all([
        deps.directory.listOrganizations(),
        deps.directory.listMeterSummaries(previousDay(current)),
        deps.plans.load(),
        deps.licenses?.listLicenses() ?? Promise.resolve(new Map<OrgId, StoredLicense>()),
        deps.metering.readMeteredFacts(),
    ]);
    const rowsByOrg = new Map<OrgId, MeterSummaryRow[]>();
    for (const row of summaries) {
        const rows = rowsByOrg.get(row.orgId) ?? [];
        rows.push(row);
        rowsByOrg.set(row.orgId, rows);
    }
    const factsByOrg = new Map(facts.map((fact) => [fact.orgId, fact]));
    const search = query.search?.trim().toLowerCase() ?? '';
    const rows = organizations
        .map((organization) =>
            organizationRow(
                organization,
                latestReadings(rowsByOrg.get(organization.orgId) ?? [], current),
                planOf(organization.orgId),
                licenses.get(organization.orgId),
                now,
                factsByOrg.get(organization.orgId),
            ),
        )
        .filter((row) => (search === '' || matches(row, search)) && (query.filter !== 'over-limit' || row.overLimit))
        .sort(SORTS[query.sort ?? 'attention']);
    const offset = Number(query.cursor ?? '0');
    const end = offset + ADMIN_ORGANIZATIONS_PAGE_SIZE;
    return {
        organizations: rows.slice(offset, end),
        previousCursor:
            offset === 0 ? null : String(Math.max(0, Math.min(offset, rows.length) - ADMIN_ORGANIZATIONS_PAGE_SIZE)),
        nextCursor: end < rows.length ? String(end) : null,
        total: rows.length,
    };
}

/** `GET /api/admin/organizations/:orgId`: the list's row with each project's reading and 31 days of totals. */
export async function readAdminOrganization(
    deps: AdminOrganizationsDeps,
    orgId: OrgId,
): Promise<AdminOrganizationDetail | null> {
    const organization = await deps.directory.findOrganization(orgId);
    if (organization === null) return null;
    const now = deps.clock.nowMs();
    const current = currentSince(now);
    const [days, planOf, license, engines, facts] = await Promise.all([
        deps.metering.listMeterDays(orgId, utcDay(now - (ADMIN_ORGANIZATIONS_HISTORY_DAYS - 1) * DAY_MS)),
        deps.plans.load(),
        deps.licenses?.readLicense(orgId) ?? Promise.resolve(null),
        deps.engines.listForOrg(orgId),
        deps.metering.readOrgFacts(orgId),
    ]);
    const plan = planOf(orgId);
    const readings = latestReadings(summarizeMeterDays(days), current);
    const labels = new Map<string, string | null>(engines.map((engine) => [engine.engineId, engine.label]));
    return {
        organization: organizationRow(organization, readings, plan, license ?? undefined, now, facts),
        overLimitMode: plan.overLimit,
        meters: METERS.map((meter) => {
            const limits = meterLimits(plan, meter);
            const day = readings.get(meter)?.day;
            const projects = days
                .filter((row) => row.scope === 'project' && row.meter === meter && row.day === day)
                .map((row) => ({
                    engineId: EngineId.parse(row.scopeId),
                    label: labels.get(row.scopeId) ?? null,
                    value: row.value,
                    unreported: row.unreported,
                    over: exceeds(row.value, limits.project),
                }))
                .sort((a, b) => b.value - a.value || byText(a.engineId, b.engineId));
            return { meter, limits, projects };
        }),
        history: days
            .filter((row) => row.scope === 'org')
            .map(({ day, meter, value, unreported, peak }) => ({ day, meter, value, unreported, peak })),
    };
}
