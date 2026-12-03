import { Button, createDataTableColumnHelper, DataTable, FilterBar, filterField, Select } from '@ptbk/ui';
import type { DataTableColumnDef } from '@ptbk/ui';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';

import { m } from '../../../../paraglide/messages';
import {
    ADMIN_ORGANIZATIONS_SEARCH_MAX,
    type AdminOrganization,
    type AdminOrganizationListQuery,
    type AdminOrganizationSort,
} from '../../../../shared/api/admin-organizations';
import { useApiClient } from '../../../api/api-client-context';
import { adminOrganizationsQuery } from './organization-queries';
import { useBrowser } from '../../../core/browser';
import { Link } from '../../../core/link';
import { Page } from '../../shell/page';
import { ActiveDay, LimitState, meterOf, MeterValue, organizationName, PlanSummary } from './organization-view';

/** The list's view in the URL, so a filtered list can be shared; `attention` and the first page are the defaults. */
export interface AdminOrganizationsSearch {
    readonly q?: string;
    readonly over?: 1;
    readonly sort?: Exclude<AdminOrganizationSort, 'attention'>;
    readonly cursor?: string;
}

const SEARCH_DELAY_MS = 300;
const NO_ORGANIZATIONS: readonly AdminOrganization[] = [];
const columns = createDataTableColumnHelper<AdminOrganization>();

const SORT_LABELS: Readonly<Record<AdminOrganizationSort, () => string>> = {
    attention: () => m.admin_orgs_sort_attention(),
    name: () => m.admin_orgs_sort_name(),
    activity: () => m.admin_orgs_sort_activity(),
    created: () => m.admin_orgs_sort_created(),
};

/** A new view always starts on the first page. */
function view(q: string | undefined, over: boolean, sort: AdminOrganizationsSearch['sort']): AdminOrganizationsSearch {
    return {
        ...(q === undefined || q === '' ? {} : { q }),
        ...(over ? { over: 1 as const } : {}),
        ...(sort === undefined ? {} : { sort }),
    };
}

function listQuery(search: AdminOrganizationsSearch): AdminOrganizationListQuery {
    return {
        ...(search.q === undefined ? {} : { search: search.q }),
        ...(search.over === 1 ? { filter: 'over-limit' as const } : {}),
        ...(search.sort === undefined ? {} : { sort: search.sort }),
        ...(search.cursor === undefined ? {} : { cursor: search.cursor }),
    };
}

function Owners(props: { readonly owners: readonly string[] }) {
    const [first, ...rest] = props.owners;
    if (first === undefined) return <span className="text-text-muted">{m.admin_orgs_no_owner()}</span>;
    return (
        <span className="flex min-w-0 items-center gap-1.5" title={props.owners.join(', ')}>
            <span className="min-w-0 truncate">{first}</span>
            {rest.length === 0 ? null : (
                <span className="shrink-0 text-xs text-text-muted">
                    {m.admin_orgs_more_owners({ count: String(rest.length) })}
                </span>
            )}
        </span>
    );
}

function useColumns(now: number): DataTableColumnDef<AdminOrganization>[] {
    return useMemo(() => {
        const meter = (id: 'projects' | 'people' | 'agents', header: () => string, priority: number) =>
            columns.display({
                id,
                header: header(),
                enableSorting: false,
                meta: { numeric: true, priority },
                cell: ({ row }) => {
                    const summary = meterOf(row.original, id);
                    return summary === undefined ? null : <MeterValue {...summary} label={header()} />;
                },
            });
        return [
            columns.accessor('name', {
                header: m.admin_orgs_column_org(),
                enableSorting: false,
                enableHiding: false,
                meta: { priority: 0, grow: true },
                cell: ({ row }) => (
                    <Link
                        to="/admin/organizations/$orgId"
                        params={{ orgId: row.original.orgId }}
                        variant="standalone"
                        className="block min-w-0 truncate font-medium"
                        title={organizationName(row.original)}
                    >
                        {organizationName(row.original)}
                    </Link>
                ),
            }),
            columns.accessor('owners', {
                header: m.admin_orgs_column_owners(),
                enableSorting: false,
                meta: { priority: 2 },
                cell: ({ row }) => <Owners owners={row.original.owners} />,
            }),
            columns.display({
                id: 'plan',
                header: m.admin_orgs_column_plan(),
                enableSorting: false,
                meta: { priority: 3 },
                cell: ({ row }) => <PlanSummary organization={row.original} />,
            }),
            meter('projects', () => m.admin_org_meter_projects(), 4),
            meter('people', () => m.admin_org_meter_people(), 5),
            meter('agents', () => m.admin_org_meter_agents(), 6),
            columns.accessor('lastActiveDay', {
                header: m.admin_orgs_column_active(),
                enableSorting: false,
                meta: { numeric: true, priority: 7, hideOnCard: true },
                cell: ({ row }) => <ActiveDay day={row.original.lastActiveDay} now={now} />,
            }),
            columns.display({
                id: 'state',
                header: m.admin_orgs_column_state(),
                enableSorting: false,
                meta: { priority: 1, trailing: true },
                cell: ({ row }) => <LimitState organization={row.original} />,
            }),
        ];
    }, [now]);
}

