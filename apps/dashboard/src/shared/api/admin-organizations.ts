import { EngineId } from '@ptbk/protocol';
import { z } from 'zod';

import { overLimitSchema, planIdSchema, planNameSchema } from '../billing';
import { METERS, meterIdSchema } from '../metering';
import { defineRoute, NO_INPUT } from './contract';
import { USAGE_HISTORY_DAYS } from './usage';

/** D-44's staff console: rows per page of `GET /api/admin/organizations`. */
export const ADMIN_ORGANIZATIONS_PAGE_SIZE = 50;
export const ADMIN_ORGANIZATIONS_HISTORY_DAYS = USAGE_HISTORY_DAYS;
export const ADMIN_ORGANIZATIONS_SEARCH_MAX = 100;

/** `attention`: over a limit first, then a sudden drop, then the most recently active. */
export const ADMIN_ORGANIZATION_SORTS = ['attention', 'name', 'activity', 'created'] as const;
export const adminOrganizationSortSchema = z.enum(ADMIN_ORGANIZATION_SORTS);
export type AdminOrganizationSort = z.infer<typeof adminOrganizationSortSchema>;

/** An offset into the sorted, filtered list; a page past the end answers an empty page, never an error. */
export const adminOrganizationCursorSchema = z.string().regex(/^(0|[1-9]\d{0,5})$/);

export const adminOrganizationListQuerySchema = z.strictObject({
    search: z.string().max(ADMIN_ORGANIZATIONS_SEARCH_MAX).optional(),
    filter: z.literal('over-limit').optional(),
    sort: adminOrganizationSortSchema.optional(),
    cursor: adminOrganizationCursorSchema.optional(),
});
export type AdminOrganizationListQuery = z.infer<typeof adminOrganizationListQuerySchema>;

const orgIdViewSchema = z.string().regex(/^[a-z2-7]{26}$/);
const countSchema = z.int().nonnegative();
const limitSchema = countSchema.nullable();
const daySchema = z.iso.date();

/** The meters' sudden-drop rule fired: the reading fell from `from` (the recent peak) to `to`. */
const dropSchema = z.strictObject({ from: countSchema, to: countSchema });

export const adminMeterSummarySchema = z.strictObject({
    meter: meterIdSchema,
    /** The organization's latest reading; a lower bound while `unreported` projects have not sent it. */
    value: countSchema,
    unreported: countSchema,
    /** The plan's organization-wide limit; null is unlimited. */
    limit: limitSchema,
    /** Over the organization's limit, or one of its projects over the per-project one. */
    over: z.boolean(),
    drop: dropSchema.nullable(),
});
export type AdminMeterSummary = z.infer<typeof adminMeterSummarySchema>;

/** The last cached website licence, as the licence page summarizes it; never a fresh lookup. */
export const adminLicenseSummarySchema = z.strictObject({
    /** Null only for a snapshot that says nothing, which the website never sends. */
    status: z.enum(['active', 'trial', 'scheduled', 'expired', 'none']).nullable(),
    /** The website's own plan name; plain text. */
    label: z.string().max(160).nullable(),
    /** When the website generated the snapshot. */
    checkedAt: z.string().nullable(),
    notice: z.enum(['unlinked', 'missing', 'expired', 'exceeded']).nullable(),
    coverage: z
        .strictObject({
            engines: z.strictObject({ used: countSchema, covered: countSchema, capacity: limitSchema }),
            people: z.strictObject({ used: countSchema, limit: limitSchema }),
        })
        .nullable(),
});
export type AdminLicenseSummary = z.infer<typeof adminLicenseSummarySchema>;

/** Counts, limits, names and owners' addresses only: never anything from inside a project. */
export const adminOrganizationSchema = z.strictObject({
    orgId: orgIdViewSchema,
    kind: z.enum(['personal', 'team']),
    name: z.string().nullable(),
    createdAt: countSchema,
    /** Owners only, so sales can reach them; other members are counted, not named. */
    owners: z.array(z.string().max(320)),
    /** The plan the billing adapter resolves; null when it has none to name (billing `off` or `website`). */
    plan: z.strictObject({ id: planIdSchema, name: planNameSchema.nullable() }).nullable(),
    license: adminLicenseSummarySchema.nullable(),
    meters: z.array(adminMeterSummarySchema).length(METERS.length),
    overLimit: z.boolean(),
    /** The last UTC day a project sent a heartbeat or a person used a dashboard session. */
    lastActiveDay: daySchema.nullable(),
});
export type AdminOrganization = z.infer<typeof adminOrganizationSchema>;

export const adminOrganizationPageSchema = z.strictObject({
    organizations: z.array(adminOrganizationSchema).max(ADMIN_ORGANIZATIONS_PAGE_SIZE),
    previousCursor: adminOrganizationCursorSchema.nullable(),
    nextCursor: adminOrganizationCursorSchema.nullable(),
    /** Matching the search and filter, across every page. */
    total: countSchema,
});
export type AdminOrganizationPage = z.infer<typeof adminOrganizationPageSchema>;

const projectReadingSchema = z.strictObject({
    engineId: EngineId,
    /** The owner's own name for the project, typed in the dashboard. */
    label: z.string().nullable(),
    value: countSchema,
    unreported: countSchema,
    over: z.boolean(),
});

export const adminOrganizationDetailSchema = z.strictObject({
    organization: adminOrganizationSchema,
    /** Whether the plan's limits stop new projects and invitations or only warn (ADR 0025). */
    overLimitMode: overLimitSchema,
    meters: z
        .array(
            z.strictObject({
                meter: meterIdSchema,
                limits: z.strictObject({ org: limitSchema, project: limitSchema }),
                /** Each active project's latest reading, highest first. */
                projects: z.array(projectReadingSchema),
            }),
        )
        .length(METERS.length),
    /** The organization's totals per UTC day, oldest first: the day's latest value and its peak. */
    history: z.array(
        z.strictObject({
            day: daySchema,
            meter: meterIdSchema,
            value: countSchema,
            unreported: countSchema,
            peak: countSchema,
        }),
    ),
});
export type AdminOrganizationDetail = z.infer<typeof adminOrganizationDetailSchema>;

/**
 * D-44's staff console: every organization with its owners, plan or licence and meters against its limits, for sales.
 * Kept out of `apiRoutes` so its schemas load with the admin pages, not with every page's shell.
 */
export const adminOrganizationRoutes = {
    adminListOrganizations: defineRoute({
        method: 'GET',
        path: '/api/admin/organizations',
        auth: 'session',
        permission: 'admin.organizations.read',
        rateLimit: null,
        input: { ...NO_INPUT, query: adminOrganizationListQuerySchema },
        output: adminOrganizationPageSchema,
        errorCodes: [],
    }),
    adminGetOrganization: defineRoute({
        method: 'GET',
        path: '/api/admin/organizations/:orgId',
        auth: 'session',
        permission: 'admin.organizations.read',
        rateLimit: null,
        input: { ...NO_INPUT, params: z.strictObject({ orgId: orgIdViewSchema }) },
        output: adminOrganizationDetailSchema,
        errorCodes: [],
    }),
} as const;
