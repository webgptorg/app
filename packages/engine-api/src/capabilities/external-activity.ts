import { z } from 'zod';

import { TaskId } from '../common';
import { defineRoute } from '../route';
import { KNOWN_CAPABILITIES } from './capability';

/** The engine's durable external action log, separate from the generic platform activity feed. */
export const EXTERNAL_ACTIVITY_PERMISSION = 'settings.manage' as const;
export const ExternalActivityGrouping = z.enum(['default', 'ungrouped', 'task', 'agent']);
export const ExternalActivitySort = z.enum(['smart', 'time', 'impact']);
export const ExternalActivityOutcome = z.enum([
    'planned',
    'in-progress',
    'success',
    'failed',
    'pending',
    'partial',
    'uncertain',
    'not-performed',
]);
const Text = z.string().max(65_536);
const Key = z.string().min(1).max(2048);
const Count = z.int().nonnegative();
// Legacy edited records may have an unreadable time; the UI presents those as unknown.
const At = z.string().max(128);
/** Only a record identifier, not a general file reader. The engine resolves it against its saved action inventory. */
export const ExternalActivityPath = Key.regex(
    /^actions\/(?:\.engine\/(?!\.\.?\/)[^/\\]+|(?!\.(?:engine|methodology)\/|\.\.?\/)[^/\\]+)\/[^/\\]+\.(?:book|md)$/u,
);
export const ExternalActivityQuery = z.strictObject({
    grouping: ExternalActivityGrouping.default('default'),
    sort: ExternalActivitySort.default('smart'),
    showAll: z.enum(['true', 'false']).default('false'),
    outcome: ExternalActivityOutcome.optional(),
    agent: Key.optional(),
    task: Key.optional(),
    batch: Key.optional(),
    offset: z.coerce.number<number>().int().min(0).max(10_000_000).default(0),
    limit: z.coerce.number<number>().int().min(1).max(100).default(50),
});
export type ExternalActivityQuery = z.input<typeof ExternalActivityQuery>;

export const ExternalActionSummary = z.strictObject({
    path: ExternalActivityPath,
    task: Key,
    taskName: Text.optional(),
    source: Text.optional(),
    system: Text.optional(),
    operation: Text,
    brief: Text.optional(),
    service: Text.optional(),
    account: Text.optional(),
    target: Text.optional(),
    outcome: z.string().max(128),
    at: At.optional(),
    recordedAt: At.optional(),
    agent: Text.optional(),
    reference: Text.optional(),
    evidence: Text.optional(),
    id: Key.optional(),
    impact: z.number().nonnegative().optional(),
    group: Key.optional(),
    related: Key.optional(),
    attempts: Count.optional(),
    session: Text.optional(),
    pending: z.boolean().optional(),
});
export type ExternalActionSummary = z.infer<typeof ExternalActionSummary>;

export const ExternalActivityTotals = z.strictObject({
    count: Count,
    known: Count,
    unknown: Count,
    impact: z.number().nonnegative().optional(),
    incomplete: z.boolean(),
    priority: z.number().optional(),
    latestAt: At.optional(),
    outcomes: z.record(z.string().max(128), Count),
    unfiltered: Count,
    filtered: z.boolean(),
    display: Text,
});
export type ExternalActivityTotals = z.infer<typeof ExternalActivityTotals>;

export const ExternalActivityRow = z.strictObject({
    key: z.string().min(1).max(4096),
    kind: z.enum(['action', 'batch', 'task', 'agent']),
    label: Text,
    totals: ExternalActivityTotals,
    action: ExternalActionSummary.optional(),
    batch: Key.optional(),
    task: Key.optional(),
    agent: Key.optional(),
    note: Text.optional(),
});
export type ExternalActivityRow = z.infer<typeof ExternalActivityRow>;

export const ExternalActivityView = z.strictObject({
    grouping: ExternalActivityGrouping,
    sort: ExternalActivitySort,
    showAll: z.boolean(),
    outcome: z.string().max(128).optional(),
    path: z.array(z.strictObject({ kind: z.enum(['agent', 'task', 'batch']), scope: Key, label: Text })).max(3),
    level: z.enum(['agents', 'tasks', 'mixed', 'actions']),
    rows: z.array(ExternalActivityRow).max(100),
    totalRows: Count,
    hidden: Count,
    cutoff: z.number().nonnegative().optional(),
    totals: ExternalActivityTotals,
    generatedAt: At,
    revision: Count.optional(),
});
export type ExternalActivityView = z.infer<typeof ExternalActivityView>;

export const ExternalActionDetail = z.strictObject({
    summary: ExternalActionSummary,
    content: z.string().max(2_000_000),
    /** Immutable intended external effect; execution tooling is never part of this description. */
    brief: Text.optional(),
    intendedContent: Text.optional(),
    /** Chronological execution attempts and results, empty for an unattempted plan. */
    execution: z.string().max(2_000_000).optional(),
    links: z.strictObject({
        task: Text.optional(),
        taskId: TaskId.optional(),
        evidence: Text.optional(),
        receipt: z.url({ protocol: /^https?$/ }).optional(),
        harness: Text.optional(),
    }),
    impactReason: Text.optional(),
    methodology: z.array(Text).max(1000),
});
export type ExternalActionDetail = z.infer<typeof ExternalActionDetail>;

/** Project-wide, potentially sensitive action content is available only to project managers on the engine origin. */
export const EXTERNAL_ACTIVITY_ROUTES = {
    listExternalActivity: defineRoute({
        id: 'listExternalActivity',
        method: 'GET',
        path: '/external-activity',
        summary: 'Read one level of the external action log with engine-calculated totals and ordering',
        permission: EXTERNAL_ACTIVITY_PERMISSION,
        capability: KNOWN_CAPABILITIES.externalActivity,
        query: ExternalActivityQuery,
        responses: { 200: { kind: 'json', schema: ExternalActivityView } },
    }),
    getExternalAction: defineRoute({
        id: 'getExternalAction',
        method: 'GET',
        path: '/external-activity/detail',
        summary: 'Read one saved external action (never execute or retry it)',
        permission: EXTERNAL_ACTIVITY_PERMISSION,
        capability: KNOWN_CAPABILITIES.externalActivity,
        query: z.strictObject({ path: ExternalActivityPath }),
        responses: { 200: { kind: 'json', schema: ExternalActionDetail } },
        problems: ['not-found'],
    }),
} as const;
