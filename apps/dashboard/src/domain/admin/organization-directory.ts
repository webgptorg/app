import { METERS, type MeterId } from '../../shared/metering';
import type { OrgId } from '../ids';
import type { StoredMeterDay } from '../metering/metering-store';
import { previousDay, type UsageDay } from '../usage/usage-day';

/** An organization as staff see it in the console (D-44): account metadata, never project content. */
export interface DirectoryOrganization {
    readonly orgId: OrgId;
    readonly kind: 'personal' | 'team';
    readonly name: string | null;
    readonly createdAt: number;
    /** Owners' addresses, sorted; other members are counted in `people`, never listed. */
    readonly ownerEmails: readonly string[];
    readonly people: number;
    /** The last UTC day a project sent a heartbeat or a person used a dashboard session; null for never. */
    readonly lastActiveDay: UsageDay | null;
}

/**
 * One meter's day for one organization: its own `org` row, or `project`, the highest value and peak any of its projects
 * reached that day (what a per-project quota compares with).
 */
export interface MeterSummaryRow {
    readonly orgId: OrgId;
    readonly day: UsageDay;
    readonly meter: MeterId;
    readonly scope: 'org' | 'project';
    readonly value: number;
    readonly unreported: number;
    readonly peak: number;
}

/** The unscoped reads behind the staff console; only `admin.organizations.read` routes reach it. */
export interface OrganizationDirectoryStore {
    /** Every organization, oldest first. */
    listOrganizations(): Promise<readonly DirectoryOrganization[]>;
    findOrganization(orgId: OrgId): Promise<DirectoryOrganization | null>;
    /** Every organization's {@link MeterSummaryRow}s from `from` on, as {@link summarizeMeterDays} makes them. */
    listMeterSummaries(from: UsageDay): Promise<readonly MeterSummaryRow[]>;
}

/** What {@link OrganizationDirectoryStore.listMeterSummaries} answers, from one organization's stored days. */
export function summarizeMeterDays(rows: readonly StoredMeterDay[]): MeterSummaryRow[] {
    const summaries = new Map<string, MeterSummaryRow>();
    for (const row of rows) {
        if (row.scope === 'team') continue;
        const key = `${row.orgId}|${row.day}|${row.meter}|${row.scope}`;
        const seen = summaries.get(key);
        summaries.set(key, {
            orgId: row.orgId,
            day: row.day,
            meter: row.meter,
            scope: row.scope,
            value: Math.max(seen?.value ?? 0, row.value),
            unreported: (seen?.unreported ?? 0) + row.unreported,
            peak: Math.max(seen?.peak ?? 0, row.peak),
        });
    }
    return [...summaries.values()];
}

/** Small organizations swing by a few agents or members as a matter of course. */
export const DROP_MIN_COUNT = 5;

/**
 * ADR 0025's sudden-drop flag, for what engines report: the latest value is at least {@link DROP_MIN_COUNT} and more
 * than half below the highest reading of its day and the day before. A tampered engine can under-report; the flag
 * only asks staff to look.
 */
export function suddenDrop(
    latest: Pick<MeterSummaryRow, 'value' | 'peak'>,
    previousDay: Pick<MeterSummaryRow, 'peak'> | undefined,
): { readonly from: number; readonly to: number } | null {
    const from = Math.max(latest.peak, previousDay?.peak ?? 0);
    const fell = from - latest.value;
    return fell >= DROP_MIN_COUNT && fell * 2 > from ? { from, to: latest.value } : null;
}

export interface LatestReading {
    readonly day: UsageDay;
    readonly org: MeterSummaryRow;
    /** The highest project's reading that day; absent without a project. */
    readonly project: MeterSummaryRow | undefined;
    readonly previousDay: MeterSummaryRow | undefined;
}

/**
 * Each meter's latest organization row from `current` on, with the row of the day before it. An older row is not a
 * current reading: the history job stops writing an organization that has neither a project nor a team.
 */
export function latestReadings(
    rows: readonly MeterSummaryRow[],
    current: UsageDay,
): ReadonlyMap<MeterId, LatestReading> {
    const readings = new Map<MeterId, LatestReading>();
    for (const meter of METERS) {
        const ofMeter = rows.filter((row) => row.meter === meter);
        const latest = ofMeter
            .filter((row) => row.scope === 'org' && row.day >= current)
            .reduce<MeterSummaryRow | undefined>(
                (best, row) => (best === undefined || row.day > best.day ? row : best),
                undefined,
            );
        if (latest === undefined) continue;
        const dayBefore = previousDay(latest.day);
        readings.set(meter, {
            day: latest.day,
            org: latest,
            project: ofMeter.find((row) => row.scope === 'project' && row.day === latest.day),
            previousDay: ofMeter.find((row) => row.scope === 'org' && row.day === dayBefore),
        });
    }
    return readings;
}
