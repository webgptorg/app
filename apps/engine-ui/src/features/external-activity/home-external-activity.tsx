import { ErrorState, Section, Skeleton } from '@ptbk/ui';
import { useQuery } from '@tanstack/react-query';

import { useEngineApi } from '../../app/engine-api-context';
import { Link } from '../../app/link';
import { m } from '../../paraglide/messages';
import { ExternalActivityEmpty } from './external-activity-page';
import { externalActivityQueryOptions, HOME_EXTERNAL_ACTIVITY } from './external-activity-queries';
import { ExternalActivityRows } from './external-activity-rows';

export function HomeExternalActivity() {
    const query = useQuery(externalActivityQueryOptions(useEngineApi(), HOME_EXTERNAL_ACTIVITY));
    return (
        <Section
            title={m.home_recent_activity()}
            actions={
                <Link to="/activity" variant="standalone" className="text-xs text-text-muted">
                    {m.home_all_activity()}
                </Link>
            }
        >
            {query.isError ? (
                <ErrorState
                    message={m.activity_failed()}
                    onRetry={() => {
                        void query.refetch();
                    }}
                    retrying={query.isFetching}
                />
            ) : query.data === undefined ? (
                <Skeleton shape="block" className="h-24 w-full" />
            ) : query.data.rows.length === 0 ? (
                <ExternalActivityEmpty hidden={query.data.hidden} />
            ) : (
                <ExternalActivityRows rows={query.data.rows} search={{ sort: 'time' }} />
            )}
        </Section>
    );
}
