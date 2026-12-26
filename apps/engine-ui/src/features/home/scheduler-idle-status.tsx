import { KNOWN_CAPABILITIES } from '@ptbk/engine-api';
import { EmptyState, RelativeTime } from '@ptbk/ui';
import { useQuery } from '@tanstack/react-query';
import { CirclePause } from 'lucide-react';

import { unwrap } from '../../app/api-errors';
import { useEngineApi } from '../../app/engine-api-context';
import { useAllows } from '../../app/registry/use-visible-features';
import { m } from '../../paraglide/messages';
import { homeKeys } from './home-keys';

function statusTitle(state: string | undefined) {
    switch (state) {
        case 'working':
            return m.home_scheduler_working();
        case 'evaluating':
            return m.home_scheduler_evaluating();
        case 'paused':
            return m.home_scheduler_paused();
        case 'stopping':
            return m.home_scheduler_stopping();
        case 'waiting-for-tools':
            return m.home_scheduler_tools();
        case 'waiting-for-user':
            return m.home_scheduler_user();
        case 'waiting-for-task':
            return m.home_scheduler_task();
        case 'waiting-for-goals':
            return m.home_scheduler_goals();
        case 'blocked':
            return m.home_scheduler_blocked();
        case 'no-goals':
            return m.home_scheduler_no_goals();
        case 'discovery-disabled':
            return m.home_scheduler_disabled();
        case 'no-work':
            return m.home_scheduler_no_work();
        case undefined:
        default:
            return m.home_working_none();
    }
}

/** Only observes the scheduler; viewing the homepage never starts or reschedules enquiries. */
export function SchedulerIdleStatus() {
    const api = useEngineApi();
    const allowed = useAllows({ capability: KNOWN_CAPABILITIES.schedulerStatus, permission: 'tasks.read' });
    const query = useQuery({
        queryKey: [...homeKeys.all, 'scheduler-status'],
        queryFn: async ({ signal }) => unwrap(await api.schedulerStatus.get(signal)),
        enabled: allowed,
        staleTime: 5_000,
        refetchInterval: 10_000,
        retry: false,
    });
    const status = allowed && !query.isError ? query.data : undefined;
    const future = (value: string | null | undefined) =>
        value && Date.parse(value) > query.dataUpdatedAt ? new Date(value) : undefined;
    const nextGoal = future(status?.nextGoalAt);
    const nextTask = future(status?.nextTaskAt);
    return (
        <EmptyState
            variant="inline"
            headingLevel={3}
            icon={<CirclePause aria-hidden />}
            title={statusTitle(status?.state)}
            description={
                nextGoal || nextTask ? (
                    <span className="flex flex-wrap gap-x-3 gap-y-1">
                        {nextGoal && (
                            <span>
                                {m.home_scheduler_next_goal()} <RelativeTime value={nextGoal} />
                            </span>
                        )}
                        {nextTask && (
                            <span>
                                {m.home_scheduler_next_task()} <RelativeTime value={nextTask} />
                            </span>
                        )}
                    </span>
                ) : undefined
            }
        />
    );
}
