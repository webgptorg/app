import { EngineId } from '@ptbk/protocol';
import { Banner, CodeText, ErrorState, Section, Skeleton, useLocale } from '@ptbk/ui';
import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';

import { m } from '../../../../paraglide/messages';
import type { AdminOrganizationDetail } from '../../../../shared/api/admin-organizations';
import { METERS, type MeterId } from '../../../../shared/metering';
import { useApiClient } from '../../../api/api-client-context';
import { problemCode } from '../../../api/queries';
import { adminOrganizationQuery } from './organization-queries';
import { useBrowser } from '../../../core/browser';
import { Link } from '../../../core/link';
import { Crumb, Page } from '../../shell/page';
import {
    ActiveDay,
    LicenseName,
    LimitState,
    METER_LABELS,
    MeterValue,
    organizationName,
    PlanName,
    PlanSummary,
} from './organization-view';
import { useSession } from '../../session/use-session';

const PROJECT_METERS: readonly MeterId[] = ['agents', 'members'];

function Facts(props: { readonly facts: readonly (readonly [string, ReactNode])[] }) {
    return (
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-[minmax(10rem,max-content)_1fr]">
            {props.facts.map(([label, value]) => (
                <div key={label} className="contents">
                    <dt className="text-sm text-text-muted">{label}</dt>
                    <dd className="min-w-0 text-sm break-words">{value}</dd>
                </div>
            ))}
        </dl>
    );
}

function Overview(props: { readonly detail: AdminOrganizationDetail; readonly now: number }) {
    const formatters = useLocale();
    const session = useSession();
    const { organization, overLimitMode } = props.detail;
    const { license } = organization;
    const facts: (readonly [string, ReactNode])[] = [
        [m.admin_org_id_label(), <CodeText value={organization.orgId} />],
        [m.admin_org_kind_label(), organization.kind === 'personal' ? m.org_personal() : m.admin_org_kind_team()],
        [
            m.admin_org_owners_label(),
            organization.owners.length === 0 ? (
                <span className="text-text-muted">{m.admin_orgs_no_owner()}</span>
            ) : (
                <ul>
                    {organization.owners.map((email) => (
                        <li key={email}>{email}</li>
                    ))}
                </ul>
            ),
        ],
    ];
    if (organization.plan !== null) {
        facts.push([m.admin_org_plan_label(), <PlanName organization={organization} />]);
    } else if (license === null && !session.licenseShown) {
        facts.push([m.admin_org_plan_label(), <PlanSummary organization={organization} />]);
    }
    if (license !== null || session.licenseShown) {
        const notes =
            license?.checkedAt == null
                ? []
                : [m.admin_org_license_checked({ date: formatters.formatDateTime(new Date(license.checkedAt)) })];
        if (license?.coverage != null) {
            notes.push(
                m.admin_org_license_coverage({
                    covered: formatters.formatNumber(license.coverage.engines.covered),
                    used: formatters.formatNumber(license.coverage.engines.used),
                }),
            );
        }
        facts.push([
            m.admin_org_license_label(),
            <span className="flex flex-col gap-0.5">
                <LicenseName organization={organization} />
                {notes.length === 0 ? null : <span className="text-text-muted">{notes.join(' · ')}</span>}
            </span>,
        ]);
    }
    facts.push(
        [m.admin_org_mode_label(), overLimitMode === 'block' ? m.admin_org_mode_block() : m.admin_org_mode_warn()],
        [m.admin_org_active_label(), <ActiveDay day={organization.lastActiveDay} now={props.now} />],
        [m.admin_org_created_label(), formatters.formatDate(new Date(organization.createdAt))],
    );
    return (
        <Section title={m.admin_org_facts_title()}>
            <Facts facts={facts} />
        </Section>
    );
}

function Limit(props: { readonly limit: number | null }) {
    const formatters = useLocale();
    return props.limit === null ? (
        <span className="text-text-muted">{m.admin_org_unlimited()}</span>
    ) : (
        <span className="tabular-nums">{formatters.formatNumber(props.limit)}</span>
    );
}

