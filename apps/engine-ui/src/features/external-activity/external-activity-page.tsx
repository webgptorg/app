import {
    ExternalActivityGrouping,
    ExternalActivityOutcome,
    ExternalActivitySort,
    KNOWN_CAPABILITIES,
} from '@ptbk/engine-api';
import { Badge, Button, EmptyState, ErrorState, Skeleton } from '@ptbk/ui';
import { useQuery } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { Activity } from 'lucide-react';

import { useEngineApi } from '../../app/engine-api-context';
import { ButtonLink, Link } from '../../app/link';
import { useAllows } from '../../app/registry/use-visible-features';
import { m } from '../../paraglide/messages';
import { Page } from '../shell/page';
import { LinkedDecisions } from '../decisions/linked-decisions';
import { externalActionDetailQueryOptions, externalActivityQueryOptions } from './external-activity-queries';
import { ExternalActivityRows, impactLabel, outcomeLabel, outcomeTone } from './external-activity-rows';
import { EXTERNAL_ACTIVITY_PAGE_SIZE, externalActivityParams } from './external-activity-search';
import type { ExternalActivitySearch } from './external-activity-search';

const route = getRouteApi('/activity');
const SELECT = 'rounded-control border border-hairline bg-surface px-2 py-1.5 text-sm text-text';

/** Empty history is prospective, not proof that no external work occurred before capture was enabled. */
export function ExternalActivityEmpty({ hidden = 0 }: { readonly hidden?: number }) {
    return (
        <EmptyState
            variant="inline"
            icon={<Activity aria-hidden />}
            title={hidden ? m.external_hidden_empty() : m.external_empty()}
            description={hidden ? m.external_hidden({ count: hidden }) : m.external_empty_body()}
        />
    );
}

export function ExternalActivityPage() {
    const search = route.useSearch();
    return (
        <Page title={m.nav_activity()} description={m.external_intro()}>
            {search.record === undefined ? (
                <ActivityList search={search} />
            ) : (
                <ActionDetail search={search} path={search.record} />
            )}
        </Page>
    );
}

