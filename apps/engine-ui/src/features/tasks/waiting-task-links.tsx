import type { TaskId } from '@ptbk/engine-api';

import { m } from '../../paraglide/messages';
import { EntityChip } from '../entities/entity-chip';

/** Context for a human action, without presenting the affected tasks as separate actions. */
export function WaitingTaskLinks({
    tasks,
}: {
    readonly tasks: readonly { readonly taskId: TaskId; readonly name: string }[];
}) {
    if (tasks.length === 0) return null;
    return (
        <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-text-muted">
            {m.home_waiting_tasks()}
            {tasks.map(({ taskId, name }) => (
                <EntityChip key={taskId} kind="task" id={taskId} name={name} wrap />
            ))}
        </span>
    );
}
