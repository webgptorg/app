import { Badge, StatusPill, useLocale as useFormatters } from '@ptbk/ui';
import { TrendingDown } from 'lucide-react';

import { m } from '../../../../paraglide/messages';
import type { AdminMeterSummary, AdminOrganization } from '../../../../shared/api/admin-organizations';
import type { MeterId } from '../../../../shared/metering';
import { useLocale } from '../../../i18n/locale';
import { useSession } from '../../session/use-session';
import { licenseBadge } from '../../licensing/license-name';

const DAY_MS = 24 * 60 * 60 * 1000;

export const METER_LABELS: Readonly<Record<MeterId, () => string>> = {
    projects: () => m.admin_org_meter_projects(),
    agents: () => m.admin_org_meter_agents(),
    members: () => m.admin_org_meter_members(),
    people: () => m.admin_org_meter_people(),
};

export function organizationName(organization: Pick<AdminOrganization, 'name' | 'kind'>): string {
    if (organization.name !== null) return organization.name;
    return organization.kind === 'personal' ? m.org_personal() : m.admin_billing_unnamed();
}

export function meterOf(organization: AdminOrganization, meter: MeterId): AdminMeterSummary | undefined {
    return organization.meters.find((summary) => summary.meter === meter);
}

/** "3 / 5", red past the limit; a trailing "+" where unreported projects make the count a lower bound. */
export function MeterValue(props: {
    /** Shown on a phone's card, where no column header names the count. */
    readonly label?: string;
    readonly value: number;
    readonly unreported: number;
    readonly limit: number | null;
    readonly over: boolean;
}) {
    const formatters = useFormatters();
    const value = `${formatters.formatNumber(props.value)}${props.unreported > 0 ? '+' : ''}`;
    const limit = props.limit === null ? null : formatters.formatNumber(props.limit);
    const spoken = `${limit === null ? value : m.admin_orgs_of_limit({ value, limit })}${props.over ? `, ${m.admin_orgs_over_sr()}` : ''}`;
    return (
        <span
            className={props.over ? 'font-medium text-danger tabular-nums' : 'tabular-nums'}
            {...(props.unreported > 0 ? { title: m.admin_orgs_unreported() } : {})}
        >
            <span aria-hidden="true">
                {props.label === undefined ? null : (
                    <span className="text-text-muted md:hidden">{`${props.label} `}</span>
                )}
                {value}
                {limit === null ? null : <span className="text-text-muted"> / {limit}</span>}
            </span>
            <span className="sr-only">{spoken}</span>
        </span>
    );
}

/** The UTC day the server names, as a reader thinks of it: today, yesterday, or the date. */
export function ActiveDay(props: { readonly day: string | null; readonly now: number }) {
    const formatters = useFormatters();
    if (props.day === null) return <span className="text-text-muted">{m.admin_orgs_never()}</span>;
    const today = new Date(props.now).toISOString().slice(0, 10);
    const yesterday = new Date(props.now - DAY_MS).toISOString().slice(0, 10);
    if (props.day === today) return <span>{m.admin_orgs_today()}</span>;
    if (props.day === yesterday) return <span>{m.admin_orgs_yesterday()}</span>;
    return <span className="tabular-nums">{formatters.formatDate(new Date(`${props.day}T12:00:00Z`))}</span>;
}

/** The plan the billing adapter names; null where it names none per organization (billing off or website). */
export function PlanName(props: { readonly organization: AdminOrganization }) {
    const { locale } = useLocale();
    const { plan } = props.organization;
    if (plan === null) return null;
    return <span>{plan.name === null ? m.billing_plan_none() : plan.name[locale]}</span>;
}

/** The cached licence's name and state; null where licences are not read at all. */
export function LicenseName(props: { readonly organization: AdminOrganization }) {
    const session = useSession();
    const { locale } = useLocale();
    const { license } = props.organization;
    if (license === null) {
        return session.licenseShown ? (
            <span className="text-text-muted">{m.admin_orgs_license_unchecked()}</span>
        ) : null;
    }
    const badge = licenseBadge(license, locale);
    if (badge === null) return <span className="text-text-muted">{m.license_plan_none()}</span>;
    return (
        <span className="inline-flex items-center gap-1.5">
            {badge.name}
            {badge.state === null ? null : <StatusPill tone={badge.state.tone}>{badge.state.label}</StatusPill>}
        </span>
    );
}

/** What the organization holds: its plan, its licence, or, with neither, that billing is off. */
export function PlanSummary(props: { readonly organization: AdminOrganization }) {
    const session = useSession();
    const { plan, license } = props.organization;
    if (plan === null && license === null && !session.licenseShown) {
        return <span className="text-text-muted">{m.admin_orgs_plan_fixed()}</span>;
    }
    return (
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <PlanName organization={props.organization} />
            <LicenseName organization={props.organization} />
        </span>
    );
}

/** Over a limit in words and red; a sudden drop as a quiet note, since it only asks staff to look. */
export function LimitState(props: { readonly organization: AdminOrganization }) {
    const drops = props.organization.meters.filter((summary) => summary.drop !== null);
    if (!props.organization.overLimit && drops.length === 0) return null;
    return (
        <span className="flex flex-wrap items-center gap-1">
            {props.organization.overLimit ? <Badge tone="danger">{m.admin_orgs_over_limit()}</Badge> : null}
            {drops.length === 0 ? null : (
                <span
                    title={drops
                        .map((summary) =>
                            m.admin_orgs_drop_detail({
                                meter: METER_LABELS[summary.meter](),
                                from: String(summary.drop?.from),
                                to: String(summary.drop?.to),
                            }),
                        )
                        .join(' ')}
                >
                    <Badge icon={<TrendingDown aria-hidden className="size-3" />}>{m.admin_orgs_drop()}</Badge>
                </span>
            )}
        </span>
    );
}