function ActivityList({ search }: { readonly search: ExternalActivitySearch }) {
    const navigate = route.useNavigate();
    const cards = useAllows({ capability: KNOWN_CAPABILITIES.externalActivityCards });
    const params = externalActivityParams(search, cards);
    const query = useQuery(externalActivityQueryOptions(useEngineApi(), params));
    const change = (patch: Partial<ExternalActivitySearch>) => {
        void navigate({ search: (previous) => ({ ...previous, offset: undefined, ...patch }) });
    };
    const data = query.data;
    const offset = search.offset ?? 0;
    return (
        <>
            <div className="flex flex-wrap items-end gap-3">
                <label className="flex flex-col gap-1 text-xs text-text-muted">
                    {m.external_view()}
                    <select
                        className={SELECT}
                        value={search.grouping ?? 'default'}
                        onChange={(event) => {
                            change({
                                grouping: ExternalActivityGrouping.parse(event.target.value),
                                agent: undefined,
                                task: undefined,
                                batch: undefined,
                            });
                        }}
                    >
                        <option value="default">{m.external_view_default()}</option>
                        <option value="ungrouped">{m.external_view_ungrouped()}</option>
                        <option value="task">{m.external_view_task()}</option>
                        <option value="agent">{m.external_view_agent()}</option>
                    </select>
                </label>
                <label className="flex flex-col gap-1 text-xs text-text-muted">
                    {m.external_sort()}
                    <select
                        className={SELECT}
                        value={search.sort ?? 'smart'}
                        onChange={(event) => {
                            change({ sort: ExternalActivitySort.parse(event.target.value) });
                        }}
                    >
                        <option value="smart">{m.external_sort_smart()}</option>
                        <option value="time">{m.external_sort_time()}</option>
                        <option value="impact">{m.external_sort_impact()}</option>
                    </select>
                </label>
                <label className="flex flex-col gap-1 text-xs text-text-muted">
                    {m.external_outcome()}
                    <select
                        className={SELECT}
                        value={params.outcome ?? ''}
                        onChange={(event) => {
                            change({
                                outcome:
                                    event.target.value === ''
                                        ? undefined
                                        : ExternalActivityOutcome.parse(event.target.value),
                            });
                        }}
                    >
                        <option value="">{m.activity_area_all()}</option>
                        {ExternalActivityOutcome.options
                            .filter((outcome) => cards || (outcome !== 'planned' && outcome !== 'in-progress'))
                            .map((outcome) => (
                                <option key={outcome} value={outcome}>
                                    {outcomeLabel(outcome)}
                                </option>
                            ))}
                    </select>
                </label>
                <label className="flex min-h-9 items-center gap-2 text-sm">
                    <input
                        type="checkbox"
                        checked={search.showAll ?? false}
                        onChange={(event) => {
                            change({ showAll: event.target.checked || undefined });
                        }}
                    />
                    {m.external_show_all()}
                </label>
            </div>
            {data !== undefined && data.path.length > 0 ? (
                <nav aria-label={m.breadcrumbs()} className="flex flex-wrap items-center gap-2 text-sm">
                    <Link
                        to="/activity"
                        search={{ ...search, agent: undefined, task: undefined, batch: undefined, offset: undefined }}
                    >
                        {m.nav_activity()}
                    </Link>
                    {data.path.map(({ kind, scope, label }) => (
                        <span key={kind} className="flex min-w-0 items-center gap-2">
                            /{' '}
                            <Link
                                to="/activity"
                                search={{
                                    ...search,
                                    offset: undefined,
                                    ...(kind === 'agent'
                                        ? { agent: scope, task: undefined, batch: undefined }
                                        : kind === 'task'
                                          ? { task: scope, batch: undefined }
                                          : { batch: scope }),
                                }}
                            >
                                {label}
                            </Link>
                        </span>
                    ))}
                </nav>
            ) : null}
            {query.isError ? (
                <ErrorState
                    message={m.activity_failed()}
                    onRetry={() => {
                        void query.refetch();
                    }}
                    retrying={query.isFetching}
                />
            ) : data === undefined ? (
                <Skeleton shape="block" className="h-40 w-full" />
            ) : (
                <>
                    <div className="flex flex-wrap items-center gap-4 text-sm text-text-muted" aria-live="polite">
                        <span>{m.external_action_count({ count: data.totals.count })}</span>
                        <span>{m.external_impact_label({ value: impactLabel(data.totals) })}</span>
                        {data.totals.filtered ? (
                            <span>{m.external_filtered({ count: data.totals.unfiltered })}</span>
                        ) : null}
                        {data.hidden ? <span>{m.external_hidden({ count: data.hidden })}</span> : null}
                    </div>
                    {data.rows.length === 0 ? (
                        <ExternalActivityEmpty hidden={data.hidden} />
                    ) : (
                        <ExternalActivityRows rows={data.rows} search={search} />
                    )}
                    {offset > 0 || data.totalRows > EXTERNAL_ACTIVITY_PAGE_SIZE ? (
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <Button
                                size="sm"
                                disabled={offset === 0}
                                onClick={() => {
                                    change({ offset: Math.max(0, offset - EXTERNAL_ACTIVITY_PAGE_SIZE) });
                                }}
                            >
                                {m.external_previous()}
                            </Button>
                            <span className="text-xs tabular-nums text-text-muted">
                                {m.external_page_range({
                                    from: Math.min(offset + 1, data.totalRows),
                                    to: Math.min(offset + data.rows.length, data.totalRows),
                                    total: data.totalRows,
                                })}
                            </span>
                            <Button
                                size="sm"
                                disabled={offset + EXTERNAL_ACTIVITY_PAGE_SIZE >= data.totalRows}
                                onClick={() => {
                                    change({ offset: offset + EXTERNAL_ACTIVITY_PAGE_SIZE });
                                }}
                            >
                                {m.external_next()}
                            </Button>
                        </div>
                    ) : null}
                </>
            )}
        </>
    );
}