/**
 * `/admin/organizations` (D-44): who is over a limit, for sales. The server searches, filters, sorts and pages; the
 * search box waits for a pause in typing so each keystroke does not reload the list.
 */
export function AdminOrganizationsPage(props: {
    readonly search: AdminOrganizationsSearch;
    readonly onSearchChange: (search: AdminOrganizationsSearch) => void;
}) {
    const { search, onSearchChange } = props;
    const api = useApiClient();
    const browser = useBrowser();
    const [now] = useState(() => browser.now());
    const [typed, setTyped] = useState(search.q ?? '');
    const list = useQuery({ ...adminOrganizationsQuery(api, listQuery(search)), placeholderData: keepPreviousData });
    const tableColumns = useColumns(now);

    useEffect(() => {
        const q = typed.trim();
        if (q === (search.q ?? '')) return;
        const timer = setTimeout(() => {
            onSearchChange(view(q, search.over === 1, search.sort));
        }, SEARCH_DELAY_MS);
        return () => {
            clearTimeout(timer);
        };
    }, [typed, search, onSearchChange]);

    const filtered = search.q !== undefined || search.over === 1;
    const clear = () => {
        setTyped('');
        onSearchChange(view(undefined, false, search.sort));
    };
    const limitsField = filterField.enum({
        id: 'limits',
        label: m.admin_orgs_filter_limits(),
        options: [{ value: 'over', label: m.admin_orgs_filter_over() }],
        value: search.over === 1 ? 'over' : undefined,
        onChange: (value) => {
            onSearchChange(view(search.q, value !== undefined, search.sort));
        },
    });

    return (
        <Page title={m.admin_orgs_title()} description={m.admin_orgs_body()}>
            <DataTable<AdminOrganization>
                caption={m.admin_orgs_title()}
                columns={tableColumns}
                data={list.data?.organizations ?? NO_ORGANIZATIONS}
                getRowId={(row) => row.orgId}
                getRowLabel={organizationName}
                toolbar={() => (
                    <div className="flex flex-wrap items-start gap-2">
                        <div className="min-w-0 flex-1 basis-64">
                            <FilterBar
                                label={m.admin_orgs_filters()}
                                search={{
                                    label: m.admin_orgs_search(),
                                    placeholder: m.admin_orgs_search_placeholder(),
                                    value: typed,
                                    onChange: setTyped,
                                    maxLength: ADMIN_ORGANIZATIONS_SEARCH_MAX,
                                }}
                                fields={[limitsField]}
                                onClear={clear}
                            />
                        </div>
                        <div className="w-48 shrink-0">
                            <Select
                                aria-label={m.admin_orgs_sort_label()}
                                value={search.sort ?? 'attention'}
                                onChange={(event) => {
                                    const sort = event.target.value as AdminOrganizationSort;
                                    onSearchChange(
                                        view(search.q, search.over === 1, sort === 'attention' ? undefined : sort),
                                    );
                                }}
                            >
                                {(Object.keys(SORT_LABELS) as AdminOrganizationSort[]).map((sort) => (
                                    <option key={sort} value={sort}>
                                        {SORT_LABELS[sort]()}
                                    </option>
                                ))}
                            </Select>
                        </div>
                    </div>
                )}
                {...(list.data === undefined
                    ? {}
                    : {
                          page: {
                              previousCursor: list.data.previousCursor,
                              nextCursor: list.data.nextCursor,
                              total: list.data.total,
                          },
                      })}
                onPageChange={(cursor) => {
                    onSearchChange({ ...search, cursor });
                }}
                loading={list.isPending}
                fetching={list.isFetching && !list.isPending}
                {...(list.isError
                    ? {
                          error: {
                              message: m.admin_orgs_load_failed(),
                              onRetry: () => void list.refetch(),
                              retrying: list.isFetching,
                          },
                      }
                    : {})}
                empty={
                    filtered
                        ? {
                              title: m.admin_orgs_no_results(),
                              description: m.admin_orgs_no_results_body(),
                              action: <Button onClick={clear}>{m.admin_orgs_clear()}</Button>,
                          }
                        : { title: m.admin_orgs_empty_title() }
                }
                skeletonRows={5}
            />
        </Page>
    );
}