function Usage(props: { readonly detail: AdminOrganizationDetail }) {
    const { organization, meters } = props.detail;
    return (
        <Section title={m.admin_org_usage_title()} description={m.admin_org_usage_body()}>
            <div className="overflow-x-auto">
                <table className="w-full text-sm">
                    <thead className="text-start text-xs text-text-muted">
                        <tr className="border-b border-hairline">
                            <th scope="col" className="py-2 pe-4 text-start font-medium">
                                {m.admin_org_column_meter()}
                            </th>
                            <th scope="col" className="py-2 pe-4 text-end font-medium">
                                {m.admin_org_column_now()}
                            </th>
                            <th scope="col" className="py-2 pe-4 text-end font-medium">
                                {m.admin_org_column_limit()}
                            </th>
                            <th scope="col" className="py-2 text-end font-medium">
                                {m.admin_org_column_project_limit()}
                            </th>
                        </tr>
                    </thead>
                    <tbody>
                        {METERS.map((meter) => {
                            const summary = organization.meters.find((entry) => entry.meter === meter);
                            const limits = meters.find((entry) => entry.meter === meter)?.limits;
                            return (
                                <tr key={meter} className="border-b border-hairline last:border-0">
                                    <th scope="row" className="py-2 pe-4 text-start font-normal">
                                        {METER_LABELS[meter]()}
                                    </th>
                                    <td className="py-2 pe-4 text-end">
                                        {summary === undefined ? null : (
                                            <MeterValue
                                                value={summary.value}
                                                unreported={summary.unreported}
                                                limit={null}
                                                over={summary.over}
                                            />
                                        )}
                                    </td>
                                    <td className="py-2 pe-4 text-end">
                                        <Limit limit={limits?.org ?? null} />
                                    </td>
                                    <td className="py-2 text-end">
                                        {meter === 'agents' || meter === 'members' ? (
                                            <Limit limit={limits?.project ?? null} />
                                        ) : (
                                            <span className="text-text-muted">–</span>
                                        )}
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        </Section>
    );
}

interface ProjectRow {
    readonly engineId: string;
    readonly label: string | null;
    readonly readings: Partial<
        Record<
            MeterId,
            {
                readonly value: number;
                readonly unreported: number;
                readonly over: boolean;
                readonly limit: number | null;
            }
        >
    >;
}

function projectRows(detail: AdminOrganizationDetail): ProjectRow[] {
    const rows = new Map<string, ProjectRow>();
    for (const { meter, limits, projects } of detail.meters) {
        if (!PROJECT_METERS.includes(meter)) continue;
        for (const project of projects) {
            const row = rows.get(project.engineId) ?? {
                engineId: project.engineId,
                label: project.label,
                readings: {},
            };
            rows.set(project.engineId, {
                ...row,
                readings: { ...row.readings, [meter]: { ...project, limit: limits.project } },
            });
        }
    }
    return [...rows.values()];
}

function Projects(props: { readonly detail: AdminOrganizationDetail }) {
    const rows = projectRows(props.detail);
    return (
        <Section title={m.admin_org_projects_title()}>
            {rows.length === 0 ? (
                <p className="text-sm text-text-muted">{m.admin_org_projects_empty()}</p>
            ) : (
                <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                        <thead className="text-xs text-text-muted">
                            <tr className="border-b border-hairline">
                                <th scope="col" className="py-2 pe-4 text-start font-medium">
                                    {m.admin_org_project_column()}
                                </th>
                                {PROJECT_METERS.map((meter) => (
                                    <th key={meter} scope="col" className="py-2 ps-3 text-end font-medium">
                                        {METER_LABELS[meter]()}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((row) => (
                                <tr key={row.engineId} className="border-b border-hairline last:border-0">
                                    <th scope="row" className="w-full py-2 pe-4 text-start font-normal break-words">
                                        {EngineId.safeParse(row.engineId).success ? (
                                            <Link
                                                to="/admin/engines/$engineId"
                                                params={{ engineId: row.engineId }}
                                                variant="standalone"
                                                className="block"
                                            >
                                                {row.label ?? m.admin_org_project_unnamed()}
                                            </Link>
                                        ) : (
                                            (row.label ?? m.admin_org_project_unnamed())
                                        )}
                                    </th>
                                    {PROJECT_METERS.map((meter) => {
                                        const reading = row.readings[meter];
                                        return (
                                            <td key={meter} className="py-2 ps-3 text-end whitespace-nowrap">
                                                {reading === undefined ? null : (
                                                    <MeterValue
                                                        value={reading.value}
                                                        unreported={reading.unreported}
                                                        limit={reading.limit}
                                                        over={reading.over}
                                                    />
                                                )}
                                            </td>
                                        );
                                    })}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </Section>
    );
}

function History(props: { readonly detail: AdminOrganizationDetail }) {
    const formatters = useLocale();
    const days = [...new Set(props.detail.history.map((row) => row.day))].sort().reverse();
    // Within 31 days the year says nothing, and without it the table fits a phone.
    const dayFormat = new Intl.DateTimeFormat(formatters.locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });
    const reading = (day: string, meter: MeterId) =>
        props.detail.history.find((row) => row.day === day && row.meter === meter);
    return (
        <Section title={m.admin_org_history_title()} description={m.admin_org_history_body()}>
            {days.length === 0 ? (
                <p className="text-sm text-text-muted">{m.admin_org_history_empty()}</p>
            ) : (
                <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                        <thead className="text-xs text-text-muted">
                            <tr className="border-b border-hairline">
                                <th scope="col" className="py-2 pe-4 text-start font-medium">
                                    {m.admin_org_column_day()}
                                </th>
                                {METERS.map((meter) => (
                                    <th key={meter} scope="col" className="py-2 ps-3 text-end font-medium">
                                        {METER_LABELS[meter]()}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {days.map((day) => (
                                <tr key={day} className="border-b border-hairline last:border-0">
                                    <th
                                        scope="row"
                                        className="py-1.5 pe-4 text-start font-normal whitespace-nowrap tabular-nums"
                                    >
                                        {dayFormat.format(new Date(`${day}T12:00:00Z`))}
                                    </th>
                                    {METERS.map((meter) => {
                                        const row = reading(day, meter);
                                        return (
                                            <td
                                                key={meter}
                                                className="py-1.5 ps-3 text-end whitespace-nowrap tabular-nums"
                                            >
                                                {row === undefined ? (
                                                    <span className="text-text-muted">–</span>
                                                ) : (
                                                    <>
                                                        {formatters.formatNumber(row.value)}
                                                        {row.peak > row.value ? (
                                                            <span className="ms-1 text-xs text-text-muted max-sm:hidden">
                                                                {m.admin_org_peak({
                                                                    peak: formatters.formatNumber(row.peak),
                                                                })}
                                                            </span>
                                                        ) : null}
                                                    </>
                                                )}
                                            </td>
                                        );
                                    })}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </Section>
    );
}

/** `/admin/organizations/$orgId` (D-44): one organization's readings against its limits, and its last 31 days. */
export function AdminOrganizationPage(props: { readonly orgId: string }) {
    const api = useApiClient();
    const browser = useBrowser();
    const [now] = useState(() => browser.now());
    const detail = useQuery(adminOrganizationQuery(api, props.orgId));
    const breadcrumbs = [
        <Crumb key="admin" to="/admin">
            {m.admin_title()}
        </Crumb>,
        <Crumb key="organizations" to="/admin/organizations">
            {m.admin_orgs_title()}
        </Crumb>,
    ];

    if (problemCode(detail.error) === 'not-found') {
        return (
            <Page title={m.admin_org_title()} breadcrumbs={breadcrumbs}>
                <Banner tone="warning">{m.admin_org_not_found()}</Banner>
            </Page>
        );
    }
    if (detail.isError) {
        return (
            <Page title={m.admin_org_title()} breadcrumbs={breadcrumbs}>
                <ErrorState
                    message={m.admin_org_load_failed()}
                    retrying={detail.isFetching}
                    onRetry={() => {
                        void detail.refetch();
                    }}
                />
            </Page>
        );
    }
    if (detail.data === undefined) {
        return (
            <Page title={m.admin_org_title()} breadcrumbs={breadcrumbs}>
                <Skeleton className="h-40" />
            </Page>
        );
    }
    return (
        <Page
            title={organizationName(detail.data.organization)}
            breadcrumbs={breadcrumbs}
            actions={<LimitState organization={detail.data.organization} />}
        >
            <div className="flex flex-col gap-8">
                <Overview detail={detail.data} now={now} />
                <Usage detail={detail.data} />
                <Projects detail={detail.data} />
                <History detail={detail.data} />
            </div>
        </Page>
    );
}
