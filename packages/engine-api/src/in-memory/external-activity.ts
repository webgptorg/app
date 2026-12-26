import type {
    ExternalActionDetail,
    ExternalActivityRow,
    ExternalActivityTotals,
    ExternalActivityView,
} from '../capabilities/external-activity';
import type { Handlers } from './kit';
import { notFound, ok } from './kit';

/** A deterministic fake for the actual read-only audit log. Real engines own all aggregation and ordering. */
function totals(
    records: readonly ExternalActionDetail[],
    now: string,
    unfiltered = records.length,
): ExternalActivityTotals {
    const known = records.filter(({ summary }) => summary.impact !== undefined);
    const sum = (scores: number[]) => {
        if (scores.length === 0) return undefined;
        const max = Math.max(...scores);
        return max + Math.log10(scores.reduce((total, score) => total + 10 ** (score - max), 0));
    };
    const impact = sum(known.map(({ summary }) => summary.impact ?? 0));
    const priority = sum(
        known.flatMap(({ summary }) =>
            summary.at === undefined
                ? []
                : [(summary.impact ?? 0) - Math.max(0, Date.parse(now) - Date.parse(summary.at)) / (30 * 86_400_000)],
        ),
    );
    const latestAt = records
        .flatMap(({ summary }) => (summary.at === undefined ? [] : [summary.at]))
        .sort((a, b) => Date.parse(b) - Date.parse(a))[0];
    const outcomes: Record<string, number> = Object.fromEntries(
        [...new Set(records.map(({ summary }) => summary.outcome))].map((outcome) => [
            outcome,
            records.filter(({ summary }) => summary.outcome === outcome).length,
        ]),
    );
    return {
        count: records.length,
        known: known.length,
        unknown: records.length - known.length,
        ...(impact === undefined ? {} : { impact }),
        ...(priority === undefined ? {} : { priority }),
        ...(latestAt === undefined ? {} : { latestAt }),
        incomplete: known.length !== records.length,
        outcomes,
        unfiltered,
        filtered: unfiltered !== records.length,
        display: impact === undefined ? (records.length ? 'unknown' : 'none') : String(Number(impact.toFixed(2))),
    };
}

const agentKey = ({ summary }: ExternalActionDetail) =>
    summary.system ? 'engine' : (summary.agent ?? 'unknown').toLowerCase().replace(/^@/u, '');

export const EXTERNAL_ACTIVITY_HANDLERS: Pick<Handlers, 'listExternalActivity' | 'getExternalAction'> = {
    listExternalActivity: ({ query }, ctx) => {
        const now = ctx.now();
        const { grouping, sort, agent, task, batch, outcome, offset, limit } = query;
        const showAll = query.showAll === 'true';
        const scope = ctx.state.externalActions.filter(
            (action) =>
                (agent === undefined || agentKey(action) === agent) &&
                (task === undefined || action.summary.task === task) &&
                (batch === undefined || action.summary.group === batch),
        );
        const selected = scope.filter(({ summary }) => outcome === undefined || summary.outcome === outcome);
        const level: ExternalActivityView['level'] =
            batch !== undefined || grouping === 'ungrouped'
                ? 'actions'
                : grouping === 'agent' && agent === undefined
                  ? 'agents'
                  : (grouping === 'agent' && task === undefined) || (grouping === 'task' && task === undefined)
                    ? 'tasks'
                    : 'mixed';
        const groups = new Map<string, ExternalActionDetail[]>();
        const rows: ExternalActivityRow[] = [];
        const groupKey = (action: ExternalActionDetail) =>
            level === 'agents'
                ? agentKey(action)
                : level === 'tasks'
                  ? action.summary.task
                  : level === 'mixed'
                    ? action.summary.group
                    : undefined;
        for (const action of selected) {
            const group = groupKey(action);
            if (group === undefined) {
                rows.push({
                    key: `action:${action.summary.path}`,
                    kind: 'action',
                    label: [action.summary.operation, action.summary.service, action.summary.target]
                        .filter(Boolean)
                        .join(' · '),
                    action: action.summary,
                    totals: totals([action], now),
                });
            } else {
                const items = groups.get(group) ?? [];
                items.push(action);
                groups.set(group, items);
            }
        }
        for (const [key, items] of groups) {
            const kind = level === 'agents' ? 'agent' : level === 'tasks' ? 'task' : 'batch';
            rows.push({
                key: `${kind}:${key}`,
                kind,
                label: key,
                [kind]: key,
                totals: totals(items, now, scope.filter((action) => groupKey(action) === key).length),
            });
        }
        const cutoff = agent === undefined && task === undefined && batch === undefined && !showAll ? 1 : undefined;
        const visible = rows.filter(
            (row) =>
                cutoff === undefined ||
                (row.totals.outcomes['planned'] ?? 0) > 0 ||
                (row.totals.outcomes['in-progress'] ?? 0) > 0 ||
                row.totals.unknown > 0 ||
                (row.totals.impact ?? -1) >= cutoff,
        );
        const score = (row: ExternalActivityRow) =>
            sort === 'smart' ? row.totals.priority : sort === 'impact' ? row.totals.impact : undefined;
        visible.sort(
            (a, b) =>
                (score(b) ?? -Infinity) - (score(a) ?? -Infinity) ||
                Date.parse(b.totals.latestAt ?? '') - Date.parse(a.totals.latestAt ?? '') ||
                a.key.localeCompare(b.key),
        );
        const path: ExternalActivityView['path'] = [
            ...(agent === undefined ? [] : [{ kind: 'agent' as const, scope: agent, label: agent }]),
            ...(task === undefined ? [] : [{ kind: 'task' as const, scope: task, label: task }]),
            ...(batch === undefined ? [] : [{ kind: 'batch' as const, scope: batch, label: batch }]),
        ];
        return ok({
            grouping,
            sort,
            showAll,
            ...(outcome === undefined ? {} : { outcome }),
            path,
            level,
            rows: visible.slice(offset, offset + limit),
            totalRows: visible.length,
            hidden: rows.length - visible.length,
            ...(cutoff === undefined ? {} : { cutoff }),
            totals: totals(selected, now, scope.length),
            generatedAt: now,
        });
    },
    getExternalAction: ({ query }, ctx) => {
        const record = ctx.state.externalActions.find(({ summary }) => summary.path === query.path);
        return record === undefined ? notFound('external action') : ok(record);
    },
};