function ActionDetail({ search, path }: { readonly search: ExternalActivitySearch; readonly path: string }) {
    const query = useQuery(externalActionDetailQueryOptions(useEngineApi(), path));
    const data = query.data;
    const tasksVisible = useAllows({ permission: 'tasks.read' });
    return (
        <>
            <div>
                <ButtonLink to="/activity" search={{ ...search, record: undefined }} variant="ghost" size="sm">
                    {m.external_back()}
                </ButtonLink>
            </div>
            {query.isError ? (
                <ErrorState
                    message={m.activity_failed()}
                    onRetry={() => {
                        void query.refetch();
                    }}
                    retrying={query.isFetching}
                />
            ) : data === undefined ? (
                <Skeleton shape="block" className="h-40 w-full" />
            ) : (
                <div className="flex min-w-0 flex-col gap-4">
                    <div className="flex flex-wrap items-center gap-3">
                        <h2 className="break-words text-lg font-semibold">{data.summary.operation}</h2>
                        <Badge tone={outcomeTone(data.summary.outcome)}>{outcomeLabel(data.summary.outcome)}</Badge>
                    </div>
                    <section
                        className="flex min-w-0 flex-col gap-3 rounded-control border border-hairline p-4"
                        aria-label={m.external_intent()}
                    >
                        <h3 className="text-sm font-semibold">{m.external_intent()}</h3>
                        {data.brief === undefined ? (
                            <p className="text-sm text-text-muted">{m.external_legacy_brief()}</p>
                        ) : (
                            <p className="whitespace-pre-wrap [overflow-wrap:anywhere] text-sm">{data.brief}</p>
                        )}
                        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                            {data.summary.service === undefined ? null : (
                                <>
                                    <dt className="text-text-muted">{m.external_destination()}</dt>
                                    <dd className="break-words">{data.summary.service}</dd>
                                </>
                            )}
                            {data.summary.account === undefined ? null : (
                                <>
                                    <dt className="text-text-muted">{m.external_account()}</dt>
                                    <dd className="break-words">{data.summary.account}</dd>
                                </>
                            )}
                            {data.summary.target === undefined ? null : (
                                <>
                                    <dt className="text-text-muted">{m.external_target()}</dt>
                                    <dd className="break-words">{data.summary.target}</dd>
                                </>
                            )}
                        </dl>
                        {data.intendedContent === undefined ? null : (
                            <div className="flex flex-col gap-1">
                                <h4 className="text-xs font-medium text-text-muted">{m.external_intended_content()}</h4>
                                <pre className="whitespace-pre-wrap [overflow-wrap:anywhere] text-sm">
                                    {data.intendedContent}
                                </pre>
                            </div>
                        )}
                    </section>
                    <p className="break-words text-sm text-text-muted">
                        {[
                            data.summary.agent,
                            data.summary.impact === undefined
                                ? m.external_impact_unknown()
                                : m.external_impact_label({ value: String(data.summary.impact) }),
                            data.summary.pending ? m.external_commit_pending() : undefined,
                        ]
                            .filter(Boolean)
                            .join(' · ')}
                    </p>
                    {tasksVisible && data.links.taskId !== undefined ? (
                        <Link to="/tasks/$taskId" params={{ taskId: data.links.taskId }}>
                            {data.summary.taskName ?? m.external_open_task()}
                        </Link>
                    ) : null}
                    {data.summary.id ? <LinkedDecisions activity={data.summary.id} /> : null}
                    {data.links.receipt === undefined ? null : (
                        <a
                            className="break-all text-sm underline"
                            href={data.links.receipt}
                            target="_blank"
                            rel="noreferrer noopener"
                        >
                            {m.external_receipt()}
                        </a>
                    )}
                    {data.impactReason === undefined ? null : (
                        <p className="whitespace-pre-wrap break-words text-sm">
                            <strong>{m.external_impact_reason()}</strong> {data.impactReason}
                        </p>
                    )}
                    {data.brief === undefined && data.execution === undefined ? null : (
                        <section className="flex min-w-0 flex-col gap-2" aria-label={m.external_execution()}>
                            <h3 className="text-sm font-semibold">{m.external_execution()}</h3>
                            {data.execution ? (
                                <pre className="max-w-full whitespace-pre-wrap [overflow-wrap:anywhere] rounded-control border border-hairline p-3 text-xs">
                                    {data.execution}
                                </pre>
                            ) : (
                                <p className="text-sm text-text-muted">{m.external_execution_empty()}</p>
                            )}
                        </section>
                    )}
                    {data.brief === undefined ? (
                        <pre className="max-w-full whitespace-pre-wrap [overflow-wrap:anywhere] rounded-control border border-hairline p-4 text-sm">
                            {data.content}
                        </pre>
                    ) : (
                        <details className="min-w-0 text-sm">
                            <summary className="cursor-pointer text-text-muted">{m.external_raw_record()}</summary>
                            <pre className="mt-2 max-w-full whitespace-pre-wrap [overflow-wrap:anywhere] rounded-control border border-hairline p-4 text-xs">
                                {data.content}
                            </pre>
                        </details>
                    )}
                </div>
            )}
        </>
    );
}
