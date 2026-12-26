import type { ExternalActivityRow, ExternalActivityTotals } from '@ptbk/engine-api';
import { Badge, RelativeTime } from '@ptbk/ui';
import type { BadgeTone } from '@ptbk/ui';
import { Activity, ChevronRight, Layers } from 'lucide-react';

import { Link } from '../../app/link';
import { m } from '../../paraglide/messages';
import type { ExternalActivitySearch } from './external-activity-search';

export function outcomeLabel(outcome: string): string {
    switch (outcome) {
        case 'planned':
            return m.external_outcome_planned();
        case 'in-progress':
            return m.external_outcome_in_progress();
        case 'success':
            return m.external_outcome_success();
        case 'failed':
            return m.external_outcome_failed();
        case 'pending':
            return m.external_outcome_pending();
        case 'partial':
            return m.external_outcome_partial();
        case 'uncertain':
            return m.external_outcome_uncertain();
        case 'not-performed':
            return m.external_outcome_not_performed();
        default:
            return outcome;
    }
}

/** Status of the logical effect, independent of task state and execution tool. */
export function outcomeTone(outcome: string): BadgeTone {
    switch (outcome) {
        case 'success':
            return 'success';
        case 'failed':
            return 'danger';
        case 'in-progress':
            return 'info';
        case 'pending':
        case 'partial':
        case 'uncertain':
            return 'warning';
        default:
            return 'neutral';
    }
}

export function impactLabel(totals: ExternalActivityTotals): string {
    if (totals.impact === undefined) return totals.unknown > 0 ? m.external_impact_unknown() : '—';
    const value = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(totals.impact);
    return totals.incomplete ? m.external_impact_incomplete({ value, count: totals.unknown }) : value;
}

export function externalRowSearch(row: ExternalActivityRow, search: ExternalActivitySearch): ExternalActivitySearch {
    if (row.action !== undefined) return { ...search, record: row.action.path };
    return {
        ...search,
        offset: undefined,
        record: undefined,
        ...(row.agent === undefined ? {} : { agent: row.agent, task: undefined, batch: undefined }),
        ...(row.task === undefined ? {} : { task: row.task, batch: undefined }),
        ...(row.batch === undefined ? {} : { batch: row.batch }),
    };
}

/** Both surfaces link to the same engine-owned view; no UI re-ranking, re-aggregation or duplicate records. */
export function ExternalActivityRows({
    rows,
    search,
}: {
    readonly rows: readonly ExternalActivityRow[];
    readonly search: ExternalActivitySearch;
}) {
    return (
        <ul className="divide-y divide-hairline border-y border-hairline">
            {rows.map((row) => {
                const Icon = row.kind === 'action' ? Activity : Layers;
                const outcome = Object.entries(row.totals.outcomes)
                    .map(([name, count]) => `${outcomeLabel(name)}${row.kind === 'action' ? '' : `: ${String(count)}`}`)
                    .join(' · ');
                return (
                    <li key={row.key}>
                        <Link
                            to="/activity"
                            search={externalRowSearch(row, search)}
                            variant="standalone"
                            className="flex min-w-0 items-center gap-3 rounded-control px-2 py-3 text-text no-underline hover:bg-hover"
                        >
                            <Icon aria-hidden className="size-4 shrink-0 text-text-muted" />
                            <span className="flex min-w-0 flex-1 flex-col gap-1">
                                <span className="flex flex-wrap items-center gap-2 break-words text-sm font-medium">
                                    {row.label}
                                    {row.action === undefined ? null : (
                                        <Badge tone={outcomeTone(row.action.outcome)}>
                                            {outcomeLabel(row.action.outcome)}
                                        </Badge>
                                    )}
                                </span>
                                {row.action?.brief === undefined ? null : (
                                    <span className="line-clamp-2 whitespace-pre-wrap break-words text-sm text-text">
                                        {row.action.brief}
                                    </span>
                                )}
                                <span className="break-words text-xs text-text-muted">
                                    {[
                                        row.action?.agent,
                                        row.action?.taskName ?? row.action?.system,
                                        row.kind === 'action'
                                            ? undefined
                                            : m.external_action_count({ count: row.totals.count }),
                                        row.kind === 'action' ? undefined : outcome,
                                        row.action?.pending ? m.external_commit_pending() : undefined,
                                    ]
                                        .filter(Boolean)
                                        .join(' · ')}
                                </span>
                            </span>
                            <span className="flex shrink-0 flex-col items-end gap-1 text-xs tabular-nums text-text-muted">
                                <span>{m.external_impact_label({ value: impactLabel(row.totals) })}</span>
                                {row.totals.latestAt === undefined ||
                                !Number.isFinite(Date.parse(row.totals.latestAt)) ? null : (
                                    <RelativeTime value={new Date(row.totals.latestAt)} />
                                )}
                            </span>
                            <ChevronRight className="size-4 shrink-0 text-text-muted" aria-hidden />
                        </Link>
                    </li>
                );
            })}
        </ul>
    );
}
