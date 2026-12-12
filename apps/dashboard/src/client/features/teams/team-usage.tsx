import { ErrorState, Section, Skeleton } from '@ptbk/ui';
import { useQuery } from '@tanstack/react-query';

import { m } from '../../../paraglide/messages';
import type { TeamView } from '../../../shared/api/routes';
import type { TeamUsageView } from '../../../shared/api/usage';
import type { MeterId } from '../../../shared/metering';
import { useApiClient } from '../../api/api-client-context';
import { teamUsageQuery } from './team-queries';

type ShownMeter = Exclude<MeterId, 'members'>;

/** Project members count again what people already count, so the team's share is told in people. */
const SHOWN: readonly ShownMeter[] = ['projects', 'agents', 'people'];

function meterLabel(meter: ShownMeter): string {
    switch (meter) {
        case 'projects':
            return m.team_usage_projects();
        case 'agents':
            return m.team_usage_agents();
        case 'people':
            return m.team_usage_people();
    }
}

function Tile(props: { readonly meter: ShownMeter; readonly reading: TeamUsageView['meters'][number] }) {
    const { team, org } = props.reading;
    return (
        <div className="flex flex-col gap-1 py-2">
            <dt className="text-sm text-text-muted">{meterLabel(props.meter)}</dt>
            <dd className="text-2xl font-semibold tracking-display tabular-nums">{team.value}</dd>
            <dd className="text-xs text-text-muted tabular-nums">{m.team_usage_of_org({ total: org.value })}</dd>
            {team.unreported === 0 ? null : (
                <dd className="text-xs text-text-muted tabular-nums">
                    {m.team_usage_unreported({ count: team.unreported })}
                </dd>
            )}
        </div>
    );
}

/**
 * The team's share of what the organization's plan counts (ADR 0026): counts only, never limits, prices or invoices,
 * whichever source bills the organization. Team admins see it for their team, org managers for any.
 */
export function TeamUsage(props: { readonly team: TeamView }) {
    const api = useApiClient();
    const usage = useQuery(teamUsageQuery(api, props.team.teamId));
    return (
        <Section divided title={m.team_usage_title()} description={m.team_usage_note()}>
            {usage.isPending ? (
                <div>
                    <span className="sr-only">{m.loading()}</span>
                    <Skeleton className="h-20 w-full" />
                </div>
            ) : usage.isError ? (
                <ErrorState
                    message={m.team_usage_error()}
                    onRetry={() => void usage.refetch()}
                    retrying={usage.isFetching}
                />
            ) : (
                <dl className="grid grid-cols-3 gap-4">
                    {SHOWN.map((meter) => {
                        const reading = usage.data.meters.find((entry) => entry.meter === meter);
                        return reading === undefined ? null : <Tile key={meter} meter={meter} reading={reading} />;
                    })}
                </dl>
            )}
        </Section>
    );
}
